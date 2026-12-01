import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  harnessOf,
  modesOf,
  savedMode,
  viewOf,
} from "../mods/tabs-ref/view-mode.js";

const pane = (tab, terminal, extra = {}) => ({ tab, terminal: terminal ?? null, ...extra });

describe("modesOf", () => {
  it("tolerates missing and malformed values", () => {
    assert.deepEqual(modesOf(null), {});
    assert.deepEqual(modesOf("x"), {});
    assert.deepEqual(modesOf([]), {});
    assert.deepEqual(modesOf({ global: "chat" }), { global: "chat" });
  });
});

describe("harnessOf", () => {
  it("names the agent program of the tab's terminal", () => {
    assert.deepEqual(
      harnessOf("t1", [
        pane("t2", "tt9", { app: "claude-code", program: { key: "claude", name: "Claude Code", agent: true } }),
        pane("t1", "tt1", { app: "opencode", program: { key: "opencode", name: "OpenCode", agent: true } }),
      ]),
      { key: "opencode", label: "OpenCode" },
    );
  });

  it("prefers an agent over a shell sharing the tab", () => {
    assert.deepEqual(
      harnessOf("t1", [
        pane("t1", "tt2", { program: { key: "shell", name: "zsh" } }),
        pane("t1", "tt1", { app: "codex", program: { key: "codex", name: "Codex", agent: true } }),
      ]),
      { key: "codex", label: "Codex" },
    );
  });

  it("uses a recognized agent program key and ignores plain shells and file tabs", () => {
    assert.deepEqual(
      harnessOf("t1", [pane("t1", "tt1", { program: { key: "codex", name: "Codex", agent: true } })]),
      { key: "codex", label: "Codex" },
    );
    assert.equal(harnessOf("t1", [pane("t1", "tt1", { program: { key: "shell", name: "zsh" } })]), null);
    assert.equal(harnessOf("t1", [pane("t1", null, { mod: "file-editor" })]), null);
    assert.equal(harnessOf("t1", [pane("t2", "tt1")]), null);
    assert.equal(harnessOf("t1", []), null);
  });
});

describe("viewOf", () => {
  it("reads a zoomed chat or a chat-only tab as the chat view", () => {
    assert.equal(viewOf("t1", [pane("t1", "tt1"), pane("t1", null, { mod: "agent-chat", zoomed: true })]), "chat");
    assert.equal(viewOf("t1", [pane("t1", null, { mod: "agent-chat" })]), "chat");
  });

  it("reads a zoomed terminal, or no chat at all, as the original view", () => {
    assert.equal(
      viewOf("t1", [
        pane("t1", "tt1", { zoomed: true }),
        pane("t1", null, { mod: "agent-chat" }),
      ]),
      "original",
    );
    assert.equal(viewOf("t1", [pane("t1", "tt1")]), "original");
  });
});

describe("savedMode", () => {
  it("reads one global choice independently of legacy harness values", () => {
    const modes = { global: "chat", harness: { opencode: "original", codex: "chat" } };
    assert.equal(savedMode(modes), "chat");
    assert.equal(savedMode({ harness: modes.harness }), null);
  });

  it("recovers a valid legacy preference for the active harness", () => {
    const modes = { harness: { opencode: "original", codex: "bad" } };
    assert.equal(savedMode(modes, "opencode"), "original");
    assert.equal(savedMode(modes, "codex"), null);
    assert.equal(savedMode(modes, "claude"), null);
    assert.equal(savedMode({ global: "bad" }), null);
  });
});
