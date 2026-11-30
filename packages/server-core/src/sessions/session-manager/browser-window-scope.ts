/**
 * Which browsers a chat's agent may list and reach with `windows`, `focus`, `close` and `release`
 * (RUN-06): every one on the desktop, where all of them are the person's own; only the chat's own
 * (opened by it, or bound to it) on a manager that is `chatScoped`, such as the cloud runner's, which
 * serves several members at once.
 */
export function windowsVisibleTo<T extends { ownerSessionId?: string | null; boundSessionId?: string | null }>(
  windows: readonly T[],
  sessionId: string,
  chatScoped: boolean | undefined,
): T[] {
  return chatScoped ? windows.filter(w => w.ownerSessionId === sessionId || w.boundSessionId === sessionId) : [...windows]
}
