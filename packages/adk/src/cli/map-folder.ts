/** The business map of a package in a folder, for the `map` commands. */
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { FILE_KINDS } from '@nexgile/agent-ontology'
import { valueOfFile } from '@nexgile/agent-spec/files'
import { joinFiles, MAP_FILE, mapFileText, readMapFile, sameFile, type MapOnDisk } from '../map/state.ts'
import type { Surroundings } from './command.ts'
import { CommandError, EXIT, fileError, wrongUse } from './exit.ts'
import { findingsOf, type Finding } from './findings.ts'
import { openFiles, type PackageFolder } from './folder.ts'
import { writeWhole } from './whole-file.ts'

export interface MapFolder extends PackageFolder {
  disk: MapOnDisk
  /** Writes these files and what is known about the map, all or none. Gives the paths that are new or different. */
  write(files: ReadonlyMap<string, Uint8Array>, disk: MapOnDisk): Promise<string[]>
}

export type MapRead = { ok: true; folder: MapFolder } | { ok: false; findings: Finding[] }

export async function readMapFolder(word: string | undefined, around: Surroundings, at: string): Promise<MapRead> {
  const read = openFiles(word, around)
  const { folder, files, findings, show } = read
  if (!files.has('agent-package.yaml')) throw wrongUse(`${show('')} is no folder of a package: there is no agent-package.yaml. "nexgile-agents init" makes one.`)
  if (findings.length > 0) return { ok: false, findings }
  let text: string | undefined
  try {
    text = readFileSync(join(folder, MAP_FILE), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw fileError(err, show(MAP_FILE), 'read')
  }
  const known = readMapFile(text)
  if (!known) throw new CommandError(EXIT.problem, 'wrong_file', `${show(MAP_FILE)} is not as this command wrote it. Take it back from Git. Without it, what is open and what was found last is lost, but no entry is.`)
  const joined = await joinFiles(files, known, at)
  if (!joined.ok) return { ok: false, findings: findingsOf(joined.problems, show) }
  return {
    ok: true,
    folder: {
      ...read,
      disk: joined.disk,
      async write(changed, disk) {
        const all = new Map([...changed, [MAP_FILE, new TextEncoder().encode(mapFileText(disk))]])
        const before = (path: string): Uint8Array | undefined => (path !== MAP_FILE ? files.get(path) : text === undefined ? undefined : new TextEncoder().encode(text))
        const other = [...all].filter(([path, bytes]) => !sameFile(before(path) ?? new Uint8Array(), bytes))
        if (other.length > 0) await writeWhole(other.map(([path, bytes]) => ({ path: join(folder, path), bytes })), 'replace', (path) => show(path.slice(folder.length + 1)))
        return other.map(([path]) => path)
      },
    },
  }
}

/** The name in agent-package.yaml, or the one of its folder: a draft of a package can have none. */
export function nameOf({ files, folder }: MapFolder): string {
  const manifest = valueOfFile('agent-package.yaml', files.get('agent-package.yaml')!) as { name?: unknown } | undefined
  return typeof manifest?.name === 'string' ? manifest.name : basename(folder)
}

const ENTRY = new RegExp(`^(?:(${FILE_KINDS.join('|')})/([a-z0-9-]+)|(variant)/([a-z0-9-]+\\.[a-z0-9-]+))$`)
const FILE = new RegExp(`(?:^|/)ontology/(${FILE_KINDS.join('|')})s/([a-z0-9-]+)\\.yaml$`)

/** `object/invoice`, `variant/refund.austria`, or the path of its file, as the shell completes it. */
export function entryIn(word: string): string {
  const found = ENTRY.exec(word) ?? FILE.exec(word.replaceAll('\\', '/'))
  if (!found) throw wrongUse('--entry is one entry, such as object/invoice, or the path of its file.')
  return `${found[1] ?? found[3]}/${found[2] ?? found[4]}`
}

/** The day of the person at this machine: year, month and day. */
export function today(now = new Date()): string {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}
