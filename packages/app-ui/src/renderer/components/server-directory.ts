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
 * not opened yet is opened first (`open`), so Select never takes another folder than the one the field says. A folder
 * that only leads to the workspace's own (`onTheWay`) cannot be taken: highlighted, it is opened (`take: false`), and
 * listed, there is nothing to select yet.
 */
export function directoryToSelect(state: {
  highlighted: string | null
  typed: string
  listed: string | null
  onTheWay?: (path: string) => boolean
}): { path: string; open: boolean; take?: false } | null {
  if (state.highlighted) return state.onTheWay?.(state.highlighted) ? { path: state.highlighted, open: true, take: false } : { path: state.highlighted, open: false }
  const typed = state.typed.trim()
  if (typed && typed !== state.listed) return { path: typed, open: true }
  return state.listed && !state.onTheWay?.(state.listed) ? { path: state.listed, open: false } : null
}

/**
 * Opens the folder the picker starts in: `initial` (what the field behind it says), else the server's home, as the
 * server names it (`home`), by `~` on a server that cannot, or its root. A folder that cannot be opened is passed over:
 * the picker is where a wrong path is put right, so it never starts with an error and nothing to pick from. Fails with
 * the error of the last one.
 */
export async function openStartFolder(initial: string | undefined, open: (path: string) => Promise<void>, home: () => Promise<string>): Promise<void> {
  const starts = [...(initial?.trim() ? [async () => initial] : []), home, async () => '~', async () => '/']
  let problem: unknown
  for (const start of starts) {
    try {
      await open(await start())
      return
    } catch (error) {
      problem = error
    }
  }
  throw problem
}
