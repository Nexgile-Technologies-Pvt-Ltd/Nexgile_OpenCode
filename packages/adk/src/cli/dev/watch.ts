/** Says when a file of the folder was saved. */
import { lstatSync, readdirSync, watch } from 'node:fs'
import { join } from 'node:path'

/** The system tells at once. It does not tell for every kind of disk, such as one of another machine: so somebody also looks. */
const LOOK_MS = 1_000
/** An editor can write a file in several steps. The folder has to be the same for so long. */
const CALM_MS = 40
/** More files than a package may have (2,000): a project in code also has files that write none. The look takes about 0.1 s then. */
const MOST_FILES = 20_000

export interface Watch {
  /** Settles after the next change, with when it was seen (`performance.now()`), or when the signal is aborted. */
  next(): Promise<number>
  close(): void
}

/** Names that nobody looks at: what begins with a dot, and in a project in code what was installed. */
const isQuiet = (name: string): boolean => name.startsWith('.') || name === 'node_modules'

/** What tells one state of the folder from another without reading it. `extra` are files that are no part of the package. */
function look(folder: string, extra: readonly string[]): string {
  const lines: string[] = []
  const add = (path: string): boolean => {
    try {
      const { size, mtimeMs, ino, mode } = lstatSync(path)
      lines.push(`${path} ${size} ${mtimeMs} ${ino} ${mode}`)
    } catch {
      return false
    }
    return true
  }
  const read = (at: string): void => {
    let entries
    try {
      entries = readdirSync(at, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (isQuiet(entry.name) || lines.length > MOST_FILES) continue
      const path = join(at, entry.name)
      add(path)
      if (entry.isDirectory()) read(path)
    }
  }
  read(folder)
  for (const path of extra) add(path)
  return lines.join('\n')
}

export function watchFolder(folder: string, extra: readonly string[], signal: AbortSignal): Watch {
  let seen = look(folder, extra)
  let wake = () => {}
  let isClosed = false
  const isOver = () => isClosed || signal.aborted
  // not the folder of a file elsewhere: looking once a second is enough for it
  const watchers = [folder].flatMap((path) => {
    try {
      // what the Runtime writes is below a name with a dot
      const isOurs = (name: string) => !name.split(/[\\/]/).some(isQuiet) || extra.includes(join(folder, name))
      const watcher = watch(path, { recursive: true, persistent: false }, (_, name) => (name === null || isOurs(String(name)) ? wake() : undefined))
      // too many folders for the system: looking is enough
      watcher.on('error', () => watcher.close())
      return [watcher]
    } catch {
      return []
    }
  })
  const pause = (ms: number, wakes: boolean) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms)
      function done() {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        wake = () => {}
        resolve()
      }
      if (wakes) wake = done
      signal.addEventListener('abort', done, { once: true })
    })
  return {
    async next() {
      while (!isOver()) {
        let now = look(folder, extra)
        if (now !== seen) {
          const at = performance.now()
          for (let before = ''; before !== now && !isOver(); ) {
            before = now
            await pause(CALM_MS, false)
            now = look(folder, extra)
          }
          seen = now
          return at
        }
        await pause(LOOK_MS, true)
      }
      return performance.now()
    },
    close() {
      isClosed = true
      wake()
      for (const watcher of watchers) watcher.close()
    },
  }
}
