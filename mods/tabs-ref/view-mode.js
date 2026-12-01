// Original / Chat is shared by all agents. Legacy per-harness choices can
// seed the global setting once when there is no global choice yet.

/**
 * The stored modes object, tolerant of a missing or malformed value.
 * @param {unknown} value `shared("tabs.viewModes")`
 * @returns {{ global?: "chat" | "original", harness?: Record<string, "chat" | "original"> }}
 */
export function modesOf(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value;
}

/**
 * The agent program a tab runs, as a legacy preference key and readable label.
 * @param {string} tabId
 * @param {Array<{tab: string, terminal: string | null, app?: string | null, program?: { key?: string, name?: string, agent?: boolean } | null}>} panes `panes()`
 * @returns {{ key: string, label: string } | null}
 */
export function harnessOf(tabId, panes = []) {
  const term = (panes || []).find((p) => p.tab === tabId && p.terminal && (p.program?.agent || p.app));
  if (!term) return null;
  const key = term.app || term.program?.key;
  if (!key) return null;
  return { key: String(key), label: term.program?.name || String(key) };
}

/**
 * Which view a tab currently shows. A chat pane alone is the chat view; a
 * chat beside a terminal only is when the chat pane has the zoom.
 * @param {string} tabId
 * @param {Array<{tab: string, terminal: string | null, mod?: string, zoomed?: boolean}>} panes `panes()`
 * @returns {"chat" | "original"}
 */
export function viewOf(tabId, panes = []) {
  const mine = (panes || []).filter((p) => p.tab === tabId);
  const chat = mine.find((p) => p.mod === "agent-chat");
  const term = mine.find((p) => p.terminal);
  return chat && (chat.zoomed || !term) ? "chat" : "original";
}

/**
 * Read the global choice, or a specific legacy choice during migration.
 * @param {{ global?: string, harness?: Record<string, string> }} modes
 * @param {string} [legacyHarness]
 * @returns {"chat" | "original" | null}
 */
export function savedMode(modes, legacyHarness) {
  const value = legacyHarness ? modes.harness?.[legacyHarness] : modes.global;
  return value === "chat" || value === "original" ? value : null;
}
