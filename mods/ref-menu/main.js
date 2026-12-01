// Context menus (Herdr's items, plus "Copy reference" for a terminal).
// Opened as a popup with props { tab: "pane" | "tab" | "space" | "global", target }.
// ↑/↓ move, Enter runs, Esc closes. An item is [label, command, args];
// a command "worktree" opens the worktree dialog instead.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, keys, terminals, spaces, panes, machines, exec, notify, window, shared, setShared, layout, appHome, readTextFile } from "herdr";
import { addressOf, appOf, locateTab, terminalsOfTab, reference } from "./ref.js";

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

// ---- Copy reference -------------------------------------------------------
// Another agent reaches this terminal through herdr-core: `hc get t9`,
// `hc read t9`, `hc send t9 "..."`, `hc wait t9`. The first word of the
// copied line is that address; the rest is context.

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

async function writeClipboard(text) {
  if (window()?.platform === "windows") {
    const quoted = `'${String(text).replace(/'/g, "''")}'`;
    return exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `Set-Clipboard -Value ${quoted}`]);
  }
  if (window()?.platform === "linux") {
    return exec("sh", ["-c", `if command -v wl-copy >/dev/null 2>&1; then printf %s ${shellQuote(text)} | wl-copy; else printf %s ${shellQuote(text)} | xclip -selection clipboard; fi`]);
  }
  // osascript takes the text as an argument: no shell quoting, no locale
  // guessing (pbcopy misreads UTF-8 as Mac Roman under a C locale).
  return exec("osascript", ["-e", "on run argv", "-e", "set the clipboard to item 1 of argv", "-e", "end run", text]);
}

// One menu item for a terminal: its hc address is hinted on the right, the
// copied line carries the tab/space/folder context.
function copyItem(term, space, tab) {
  const address = addressOf(term, space);
  return [
    `Copy reference · ${appOf(term)}`,
    "ref.copy",
    { address, text: reference(term, space, tab) },
  ];
}

// The tab clicked in the tab bar, with its space.
function targetTab(target) {
  const id = target?.id;
  if (!id) return { space: null, tab: null };
  const found = locateTab(id, spaces());
  if (found.tab) return found;
  return { space: spaces().find((s) => s.id === target?.space) ?? null, tab: null };
}

// The pinned-space placeholder is not a regular tab: it keeps the space alive
// and is hidden whenever there are other tabs, so it cannot be pinned itself.
function placeholder(tabId) {
  return panes().some((p) => p.tab === tabId && p.mod === "space-pin");
}

function pinnedTabs() {
  return shared("tabs.pinned") ?? [];
}

// Whether a mod is mounted in the current layout, not merely installed on disk.
function mounted(node, mod) {
  if (!node || typeof node !== "object") return false;
  if (node.content === mod || node.mod === mod) return true;
  if (node.content && typeof node.content === "object" && node.content.mod === mod) return true;
  return (node.children ?? []).some((child) => mounted(child, mod));
}

/**
 * Pinned tabs are kept in front, and spared by cmd+w, by the `tabs-ref` tab
 * bar. Without it in the layout a pin would do nothing, so Pin tab is hidden.
 * @returns {boolean}
 */
function canPinTabs() {
  return mounted(layout(), "tabs-ref");
}

/**
 * Whether a mod is installed in the live mods folder (its manifest exists).
 * @param {string} name mod folder name
 * @returns {Promise<boolean>}
 */
function installed(name) {
  return readTextFile(`${appHome()}/mods/${name}/mod.json`).then((text) => typeof text === "string").catch(() => false);
}

// The space/tab a clicked pane belongs to.
function targetPane(target) {
  const pane = panes().find((p) => p.pane === target?.pane);
  const { space, tab } = locateTab(pane?.tab, spaces());
  const term = terminals().find((t) => t.address === target?.terminal || String(target?.terminal ?? "").endsWith(`/${t.address}`));
  return { term, space, tab };
}

// The shown tab's space and tab, for when the menu is opened without a target
// (`mod.open ref-menu`, or a check run).
function activeTab() {
  const space = spaces().find((s) => s.active) ?? null;
  const tab = (space?.tabs ?? []).find((t) => t.active) ?? null;
  return { space, tab };
}

/**
 * One split menu item. When the `new-pane` chooser is installed and the target
 * is a real model pane, the split opens that chooser in the new pane; otherwise
 * it starts a terminal directly, as before.
 *
 * @param {"right" | "down"} direction
 * @param {{pane?: string}} target
 * @param {{id?: string} | null} space
 * @param {boolean} withChooser
 * @returns {[string, string, Record<string, unknown>]}
 */
