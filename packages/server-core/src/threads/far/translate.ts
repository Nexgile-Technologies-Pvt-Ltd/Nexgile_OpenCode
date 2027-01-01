/**
 * Paths in what a workspace and a thread's machine tell each other (MCH-2). In containers both have the same folders and nothing is done;
 * where they do not, as on a developer's machine, each reads its own paths.
 */
import type { MachineLine } from './line'

export interface Translator {
  toHome<T>(value: T): T
  toHere<T>(value: T): T
}

const same: Translator = { toHome: value => value, toHere: value => value }

/** `here`: the folder of this machine's data; `home`: the workspace's. */
export function translator(here: string, home: string): Translator {
  if (here === home) return same
  // As both stand in JSON text
  const [mine, theirs] = [here, home].map(folder => JSON.stringify(folder).slice(1, -1)) as [string, string]
  const between = (from: string, to: string) => <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value).replaceAll(from, to)) as T)
  return { toHome: between(mine, theirs), toHere: between(theirs, mine) }
}

/** The line to the workspace, with the paths of each. */
export function translated(line: MachineLine, { toHome, toHere }: Translator): MachineLine {
  return { home: async (message, options) => toHere(await line.home(message.kind === 'files' ? message : toHome(message), options)) }
}
