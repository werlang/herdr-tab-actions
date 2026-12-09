import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findPreviewEntry, promoteOpenTab } from "../mods/tabs-ref/preview.js";
import { hasPlaceholder } from "../mods/tabs-ref/placeholders.js";
import { harnessOf, modesOf, savedMode, viewOf } from "../mods/tabs-ref/view-mode.js";

// Drive mods/tabs-ref/main.js itself (like Herdr's own tabs test): a generic
// element proxy records the builder calls, and the herdr/gpui imports are
// stubbed so render() runs in plain Node.
class Element {
  nodes = [];
  calls = {};
  findById(id) {
    if (this.calls.id?.[0] === id) return this;
    for (const child of this.nodes) {
      const found = child?.findById?.(id);
      if (found) return found;
    }
    return undefined;
  }
  constructor() {
    const proxy = new Proxy(this, {
      get: (target, key) => {
        if (typeof key !== "string") return undefined;
        if (key in target) return Reflect.get(target, key);
        return (...args) => {
          if (key === "child") target.nodes.push(args[0]);
          else if (key === "children") target.nodes.push(...args[0]);
          else if (key === "when") { if (args[0]) args[1](proxy); }
          else target.calls[key] = args;
          return proxy;
        };
      },
    });
    return proxy;
  }
}
const element = () => new Element();

const scrollCalls = [];
const commands = [];
const state = { spaces: [], panes: [], shared: {} };
const tab = (id, active = false) => ({ id, name: id, active, status: null, zoomed: false });
const setTabs = (tabs) => { state.spaces = [{ id: "s1", active: true, folder: "/tmp", tabs }]; };

const source = readFileSync(new URL("../mods/tabs-ref/main.js", import.meta.url), "utf8")
  .replace(/^import .*;\n/gm, "")
  .replace("export default class Tabs", "return class Tabs");
const values = {
  View: class {},
  div: element, svg: element, image: element, h_flex: element,
  ScrollHandle: {
    new: () => ({
      scroll_to_item(index) { scrollCalls.push(index); },
      offset: () => ({ x: 0, y: 0 }),
      content_size: () => ({ width: 0, height: 0 }),
      viewport_size: () => ({ width: 0, height: 0 }),
    }),
  },
  spaces: () => state.spaces,
  panes: () => state.panes,
  terminals: () => [],
  agents: () => [],
  machines: () => [],
  run: (command, args) => commands.push([command, args]),
  openOverlay: () => "overlay",
  closeOverlay: () => {},
  theme: () => ({
    chrome: "#0", border: "#1", raised: "#2", foreground: "#3", muted: "#4",
    dim: "#5", hover: "#6", selected: "#7", accent: "#8", working: "#9",
  }),
  window: () => null,
  shared: (key) => state.shared[key] ?? null,
  setShared: (key, value) => { state.shared[key] = value; },
  layout: () => null,
  settings: () => ({ zoom: 1 }),
  focused: () => null,
  nextCommand: () => new Promise(() => {}),
  appHome: () => "",
  readTextFile: async () => null,
  props: () => ({}),
  findPreviewEntry, promoteOpenTab, hasPlaceholder,
  harnessOf, modesOf, savedMode, viewOf,
  localStorage: { getItem: () => null, setItem: () => {} },
};
const Tabs = new Function(...Object.keys(values), source)(...Object.values(values));
const cx = { timer: { every() {}, after() {} }, spawn() {}, notify() {} };
const makeView = () => {
  const view = new Tabs();
  view.init({}, cx);
  return view;
};

beforeEach(() => {
  scrollCalls.length = 0;
  commands.length = 0;
  state.spaces = [];
  state.panes = [];
  state.shared = {};
});

describe("revealActiveTab (via render)", () => {
  it("scrolls the strip to the active tab on the first frame", () => {
    setTabs([tab("t1"), tab("t2"), tab("t3", true), tab("t4")]);
    makeView().render();
    assert.deepEqual(scrollCalls, [2]);
  });

  it("does not scroll again while the selection is unchanged", () => {
    setTabs([tab("t1"), tab("t2", true), tab("t3")]);
    const view = makeView();
    view.render();
    view.render();
    assert.deepEqual(scrollCalls, [1]);
  });

  it("follows the active tab when a selection change lands on a hidden tab", () => {
    setTabs([tab("t1"), tab("t2", true), tab("t3"), tab("t4"), tab("t5")]);
    const view = makeView();
    view.render();
    // tab.next / tab.prev / cmd+1..9 only change which tab is active.
    setTabs([tab("t1"), tab("t2"), tab("t3"), tab("t4"), tab("t5", true)]);
    view.render();
    setTabs([tab("t1", true), tab("t2"), tab("t3"), tab("t4"), tab("t5")]);
    view.render();
    assert.deepEqual(scrollCalls, [1, 4, 0]);
  });

  it("uses the visible index, not the model index, when the placeholder is hidden before the active tab", () => {
    state.panes = [{ tab: "hold", mod: "space-pin", terminal: null }];
    setTabs([tab("hold"), tab("t1"), tab("t2", true), tab("t3")]);
    const root = makeView().render();
    // Direct children of the strip are t1, t2, t3 (+): active t2 is child 1,
    // even though it is model index 2 behind the hidden placeholder.
    assert.deepEqual(scrollCalls, [1]);
    assert.equal(root.findById("tab-hold"), undefined);
  });

  it("reveals again when the same active tab moves position", () => {
    setTabs([tab("t1"), tab("t2", true), tab("t3")]);
    const view = makeView();
    view.render();
    setTabs([tab("t2", true), tab("t3")]);
    view.render();
    assert.deepEqual(scrollCalls, [1, 0]);
  });

  it("scrolls nothing (and does not throw) when no tab is active", () => {
    setTabs([tab("t1"), tab("t2")]);
    makeView().render();
    assert.deepEqual(scrollCalls, []);
  });

  it("does not fight manual panning: no size-change handlers re-reveal the active tab", () => {
    setTabs([tab("t1"), tab("t2", true), tab("t3"), tab("t4")]);
    const root = makeView().render();
    assert.deepEqual(scrollCalls, [1]);
    // Panning the strip is the user's scroll position: an earlier tab
    // resizing, or the strip resizing, must not yank it back to the active tab.
    assert.equal(root.findById("tab-scroll").calls.on_size_change, undefined);
    assert.equal(root.findById("tab-t1").calls.on_size_change, undefined);
    assert.equal(root.findById("tab-t2").calls.on_size_change, undefined);
  });
});

describe("strip scrolling and clicking", () => {
  it("uses a plain horizontal scroll area (no scrollbar) and no wheel tab-switch handler", () => {
    setTabs([tab("t1", true), tab("t2")]);
    const root = makeView().render();
    const strip = root.findById("tab-scroll");
    assert.notEqual(strip.calls.overflow_x_scroll, undefined);
    assert.equal(strip.calls.overflow_x_scrollbar, undefined);
    // No on_scroll_wheel anywhere on the bar: GPUI's native handling of the
    // plain overflow_x_scroll area pans the strip (vertical wheel remaps to
    // horizontal), instead of switching tabs.
    assert.equal(root.calls.on_scroll_wheel, undefined);
  });

  it("clicking a tab selects it", () => {
    setTabs([tab("t1", true), tab("t2"), tab("t3")]);
    const root = makeView().render();
    const onMouseUp = root.findById("tab-t2").calls.on_mouse_up[1];
    onMouseUp({}, { timer: { after() {} }, notify() {} });
    assert.deepEqual(commands, [["tab.select", { id: "t2" }]]);
  });
});