function splitItem(direction, target, space, withChooser) {
  const label = direction === "right" ? "Split right" : "Split down";
  const pane = panes().find((p) => p.pane === target.pane);
  if (!withChooser || !pane) return [label, "pane.split", { direction, pane: target.pane }];
  const folder = pane.cwd || (space && place(space));
  const props = { direction, parent: target.pane };
  if (space?.id) props.space = space.id;
  if (folder) props.folder = folder;
  return [label, "pane.split", { direction, pane: target.pane, mod: "new-pane", props }];
}

function items(p, git, withChooser) {
  p = p ?? {};
  const tg = p.target ?? {};
  if (!p.tab) {
    const { space, tab } = activeTab();
    const refs = tab ? terminalsOfTab(tab.id, terminals(), panes()).map((term) => copyItem(term, space, tab)) : [];
    return refs.length ? refs : [["No terminal in this tab", "ref.none", {}]];
  }
  switch (p.tab) {
    case "pane": {
      // A kept sub-agent can go back under its parent, still running.
      const all = terminals();
      const term = all.find((t) => t.address === tg.terminal || String(tg.terminal ?? "").endsWith(`/${t.address}`));
      const parent = term?.parent && all.find((t) => t.address === term.parent);
      const { space, tab } = targetPane(tg);
      // Once they go to the program, Shift+right-click still opens this menu.
      const toProgram = term?.labels?.["herdr.right-click"] === "program";
      return [
        ...(term ? [copyItem(term, space, tab)] : []),
        splitItem("right", tg, space, withChooser),
        splitItem("down", tg, space, withChooser),
        ["Zoom", "pane.zoom", { pane: tg.pane }],
        ...(term
          ? [
              toProgram
                ? ["Use Herdr right-click menu", "terminal.right_click", { terminal: term.address, to: "menu" }]
                : ["Send right-clicks to pane", "terminal.right_click", { terminal: term.address, to: "program" }],
            ]
          : []),
        ...(parent ? [[`Send back to ${parent.name || parent.address}`, "terminal.park", { terminal: term.address }]] : []),
        ["Close pane", "pane.close", { pane: tg.pane }],
      ];
    }
    case "tab": {
      const { space, tab } = targetTab(tg);
      const isHolder = placeholder(tg.id);
      const refs = terminalsOfTab(tg.id, terminals(), panes()).map((term) => copyItem(term, space, tab));
      const pinned = pinnedTabs().includes(tg.id);
      return [
        ...refs,
        ...(isHolder || !canPinTabs() ? [] : [[pinned ? "Unpin tab" : "Pin tab", pinned ? "tabs-ref.unpin" : "tabs-ref.pin", { id: tg.id }]]),
        ...(isHolder ? [] : [["Rename", "tab.rename", { id: tg.id }]]),
        ["New tab", "tab.new", { space: tg.space }],
        ...(isHolder ? [] : [["Close", "tab.close", { id: tg.id, space: tg.space }]]),
      ];
    }
    case "space":
      return [
        ["Rename", "space.rename", { id: tg.id }],
        ...(git ? [["New worktree", "worktree", { space: tg.id, action: "new" }], ["Open worktree", "worktree", { space: tg.id, action: "open" }]] : []),
        ...(git === "linked" ? [["Remove worktree", "worktree", { space: tg.id, action: "remove" }]] : []),
        ["Close", "space.close", { id: tg.id }],
      ];
    default:
      return [
        ["New space", "space.new", {}],
        ["Keybinds", "app.help", {}],
        ["Theme: graphite", "app.theme", { name: "graphite" }],
        ["Theme: ink", "app.theme", { name: "ink" }],
        ["Theme: moss", "app.theme", { name: "moss" }],
        ["Theme: atom one dark", "app.theme", { name: "atom-one-dark" }],
      ];
  }
}

function menuIcon(command) {
  if (command === "tabs-ref.pin") return "mods/ref-menu/pin.svg";
  if (command === "tabs-ref.unpin") return "mods/ref-menu/pin-off.svg";
  const name = command === "ref.copy" ? null : command.endsWith(".close") ? "x" : command.endsWith(".rename") ? "square-pen" : command.endsWith(".new") ? "plus" : command === "worktree" ? "git-branch" : command === "app.help" ? "terminal" : command === "app.theme" ? "settings" : command === "pane.split" ? "panel-right" : command === "pane.zoom" ? "square" : "terminal";
  return name ? `mods/workspace-chrome/${name}.svg` : "mods/ref-menu/copy.svg";
}

// The key bound to a command, for the hint on the right. A copy item shows the
// address it copies instead.
function shortcut(name, args) {
  if (name === "ref.copy") return args?.address ?? "";
  // `pane.split:right` binds pane.split with { direction: "right" }.
  const value = args && Object.values(args)[0];
  const k = keys().find((b) => b.section === "global" && (b.action === name || b.action === `${name}:${value}`));
  return k ? k.keys : "";
}

