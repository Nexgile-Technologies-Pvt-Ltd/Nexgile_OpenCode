import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { EntryContent } from '../../entry/entry.ts'
import { type GraphEntry, graphEntryOf, type GraphKind } from '../entry.ts'

const FIXTURES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')
/** The entries of an example package, as the map of a Studio project has them. */
export function figures(name = 'figures'): GraphEntry[] {
  const FOLDER = join(FIXTURES, name, 'ontology')
  return readdirSync(FOLDER).flatMap((folder) =>
    readdirSync(join(FOLDER, folder)).flatMap((file) => {
      const { state, ...content } = Bun.YAML.parse(readFileSync(join(FOLDER, folder, file), 'utf8')) as EntryContent & { state: 'approved' }
      return graphEntryOf({ kind: folder.slice(0, -1), content, state }) ?? []
    }),
  )
}
export const entry = (kind: GraphKind, id: string, more: Partial<GraphEntry> = {}): GraphEntry => ({ kind, id, title: id, state: 'approved', sources: [], ...more })
export const link = (id: string, from: string, to: string, more: Partial<GraphEntry> = {}): GraphEntry => entry('link', id, { from, to, ...more })

/** A company of made-up things, always the same for the same number: most things belong to one of a few large ones, as in a real one. */
export function company(count: number, seed = 7): GraphEntry[] {
  let at = seed
  const next = (): number => (at = (at * 16807) % 2147483647) / 2147483647
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!
  const entries: GraphEntry[] = []
  const objects: string[] = []
  while (entries.length < count) {
    const id = `e${entries.length}`
    const kind = objects.length < 3 ? 'object' : pick(['object', 'object', 'link', 'link', 'number', 'word', 'thing'] as const)
    const near = (): string => `object/${objects[Math.floor(objects.length * next() ** 2)]!}`
    const more = { state: pick(['approved', 'approved', 'approved', 'draft'] as const), sources: [pick(['CRM', 'ERP', 'Support'])], area: pick(['Sales', 'Finance', 'Stock']), owner: pick(['role:sales-head', 'role:finance-head']) }
    if (kind === 'object') objects.push(id)
    entries.push(kind === 'link' ? link(id, near(), near(), more) : entry(kind, id, { ...more, ...(kind === 'number' || kind === 'word' ? { about: [near()] } : {}), ...(kind === 'thing' ? { parts: [near(), near()] } : {}) }))
  }
  return entries
}
