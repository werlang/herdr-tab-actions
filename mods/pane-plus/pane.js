/**
 * Pure helpers for pane-plus. Kept free of `herdr` imports so the split and
 * menu rules can be tested with plain Node.
 */

/**
 * Herdr names a split by the side the new pane takes: "right" is side by side
 * and "down" is stacked. Anything else falls back to "right".
 *
 * @param {string} direction
 * @returns {"right" | "down"}
 */
export function splitDirection(direction) {
  return direction === "down" ? "down" : "right";
}

/**
 * The pane a header copy belongs to.
 *
 * `terminal.open` can hand a freshly created header the previous pane id while
 * `props().terminal` is already the new terminal. Both ids are valid at that
 * moment, so a bare pane lookup returns the wrong pane and the header's split,
 * zoom, close and focus actions target it. The terminal is the exact identity
 * and wins whenever it resolves, even across spaces.
 *
 * Without a terminal (a mod pane) or when the terminal no longer resolves, the
 * pane id is the fallback so the header still renders.
 *
 * @param {{ pane?: string | null, terminal?: string | null, panes?: any[] }} input
 * @returns {any | null}
 */
export function resolveHeaderPane({ pane, terminal, panes = [] } = {}) {
  const list = Array.isArray(panes) ? panes : [];
  const byPane = pane ? list.find((candidate) => candidate.pane === pane) ?? null : null;
  if (!terminal) return byPane;
  return list.find((candidate) => candidate.terminal === terminal) ?? byPane;
}

/**
 * The `pane.split` request for a header split button.
 *
 * With `new-pane` installed the new split is a chooser pane carrying the
 * direction and starting folder; without it the split opens a terminal
 * directly, like Herdr's shipped pane header.
 *
 * @param {string} direction
 * @param {string} pane
 * @param {string | undefined} spaceId
 * @param {string | undefined} folder
 * @param {boolean} withChooser
 * @returns {Record<string, unknown>}
 */
export function splitRequest(direction, pane, spaceId, folder, withChooser) {
  const dir = splitDirection(direction);
  if (!withChooser) return { direction: dir, pane };
  const props = { direction: dir, parent: pane };
  if (spaceId) props.space = spaceId;
  if (folder) props.folder = folder;
  return { direction: dir, pane, mod: "new-pane", props };
}

/**
 * The pane actions popup rows. `{ sep: true }` draws a rule between groups;
 * `actions()` returns just the clickable rows for keyboard navigation.
 *
 * @returns {Array<[string, string] | { sep: true }>}
 */
export function menuRows() {
  return [
    ["Split right", "split-right"],
    ["Split down", "split-down"],
    { sep: true },
    ["Move left", "left"],
    ["Move right", "right"],
    ["Move up", "up"],
    ["Move down", "down"],
    { sep: true },
    ["Zoom / unzoom", "zoom"],
    ["Close pane", "close"],
  ];
}

/**
 * The menu rows that run an action (no separators).
 *
 * @param {ReturnType<typeof menuRows>} rows
 * @returns {Array<[string, string]>}
 */
export function actions(rows = menuRows()) {
  return rows.filter((row) => !row.sep);
}

/**
 * Whether a pane hosts a full mod (like git-graph or file-editor) rather than
 * a terminal or the new-pane chooser.
 *
 * Full mod panes render their own headers and toolbars, so pane-plus renders
 * as a compact floating action pill instead of an occluding full-width bar.
 *
 * @param {{ mod?: string } | null | undefined} pane
 * @returns {boolean}
 */
export function isModPane(pane) {
  return Boolean(pane?.mod && pane.mod !== "new-pane" && pane.mod !== "space-pin");
}

/** Only agent terminals and chat panes have an Original / Chat view. */
export function paneChatMode(pane) {
  if (pane?.mod === "agent-chat") return "chat";
  return pane?.terminal && (pane.program?.agent || pane.app) ? "original" : null;
}

/** The tab bar handles view commands. Its sidebar-toolbar copy only paints controls. */
export function hasViewController(node) {
  if (!node || node.hidden) return false;
  if (node.content?.mod === "tabs-ref" && !node.content.props?.panelToolbar) return true;
  return (node.children ?? []).some(hasViewController);
}

/**
 * What the pane header draws for one pane.
 *
 * The layout mounts the header in-flow (`"reveal": "always"`), so the frame
 * reserves the header row and the pane content sits below it, readjusted,
 * instead of being covered by an overlay. The header itself stays invisible
 * until the pointer reaches that top row — approaching the top of the pane —
 * which keeps the content's own top items reachable in the meantime:
 *
 * - `"strip"`: an invisible row that only waits for the pointer (and focuses
 *   the pane on click).
 * - `"blank"`: a full mod pane (file-editor, git-graph, ...) — it owns its
 *   header below this row, so the row draws nothing and blocks nothing; its
 *   pane actions live in the right-click menu and the keyboard commands. The
 *   caller paints this row with the chrome surface so the reserved row merges
 *   into the mod's own header instead of reading as an empty bar above it.
 * - `"bar"`: a terminal, chooser or the agent-chat view, approached at the
 *   top row, with its name, folder, status and action buttons.
 *
 * @param {{ mod?: string, terminal?: string } | null | undefined} pane
 * @param {boolean} hovered whether the pointer is over the header row
 * @returns {"strip" | "blank" | "bar"}
 */
export function headerView(pane, hovered) {
  if (isModPane(pane) && paneChatMode(pane) !== "chat") return "blank";
  return hovered ? "bar" : "strip";
}
