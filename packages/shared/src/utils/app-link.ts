/**
 * What a `nexgilecode://` link may open and start: the one list the desktop app, the server and the web app read.
 *
 * Anybody can write such a link: a web page the agent has open in the Browser panel (which follows it without a
 * click), a file the agent quotes in an answer, a program on the computer. So a link shows a page, or gets a new chat
 * ready with its text in the message box; it never sends that text, never picks the chat's permission mode, folder or
 * model, and never deletes, renames or copies something by itself. What the app's own buttons start goes through
 * `navigate(routes.action.…)`, not through a link.
 */

/** The first part of every route that shows a page of the app. */
export const APP_VIEW_PREFIXES: readonly string[] = [
  'allSessions', 'flagged', 'archived', 'state', 'label', 'view', 'board', 'sources', 'skills', 'specs', 'steering',
  'automations', 'hooks', 'projects', 'pages', 'artifacts', 'workflows', 'work-items', 'all-work', 'settings',
]

export function isAppViewPrefix(firstSegment: string | undefined): boolean {
  return firstSegment !== undefined && APP_VIEW_PREFIXES.includes(firstSegment)
}

export interface LinkAction {
  action: string
  actionParams?: Record<string, string>
}

/** What a link's new chat may carry: its text waits in the message box until the person sends it. */
const NEW_CHAT_PARAMS = ['input', 'name', 'project', 'label', 'status'] as const

/** The part of a link's action that may be done; null when a link can't do it. */
export function allowedLinkAction(action: string, params: Record<string, string> = {}): LinkAction | null {
  if (action === 'new-session' || action === 'new-chat') {
    const kept = NEW_CHAT_PARAMS.flatMap(key => params[key] === undefined ? [] : [[key, params[key]] as const])
    return { action: 'new-session', ...(kept.length > 0 ? { actionParams: Object.fromEntries(kept) } : {}) }
  }
  if ((action === 'flag-session' || action === 'unflag-session') && params.id) return { action, actionParams: { id: params.id } }
  return null
}

/** A link's page or action, as the app's navigation reads it. */
export interface AppLink {
  /** The workspace it names; none means the one the person is in. */
  workspaceId?: string
  view?: string
  action?: string
  actionParams?: Record<string, string>
  /** `?window=focused` or `?window=full`: in a window (or tab) of its own. */
  ownWindow: boolean
}

/** Reads a `nexgilecode://` link; null for one that is no page and no action of the app (`auth-callback`, `mcp/install`, …). */
export function parseAppLink(url: string): AppLink | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'nexgilecode:') return null
  // nexgilecode://allSessions/session/abc: the host is the route's first part
  let parts = [parsed.hostname, ...parsed.pathname.split('/').filter(Boolean)]
  const windowMode = parsed.searchParams.get('window')
  const link: AppLink = { ownWindow: windowMode === 'focused' || windowMode === 'full' }
  if (parts[0] === 'workspace') {
    if (!parts[1]) return null
    link.workspaceId = parts[1]
    parts = parts.slice(2)
  }
  if (isAppViewPrefix(parts[0])) return { ...link, view: parts.join('/') }
  if (parts[0] !== 'action' || !parts[1]) return null
  const params: Record<string, string> = parts[2] ? { id: parts[2] } : {}
  parsed.searchParams.forEach((value, key) => {
    if (key !== 'window' && key !== 'sidebar') params[key] = value
  })
  return { ...link, action: parts[1], ...(Object.keys(params).length > 0 ? { actionParams: params } : {}) }
}
