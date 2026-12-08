/**
 * Resolve the current view and the command for switching a right-group tab.
 * Its native terminal and chat share the same backing terminal.
 */
export function groupView(layout, stackId) {
  if (!layout || layout.hidden) return null;
  if (layout.id === stackId) {
    const original = layout.children?.find((child) => child.content?.terminal);
    const chat = layout.children?.find((child) => child.content?.mod === "agent-chat");
    if (!original || !chat) return null;
    const stacked = layout.type === "stack";
    const showingChat = stacked ? layout.active === chat.id : !chat.hidden;
    const next = showingChat ? original.id : chat.id;
    const current = showingChat ? chat.id : original.id;
    return {
      mode: showingChat ? "chat" : "original",
      commands: stacked
        ? [["layout.select", { stack: stackId, child: next }]]
        : [["layout.hide", { id: current }], ["layout.show", { id: next }]],
    };
  }
  const children = layout.children ?? [];
  if (layout.type === "stack") {
    const active = children.find((child) => child.id === layout.active && !child.hidden)
      ?? children.find((child) => !child.hidden);
    return groupView(active, stackId);
  }
  for (const child of children) {
    const view = groupView(child, stackId);
    if (view) return view;
  }
  return null;
}
