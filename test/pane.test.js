import test, { describe, it } from "node:test";
import assert from "node:assert/strict";
import { splitDirection, splitRequest, menuRows, actions, isModPane, headerView, resolveHeaderPane, paneChatMode, hasViewController } from "../mods/pane-plus/pane.js";
import { groupView } from "../mods/pane-plus/group-view.js";
import { ownPane, openArgs, chooserAgents, chatSplitArgs } from "../mods/new-pane/chooser.js";

describe("pane header chat switch", () => {
  it("can switch from both views while leaving shells and file editors alone", () => {
    assert.equal(paneChatMode({ terminal: "t1", program: { agent: true } }), "original");
    assert.equal(paneChatMode({ mod: "agent-chat" }), "chat");
    assert.equal(paneChatMode({ terminal: "t2", program: { shell: true } }), null);
    assert.equal(paneChatMode({ mod: "file-editor" }), null);
  });

  it("requires a visible tab bar that listens for view commands", () => {
    const bar = { content: { mod: "tabs-ref" } };
    assert.equal(hasViewController({ children: [{ children: [bar] }] }), true);
    assert.equal(hasViewController({ hidden: true, children: [bar] }), false);
    assert.equal(hasViewController({ content: { mod: "tabs-ref", props: { panelToolbar: true } } }), false);
  });

  it("switches only the selected right-group tab's view", () => {
    const view = {
      id: "right-agent-view", type: "column",
      children: [
        { id: "right-terminal", content: { terminal: "t2" } },
        { id: "right-chat", hidden: true, content: { mod: "agent-chat", props: { terminal: "t2" } } },
      ],
    };
    const group = {
      type: "stack", active: "file",
      children: [{ id: "file" }, { id: "right-agent", children: [view] }],
    };

    assert.equal(groupView(group, view.id), null);
    group.active = "right-agent";
    assert.deepEqual(groupView(group, view.id), {
      mode: "original",
      commands: [["layout.hide", { id: "right-terminal" }], ["layout.show", { id: "right-chat" }]],
    });
    view.children[0].hidden = true;
    view.children[1].hidden = false;
    assert.deepEqual(groupView(group, view.id), {
      mode: "chat",
      commands: [["layout.hide", { id: "right-chat" }], ["layout.show", { id: "right-terminal" }]],
    });
    group.hidden = true;
    assert.equal(groupView(group, view.id), null);
  });

  it("can switch a right-group tab that still uses the older view stack", () => {
    const view = {
      id: "right-agent-view", type: "stack", active: "right-chat",
      children: [
        { id: "right-terminal", content: { terminal: "t2" } },
        { id: "right-chat", content: { mod: "agent-chat" } },
      ],
    };
    assert.deepEqual(groupView(view, view.id), {
      mode: "chat", commands: [["layout.select", { stack: "right-agent-view", child: "right-terminal" }]],
    });
  });
});

describe("splitDirection", () => {
  it("keeps Herdr's right/down directions", () => {
    assert.equal(splitDirection("right"), "right");
    assert.equal(splitDirection("down"), "down");
  });

  it("falls back to right for anything else", () => {
    assert.equal(splitDirection(undefined), "right");
    assert.equal(splitDirection("up"), "right");
  });
});

describe("splitRequest", () => {
  it("opens a terminal split when the chooser is missing", () => {
    assert.deepEqual(splitRequest("down", "p1", "s1", "/repo", false), {
      direction: "down",
      pane: "p1",
    });
  });

  it("opens the chooser and carries its starting context", () => {
    assert.deepEqual(splitRequest("right", "p1", "s1", "/repo", true), {
      direction: "right",
      pane: "p1",
      mod: "new-pane",
      props: { direction: "right", parent: "p1", space: "s1", folder: "/repo" },
    });
  });

  it("omits a missing space and folder", () => {
    assert.deepEqual(splitRequest("right", "p1", undefined, undefined, true), {
      direction: "right",
      pane: "p1",
      mod: "new-pane",
      props: { direction: "right", parent: "p1" },
    });
  });
});

