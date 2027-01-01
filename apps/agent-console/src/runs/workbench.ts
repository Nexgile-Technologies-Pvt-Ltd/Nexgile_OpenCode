/** What the page about a workbench (TOL-4) says of it: how much it uses, what may be installed, and what was done on it. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { tagOf } from './lengths.ts'

export type Workbench = Answer<'runs.workbenches'>['workbenches'][number]
export type WorkbenchAct = Answer<'runs.workbench_acts'>['acts'][number]
export type FolderEntry = Answer<'runs.workbench_folder'>['entries'][number]

const [MB, GB] = [2 ** 20, 2 ** 30]
/** `1.1 of 4 GB`: both in the unit of what it may have, as memory is counted. */
export function memoryWords({ language }: Pick<Texts, 'language'>, bytes: number, mostMb: number): { now: string; most: string } {
  const [size, unit] = mostMb >= 1024 ? [GB, 'GB'] : [MB, 'MB']
  const number = (value: number, digits: number): string => new Intl.NumberFormat(tagOf(language), { maximumFractionDigits: digits }).format(value)
  const now = bytes / size
  return { now: number(now, size === GB && now < 100 ? 1 : 0), most: `${number((mostMb * MB) / size, 1)}\u00A0${unit}` }
}

/** `prettier, @shop/* from npm, every package of pypi that the area allows` */
export const packagesWords = ({ t }: Pick<Texts, 't'>, packages: Workbench['packages']): string =>
  packages.map(({ from, names }) => (names.includes('*') ? t('workbenches.packages.all', { from }) : t('workbenches.packages.from', { names: names.map(visible).join(', '), from }))).join('; ')

/** The newest acts after the ones that are known, each once, the newest first. When there is a gap between both, only the new ones count, and the others are asked for again. */
export function withNewest(known: Acts | null, { acts, hasMore }: Acts): Acts {
  const last = known?.acts[0]?.number
  if (known === null || last === undefined) return { acts, hasMore }
  const touches = !hasMore || acts.some(({ number }) => number <= last)
  return touches ? { acts: [...acts.filter(({ number }) => number > last), ...known.acts], hasMore: known.hasMore } : { acts, hasMore }
}
export interface Acts { acts: WorkbenchAct[]; hasMore: boolean }

/** What the Runtime told the agent about an act, without the sentence that the page has in its own language: the code and the time. */
export const saysMore = ({ says }: Pick<WorkbenchAct, 'says'>): string | null =>
  says?.replace(/\bCommand \d+ ended with code -?\d+ after (?:\d+ min \d+|[\d.]+) s\.\s*/, '').trim() || null

/** Whether an act has these words, in small letters: in what was done, who did it, what the page says of its end, and what it printed, reached, loaded or was refused. */
export const hasWords = ({ on, by, says, output, reached, refused, packages }: WorkbenchAct, words: string, shown: string): boolean =>
  [shown, on, by?.name, says, output, ...reached, ...refused.flatMap(({ what, why }) => [what, why]), ...packages.map(({ name, version }) => `${name} ${version}`)].some((text) => text != null && lookedFor(text).includes(words))

/** So much of an output stands in the shell: what a person looks for is at its end. */
const LINES = 12
/** The last lines, and how many stand before them. `isCut`: what came is not all of it. */
export function lastLines(output: string, most = LINES): { text: string; before: number } {
  const lines = output.replace(/\n+$/, '').split('\n')
  return lines.length <= most ? { text: lines.join('\n'), before: 0 } : { text: lines.slice(-most).join('\n'), before: lines.length - most }
}

export interface FolderNode { name: string; entry: FolderEntry | null; path: string; inside: FolderNode[] }
/** The paths as folders in folders. A folder that has no line of its own is there all the same. */
export function treeOf(entries: readonly FolderEntry[]): FolderNode[] {
  const root: FolderNode = { name: '', entry: null, path: '', inside: [] }
  const byPath = new Map<string, FolderNode>([['', root]])
  const nodeAt = (path: string): FolderNode => {
    const known = byPath.get(path)
    if (known) return known
    const cut = path.lastIndexOf('/')
    const node: FolderNode = { name: path.slice(cut + 1), entry: null, path, inside: [] }
    byPath.set(path, node)
    nodeAt(cut < 0 ? '' : path.slice(0, cut)).inside.push(node)
    return node
  }
  for (const entry of entries) nodeAt(entry.path).entry = entry
  const isFolder = ({ entry, inside }: FolderNode): boolean => entry === null || entry.kind === 'folder' || inside.length > 0
  for (const { inside } of byPath.values()) inside.sort((a, b) => Number(isFolder(b)) - Number(isFolder(a)) || (a.name < b.name ? -1 : 1))
  return root.inside
}