export default class Menu extends View {
  init(_props, cx) {
    this.at = 0;
    this.git = null;
    // The space-pin placeholder is optional: closing the last tab only leaves
    // one behind while that mod is installed (checked before any click lands).
    this.hasPlaceholder = false;
    cx.spawn(async () => { this.hasPlaceholder = await installed("space-pin"); });
    // The New pane chooser is optional too: splits open it when installed,
    // else they keep starting terminals directly.
    this.hasNewPane = false;
    cx.spawn(async (cx) => {
      this.hasNewPane = await installed("new-pane");
      cx.notify();
    });
    this.handle = cx.focus_handle();
    this.handle.focus();
    const p = props();
    const space = p?.tab === "space" && spaces().find((s) => s.id === p.target?.id);
    const folder = space && place(space);
    if (folder)
      cx.spawn(async (cx) => {
        this.git = await checkout(folder, space.machine).catch(() => null);
        cx.notify();
      });
  }

  async choose(i, cx) {
    const it = items(props(), this.git, this.hasNewPane)[i];
    if (!it) return;
    closeOverlay(props()?.overlay);
    if (it[1] === "ref.copy") {
      try {
        const r = await writeClipboard(it[2].text);
        if (r.code === 0) notify({ title: "Copied reference", body: it[2].address, level: "success", timeout: 2200 });
        else notify({ title: "Could not copy", body: (r.stderr || "").trim() || `exit ${r.code}`, level: "error" });
      } catch (e) {
        notify({ title: "Could not copy", body: String(e?.message ?? e), level: "error" });
      }
      return;
    }
    if (it[1] === "tabs-ref.pin" || it[1] === "tabs-ref.unpin") {
      const id = it[2]?.id;
      if (id) {
        const pinned = pinnedTabs();
        setShared("tabs.pinned", it[1] === "tabs-ref.pin"
          ? (pinned.includes(id) ? pinned : [...pinned, id])
          : pinned.filter((x) => x !== id));
        // The tab bar owns the order: ask it to move pinned tabs to the front.
        run("tabs-ref.reorder");
      }
      return;
    }
    if (it[1] === "tab.close" && it[2]?.id) {
      const id = it[2].id;
      const spaceId = it[2]?.space || targetTab(props()?.target)?.space?.id;
      const space = spaces().find((s) => s.id === spaceId);
      const tabs = space?.tabs ?? [];
      const regular = tabs.filter((t) => !placeholder(t.id));
      const ready = !space?.machine || machines().find((m) => m.name === space.machine)?.layout === "ready";

      if (placeholder(id)) {
        if (regular.length) {
          if (!ready) {
            const pending = shared("tabs.pending_close") ?? [];
            if (!pending.includes(id)) setShared("tabs.pending_close", [...pending, id]);
            run("tab.settle", { id });
            return;
          }
          run("tab.close", { id });
        }
        return;
      }

      if (!ready) {
        const pending = shared("tabs.pending_close") ?? [];
        const nextPending = pending.includes(id) ? pending : [...pending, id];
        setShared("tabs.pending_close", nextPending);
        run("tab.settle", { id });
        const closing = tabs.find((t) => t.id === id);
        if (closing?.active) {
          const next = tabs.find((t) => t.id !== id && !nextPending.includes(t.id) && !placeholder(t.id))
            ?? tabs.find((t) => t.id !== id && !nextPending.includes(t.id));
          if (next) run("tab.select", { id: next.id });
        }
        return;
      }

      if (regular.length <= 1 && this.hasPlaceholder) {
        const loc = (shared("spaces.pinned_locations") ?? {})[spaceId] || space?.folder;
        run("tab.new", { space: spaceId, mod: "space-pin", name: "New tab", props: { space: spaceId, folder: loc } });
      }
      run("tab.close", { id });
      return;
    }
    if (it[1].startsWith("ref.")) return;
    if (it[1] === "worktree") openOverlay({ mod: "worktree", kind: "dialog", ...(it[2].action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: it[2] });
    else run(it[1], it[2]);
  }

  /**
   * Render the menu popup, clamping the highlighted index if the item list shrunk.
   */
  render(cx) {
    const t = theme();
    const list = items(props(), this.git, this.hasNewPane);
    if (list.length > 0) {
      this.at = Math.max(0, Math.min(this.at, list.length - 1));
    } else {
      this.at = 0;
    }
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(
        list.map((it, i) =>
          v_flex()
            .when(i > 0 && (it[1].endsWith(".close") || it[1] === "app.help" || (it[1] === "app.theme" && list[i - 1][1] !== "app.theme") || (it[1] !== "ref.copy" && list[i - 1][1] === "ref.copy")), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(h_flex()
            .id(`mi-${i}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .justify_between()
            .text_color(t.foreground)
            .when(i === this.at, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.choose(i, cx))
            .child(svg(menuIcon(it[1])).size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().child(it[0]))
            .child(div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])))),
        ),
      );
  }
}