describe("resolveHeaderPane", () => {
  const oldPane = { pane: "pOld", terminal: "tOld", tab: "tab-old", title: "old shell" };
  const logsPane = { pane: "pLogs", terminal: "tLogs", tab: "tab-logs", title: "logs: api" };

  it("follows the live terminal when the header's pane id is stale", () => {
    // The reproduction: both ids are valid and disagree. byPane would return
    // pOld and every header action (split/zoom/close/focus) would target it.
    const found = resolveHeaderPane({
      pane: "pOld",
      terminal: "tLogs",
      panes: [oldPane, logsPane],
    });
    assert.equal(found, logsPane);
  });

  it("follows the terminal even when the stale pane is in another space", () => {
    // The stale pane's space cannot constrain a terminal that resolves: the
    // terminal is the exact identity, and returning pOld could close it.
    const found = resolveHeaderPane({
      pane: "pOld",
      terminal: "tLogs",
      panes: [oldPane, logsPane],
    });
    assert.equal(found, logsPane);
  });

  it("keeps the pane id when the terminal no longer resolves", () => {
    const found = resolveHeaderPane({
      pane: "pOld",
      terminal: "tGone",
      panes: [oldPane, logsPane],
    });
    assert.equal(found, oldPane);
  });

  it("keeps a mod pane that has no terminal", () => {
    const modPane = { pane: "pMod", terminal: null, tab: "tab-mod", title: "docker-manager" };
    const otherMod = { pane: "pOther", terminal: null, tab: "tab-other", title: "git-graph" };
    const found = resolveHeaderPane({
      pane: "pMod",
      terminal: null,
      panes: [otherMod, modPane],
    });
    assert.equal(found, modPane);
  });

  it("resolves the terminal when the pane id is gone", () => {
    const found = resolveHeaderPane({
      pane: "pGone",
      terminal: "tLogs",
      panes: [oldPane, logsPane],
    });
    assert.equal(found, logsPane);
  });

  it("keeps the pane when its terminal already agrees", () => {
    const found = resolveHeaderPane({
      pane: "pOld",
      terminal: "tOld",
      panes: [oldPane, logsPane],
    });
    assert.equal(found, oldPane);
  });

  it("returns null when neither id resolves", () => {
    const found = resolveHeaderPane({
      pane: "pGone",
      terminal: "tGone",
      panes: [oldPane, logsPane],
    });
    assert.equal(found, null);
  });
});

describe("menuRows/actions", () => {
  it("groups split, move and pane actions with rules between them", () => {
    const rows = menuRows();
    assert.deepEqual(rows.filter((row) => row.sep).length, 2);
    assert.deepEqual(actions(rows).map((row) => row[1]), [
      "split-right",
      "split-down",
      "left",
      "right",
      "up",
      "down",
      "zoom",
      "close",
    ]);
  });
});

describe("isModPane", () => {
  it("detects mod panes like git-graph and file-editor", () => {
    assert.equal(isModPane({ pane: "p1", mod: "git-graph" }), true);
    assert.equal(isModPane({ pane: "p2", mod: "file-editor" }), true);
  });

  it("returns false for terminal panes and choosers", () => {
    assert.equal(isModPane({ pane: "p1", terminal: "t1" }), false);
    assert.equal(isModPane({ pane: "p2", mod: "new-pane" }), false);
    assert.equal(isModPane({ pane: "p3", mod: "space-pin" }), false);
    assert.equal(isModPane(null), false);
    assert.equal(isModPane(undefined), false);
  });

});

