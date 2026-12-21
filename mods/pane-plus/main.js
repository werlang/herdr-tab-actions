// Pane header with split, move/reorder, zoom and close actions.
//
// Mounted by a layout pane frame:
//   { "pane": { "header": { "content": { "mod": "pane-plus" } },
//               "lone": true } }
// It also opens itself as a popup (props { menu: pane }) for the move menu.
//
// A split opens `new-pane` when that mod is installed, so the new pane starts
// with the same Terminal/agent chooser as the New tab placeholder; without it,
// the split opens a terminal directly like Herdr's shipped pane header.
//
// The layout mounts this header in-flow (`"reveal": "always"`), so the frame
// reserves its row and the pane content sits below it instead of being covered
// by an overlay. The bar itself stays invisible until the pointer reaches the
// header row at the top of the pane, so the content's own top items stay
// reachable while the mouse is anywhere else in the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  panes,
  spaces,
  terminals,
  focused,
  layout,
  props,
  run,
  shared,
  setShared,
  theme,
  home,
  appHome,
  readTextFile,
  openOverlay,
  closeOverlay,
  nextCommand,
  window,
} from "herdr";
import { splitRequest, menuRows, actions, headerView, resolveHeaderPane, paneChatMode, hasViewController } from "./pane.js";
import { groupView } from "./group-view.js";

/** How often an installed `new-pane` is looked for again. */
const PROBE_MS = 60000;

/**
 * A program icon: tinted SVG or a full-colour image, like Herdr's own header.
 * @param {{icon?: string, tint?: boolean} | undefined} program
 * @param {number} size
 * @param {string} color
 */
function icon(program, size, color) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(color) : image(program.icon).w(size).h(size).flex_none();
}

/** A path relative to the home folder, as the header shows it. */
function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

/**
 * Whether a mod is installed in the live mods folder. Herdr has no API for
 * that, so read the manifest; a missing file resolves to false.
 * @param {string} name mod folder name
 * @returns {Promise<boolean>}
 */
function installed(name) {
  return readTextFile(`${appHome()}/mods/${name}/mod.json`)
    .then((text) => typeof text === "string")
    .catch(() => false);
}

/** The icon for one pane actions menu row. */
function menuGlyph(action) {
  if (action === "split-right") return "mods/pane-plus/split-right.svg";
  if (action === "split-down") return "mods/pane-plus/split-down.svg";
  if (action === "left" || action === "right" || action === "up" || action === "down") return "mods/pane-plus/move.svg";
  if (action === "zoom") return "mods/pane-plus/zoom.svg";
  return "mods/pane-plus/close.svg";
}

