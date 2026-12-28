export function neovimGridHeight(displayHeight: number, terminalRows: number, minHeight = 1): number {
  const contentHeight = Number.isFinite(displayHeight) ? Math.max(1, Math.floor(displayHeight)) : 1;
  const maxVisibleLines = Math.max(5, Math.floor(terminalRows * 0.3));
  // The maximum wins over the configured minimum so that a tall prompt cannot
  // crowd out the conversation in a short terminal.
  return Math.min(Math.max(contentHeight, minHeight), maxVisibleLines);
}