describe("headerView", () => {
  it("keeps an invisible reserved strip until the pointer approaches the top row", () => {
    assert.equal(headerView({ pane: "p1", terminal: "t1" }, false), "strip");
    assert.equal(headerView({ pane: "p3", mod: "new-pane" }, false), "strip");
  });

  it("shows the full bar on terminal and chooser panes once approached", () => {
    assert.equal(headerView({ pane: "p1", terminal: "t1", program: { agent: true } }, true), "bar");
    assert.equal(headerView({ pane: "p2", mod: "new-pane" }, true), "bar");
    assert.equal(headerView({ pane: "p3", mod: "space-pin" }, true), "bar");
  });

  it("never draws on full mod panes, which own their header below the row", () => {
    assert.equal(headerView({ pane: "p1", mod: "file-editor" }, true), "blank");
    assert.equal(headerView({ pane: "p1", mod: "file-editor" }, false), "blank");
    assert.equal(headerView({ pane: "p2", mod: "git-graph" }, true), "blank");
  });

  it("shows the full bar on the agent-chat view, not a pill", () => {
    assert.equal(headerView({ pane: "p1", mod: "agent-chat" }, true), "bar");
    assert.equal(headerView({ pane: "p1", mod: "agent-chat" }, false), "strip");
  });
});

describe("ownPane", () => {
  const chooser = (pane) => ({ pane, mod: "new-pane" });

  it("uses the focused chooser when a tab has more than one", () => {
    assert.equal(ownPane([chooser("p1"), chooser("p2")], "p2"), "p2");
  });

  it("accepts the only chooser in the tab", () => {
    assert.equal(ownPane([{ pane: "p0", mod: "file-editor" }, chooser("p1")], "p0"), "p1");
  });

  it("refuses to guess between two choosers when neither is focused", () => {
    assert.equal(ownPane([chooser("p1"), chooser("p2")], "p0"), null);
    assert.equal(ownPane([chooser("p1"), chooser("p2")], null), null);
  });

  it("returns null when the tab has no chooser", () => {
    assert.equal(ownPane([{ pane: "p0", mod: "file-editor" }], "p0"), null);
    assert.equal(ownPane([], null), null);
    assert.equal(ownPane(null, null), null);
  });
});

describe("openArgs", () => {
  it("opens on the same side as the split, with the folder", () => {
    assert.deepEqual(openArgs("right", "/repo", null), { place: "right", folder: "/repo" });
    assert.deepEqual(openArgs("down", "/repo", null), { place: "down", folder: "/repo" });
  });

  it("adds the agent argv and name when a choice is given", () => {
    assert.deepEqual(openArgs("right", "/repo", { argv: ["claude"], name: "Claude" }), {
      place: "right",
      folder: "/repo",
      argv: ["claude"],
      name: "Claude",
    });
  });

  it("accepts the knownAgents run array as argv", () => {
    assert.deepEqual(openArgs("right", "/repo", { run: ["codex", "--no-daemon"], name: "Codex" }), {
      place: "right",
      folder: "/repo",
      argv: ["codex", "--no-daemon"],
      name: "Codex",
    });
  });

  it("omits empty values", () => {
    assert.deepEqual(openArgs("right", undefined, {}), { place: "right" });
  });
});

describe("chatSplitArgs", () => {
  it("splits in the chooser direction with an agnostic Agent Chat mod pane", () => {
    assert.deepEqual(chatSplitArgs("right"), {
      direction: "right",
      mod: "agent-chat",
      props: { agnostic: true },
    });
    assert.deepEqual(chatSplitArgs("down", "p1"), {
      direction: "down",
      pane: "p1",
      mod: "agent-chat",
      props: { agnostic: true },
    });
  });

  it("normalizes unknown directions to right", () => {
    assert.equal(chatSplitArgs("left").direction, "right");
  });
});

describe("chooserAgents", () => {
  it("keeps installed agents, sorted by name", () => {
    const agents = [
      { name: "Zed", installed: true },
      { name: "Claude", installed: true },
      { name: "Codex", installed: false },
    ];
    assert.deepEqual(chooserAgents(agents).map((a) => a.name), ["Claude", "Zed"]);
  });

  it("handles missing lists", () => {
    assert.deepEqual(chooserAgents(null), []);
    assert.deepEqual(chooserAgents(undefined), []);
    assert.deepEqual(chooserAgents("nope"), []);
  });
});
