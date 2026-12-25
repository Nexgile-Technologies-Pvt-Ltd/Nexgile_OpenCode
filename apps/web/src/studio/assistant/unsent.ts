/** What a person wrote and did not send: it is there again after another page or a reload, until the tab is closed. */
const PREFIX = 'nexgile.studio.assistant.'
const keyOf = (projectId: string, chatId: string | null) => `${PREFIX}${projectId}.${chatId ?? 'new'}`

export function unsentText(projectId: string, chatId: string | null): string {
  try {
    return window.sessionStorage.getItem(keyOf(projectId, chatId)) ?? ''
  } catch {
    return ''
  }
}

export function keepUnsent(projectId: string, chatId: string | null, text: string): void {
  try {
    if (text === '') window.sessionStorage.removeItem(keyOf(projectId, chatId))
    else window.sessionStorage.setItem(keyOf(projectId, chatId), text)
  } catch {
    // A browser that keeps nothing: the text is in the page only
  }
}