export default class PanePlus extends View {
  init(_props, cx) {
    // Popup mode: the pane actions menu. It needs only a focus handle.
    if (props()?.menu) {
      this.at = 0;
      this.handle = cx.focus_handle();
      this.handle.focus();
      return;
    }

    this.hovered = false;
    // Right-group layout blocks own their Original / Chat views.
    if (props()?.groupView) return;
    this.withChooser = false;
    this.withChatToggle = false;
    this.probe(cx);
    cx.timer.every(PROBE_MS, (cx) => { if (window()?.visible) this.probe(cx); });

    // Optional key commands. A header copy exists per pane, so only the copy
    // whose pane is focused acts; bind e.g. "cmd-d": "pane-plus.splitRight".
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        const mine = this.me();
        if (!mine || focused()?.pane !== mine.pane) continue;
        if (command === "splitRight") this.split(mine, "right");
        else if (command === "splitDown") this.split(mine, "down");
        else if (command === "menu") this.openMenu(mine);
        cx.notify();
      }
    });
  }

  /** Check optional companions again so installation changes apply without a restart. */
  probe(cx) {
    cx.spawn(async (cx) => {
      const [chooser, chat, tabs] = await Promise.all(
        ["new-pane", "agent-chat", "tabs-ref"].map(installed),
      );
      const chatToggle = chat && tabs;
      if (chooser !== this.withChooser || chat !== this.withChat || chatToggle !== this.withChatToggle) {
        this.withChooser = chooser;
        this.withChat = chat;
        this.withChatToggle = chatToggle;
        cx.notify();
      }
    });
  }

  /** The pane this header copy belongs to. */
  me() {
    return resolveHeaderPane({
      pane: props()?.pane,
      terminal: props()?.terminal,
      panes: panes(),
    });
  }

  /** The space that owns a pane, for the chooser's space/folder props. */
  spaceOf(p) {
    return spaces().find((s) => (s.tabs ?? []).some((t) => t.id === p?.tab)) ?? null;
  }

  /** Split this pane, opening the New pane chooser when it is installed. */
  split(p, direction, folder) {
    if (!p) return;
    if (p.mod === "agent-chat") {
      // Park the hidden agent terminal so splitting chat leaves only [chat | new]
      // instead of unzooming and exposing the TUI as a third pane.
      const tabPanes = panes().filter((c) => c.tab === p.tab);
      const term = tabPanes.find((c) => c.terminal && (c.program?.agent || c.app))
        ?? tabPanes.find((c) => c.terminal);
      if (term?.terminal) {
        setShared("tabs.parkedTerminals", { ...(shared("tabs.parkedTerminals") ?? {}), [p.tab]: term.terminal });
        run("terminal.park", { terminal: term.terminal });
      }
    } else {
      // When splitting a terminal pane, drop any hidden chat pane so only the
      // terminal and the new pane appear.
      for (const chat of panes().filter((c) => c.tab === p.tab && c.mod === "agent-chat" && c.pane !== p.pane)) {
        run("pane.close", { pane: chat.pane });
      }
    }
    const space = this.spaceOf(p);
    run("pane.split", splitRequest(direction, p.pane, space?.id, folder ?? p.cwd, this.withChooser));
  }

  /** Open the move/actions popup anchored on the header button. */
  openMenu(p) {
    const space = this.spaceOf(p);
    openOverlay({
      mod: "pane-plus",
      kind: "popup",
      width: 210,
      height: 300,
      props: {
        menu: p.pane,
        space: space?.id,
        folder: p.cwd,
        withChooser: this.withChooser,
      },
    });
  }

  /** One small header button. */
  button(t, id, glyph, label, action) {
    // A plain div is not a flex container, so the icon sat top-left and the
    // hit area was unreliable. h_flex centers the glyph and owns the click.
    return h_flex()
      .id(id)
      .size(20)
      .rounded(4)
      .items_center()
      .justify_center()
      .cursor_pointer()
      .text_color(t.dim)
      .tooltip(label)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        action();
      })
      .child(glyph);
  }

  /** Icon button that switches to the other view (chat or original). */
  viewToggle(t, pane, mode, action) {
    const toChat = mode !== "chat";
    return this.button(t, `pane-view-toggle-${pane}`,
      svg(`mods/pane-plus/${toChat ? "chat" : "terminal"}.svg`).size(14),
      toChat ? "Show Chat" : "Show Original",
      action ?? (() => run(toChat ? "tabs-ref.showChat" : "tabs-ref.showOriginal")));
  }

  /** Icon button that peeks the active harness terminal of an agent-chat pane. */
  viewHarnessButton(t, pane, info) {
    const label = info.label || info.harness || "harness";
    return this.button(t, `pane-view-harness-${pane}`,
      svg("mods/pane-plus/terminal.svg").size(14),
      `View harness · ${label} (${info.terminal})`,
      () => run("terminal.peek", { terminal: info.terminal }));
  }

  /**
   * The reserved header row every view starts from: full-width, watching for
   * the pointer to approach the top of the pane. Unapproached it draws
   * nothing (the frame still reserves the row, so the content below stays
   * readjusted); approached, the bar styles and children layer on top.
   * A click anywhere on the row focuses the pane, like the old header.
   */
  headerStrip(pane, focus = () => run("pane.focus", { pane })) {
    return h_flex()
      .id(`pane-plus-head-${pane}`)
      .size_full()
      .items_center()
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(focus);
  }

  /** The split/move/zoom/close buttons of the approached bar. */
  actionButtons(t, p, cwd, canZoom) {
    const pane = p.pane;
    const buttons = [
      this.button(t, `ph-r-${pane}`, svg("mods/pane-plus/split-right.svg").size(14), "Split right", () => this.split(p, "right", cwd)),
      this.button(t, `ph-d-${pane}`, svg("mods/pane-plus/split-down.svg").size(14), "Split down", () => this.split(p, "down", cwd)),
    ];
    if (p.movable) buttons.push(this.button(t, `ph-m-${pane}`, svg("mods/pane-plus/move.svg").size(14), "Move pane", () => this.openMenu(p)));
    if (canZoom) buttons.push(this.button(t, `ph-z-${pane}`, svg(p.zoomed ? "mods/pane-plus/unzoom.svg" : "mods/pane-plus/zoom.svg").size(14), p.zoomed ? "Unzoom" : "Zoom", () => run("pane.zoom", { pane })));
    buttons.push(this.button(t, `ph-x-${pane}`, svg("mods/pane-plus/close.svg").size(14), "Close pane", () => run("pane.close", { pane })));
    return buttons;
  }

  render(cx) {
    if (props()?.menu) return this.renderMenu(cx);

    const t = theme();
    const p = this.me();
    if (!p) return div();
    const group = props()?.groupView;
    // Focusing a backing tab directly can also mount a native pane header.
    // Its tab membership still determines which header controls to show.
    const rightGroupTab = group || Boolean(shared("tabs.rightGroup")?.[p.tab]);
    const groupMode = group ? groupView(layout(), group) : null;
    const mode = group ? groupMode?.mode
      : this.withChatToggle && hasViewController(layout()) ? paneChatMode(p) : null;
    const chat = mode === "chat";
    const pane = p.pane;
    const strip = group
      ? this.headerStrip(group, () => {
        if (!chat) run("pane.focus", { terminal: p.terminal });
      })
      : this.headerStrip(pane);
    const tabPanes = panes().filter((c) => c.tab === p.tab);
    const hasPairedChat = Boolean(mode) && tabPanes.some((c) => c.mod === "agent-chat") && tabPanes.some((c) => c.terminal);
    const canZoom = hasPairedChat
      ? (p.zoomed ? tabPanes.length > 2 : tabPanes.length > 1)
      : tabPanes.length > 1;

    // Hidden until the pointer approaches the top row. The reserved row
    // itself is the approach target, so the content below never moves and
    // its top items stay reachable while the header is away.
    const view = headerView(p, this.hovered);
    if (view === "blank") return strip.bg(t.chrome);
    if (view === "strip") return strip;

    // A chooser or placeholder pane has no program: name it like its own screen.
    const isNewPane = p.mod === "new-pane";
    const isNewTab = p.mod === "space-pin";
    const chooser = isNewPane || isNewTab;
    const displayPane = chat && !group
      ? panes().find((candidate) => candidate.tab === p.tab && paneChatMode(candidate) === "original") ?? p
      : p;
    const name = chooser
      ? (isNewTab ? "New tab" : "New pane")
      : ((displayPane.program?.agent || displayPane.program?.shell) && displayPane.program.name)
        || displayPane.title || displayPane.program?.name || (chat ? "Chat" : "shell");
    const pic = chooser
      ? svg(isNewTab ? "mods/pane-plus/new-tab.svg" : "mods/pane-plus/new-pane.svg").size(14).flex_none().text_color(t.dim)
      : icon(displayPane.program, 14, t.dim);
    const st = displayPane.status;

    const isChatPane = p.mod === "agent-chat";
    const activeHarness = this.withChat && isChatPane
      ? (shared("agent-chat.activeTerminals")?.[pane] ?? null)
      : null;
    const harnessTerm = activeHarness?.terminal
      ? terminals().find((x) => x.address === activeHarness.terminal) ?? null
      : null;
    const headerProgram = displayPane.program ?? harnessTerm?.program ?? null;
    const headerPic = chooser
      ? pic
      : icon(headerProgram, 14, t.dim);

    return strip
      .px(10)
      .gap(8)
      .bg(t.background)
      .border_b(1)
      .border_color(t.border)
      .text_size(12)
      .when(Boolean(headerPic), (el) => el.child(headerPic))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().truncate().text_color(t.dim).child(folder(displayPane.cwd)))
      .when(st === "working", (el) => el.child(
        div().size(10).flex_none().rounded(5).bg(t.working + "33").flex().items_center().justify_center()
          .child(div().size(6).rounded(3).bg(t.working))
      ))
      .when(st === "blocked", (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(Boolean(activeHarness?.terminal), (el) => el.child(this.viewHarnessButton(t, pane, activeHarness)))
      .when(!(this.withChat && isChatPane) && Boolean(mode), (el) => el.child(this.viewToggle(t, pane, mode,
        groupMode ? () => {
          for (const [command, args] of groupMode.commands) run(command, args);
        } : undefined)))
      .when(!rightGroupTab, (el) => el.children(this.actionButtons(t, p, displayPane.cwd, canZoom)));
  }

  /** Run one actions-menu choice and close the popup. */
  choose(action, cx) {
    const pane = props()?.menu;
    closeOverlay(props()?.overlay);
    if (action === "split-right" || action === "split-down") {
      const p = panes().find((candidate) => candidate.pane === pane);
      if (p) {
        const space = spaces().find((s) => s.id === props()?.space) ?? this.spaceOf(p);
        run("pane.split", splitRequest(action === "split-right" ? "right" : "down", pane, space?.id, props()?.folder || p.cwd, Boolean(props()?.withChooser)));
      }
      return;
    }
    if (action === "zoom") { run("pane.zoom", { pane }); return; }
    if (action === "close") { run("pane.close", { pane }); return; }
    run("pane.swap", { pane, direction: action });
  }

  renderMenu(cx) {
    const t = theme();
    const rows = menuRows();
    const list = actions(rows);
    this.at = Math.max(0, Math.min(this.at ?? 0, list.length - 1));
    let actionIndex = -1;
    return v_flex()
      .id("pane-plus-menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(list[this.at][1], cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(rows.map((row) => {
        if (row.sep) return div().mx(7).my(4).h(1).bg(t.border);
        actionIndex += 1;
        const i = actionIndex;
        return h_flex()
          .id(`pane-plus-mi-${i}`)
          .h(31)
          .px(8)
          .gap(9)
          .rounded(7)
          .items_center()
          .text_color(t.foreground)
          .when(i === this.at, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.choose(row[1], cx))
          .child(svg(menuGlyph(row[1])).size(14).flex_none().text_color(t.muted))
          .child(div().flex_1().child(row[0]));
      }));
  }
}
