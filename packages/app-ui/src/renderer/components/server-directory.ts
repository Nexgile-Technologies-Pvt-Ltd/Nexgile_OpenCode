/** The rules of the server's folder picker (`ServerDirectoryBrowser`). */

/** The words for a folder that could not be listed: the server's own system errors name a code and a call. */
export function directoryProblemKey(message: string): string | null {
  if (/\bENOTDIR\b/.test(message)) return 'settings.server.directory.isFile'
  if (/\bENOENT\b/.test(message)) return 'settings.server.directory.missing'
  if (/\b(?:EACCES|EPERM)\b/.test(message)) return 'settings.server.directory.noAccess'
  return null
}

/**
 * What **Select** takes: the folder highlighted in the list, else the folder that is listed. A path that was typed and
 * not opened yet is opened first (`open`), so Select never takes another folder than the one the field says.
 */
export function directoryToSelect(state: { highlighted: string | null; typed: string; listed: string | null }): { path: string; open: boolean } | null {
  if (state.highlighted) return { path: state.highlighted, open: false }
  const typed = state.typed.trim()
  if (typed && typed !== state.listed) return { path: typed, open: true }
  return state.listed ? { path: state.listed, open: false } : null
}
