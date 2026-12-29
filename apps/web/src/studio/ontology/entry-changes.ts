/**
 * What is different between two contents of one entry (ONT-6), with the sentences of the comparison of two versions (STU-7). A draft that
 * misses something has no such sentences: then each field that differs is shown with its two values.
 */
import type { TFunction } from 'i18next'
import { diffContents, type EntryContent } from '@nexgile/agent-ontology/entry'
import { describeChanges, type Change, type Risk } from '@nexgile/agent-spec/changes'
import { readPackage } from '@nexgile/agent-spec/files'
import { filePath, type PartName } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioChange, StudioMapChange, StudioMapKind } from '@nexgile/platform-client'
import { placesOf } from '../changes/places'
import { sentenceOf, type Sentence } from '../changes/sentences'
import { fieldLabel, valueWords } from './entry-words'

type Content = Readonly<Record<string, unknown>>

export const PART: Readonly<Record<StudioMapKind, PartName>> = { object: 'objects', link: 'links', read: 'reads', rule: 'rules', action: 'actions', number: 'numbers', example: 'examples' }

export type ChangeLine =
  /** `inside`: which field of the entry the sentence is about, as the comparison of two versions says it. */
  | { form: 'sentence'; sentence: Sentence; risk: Risk; inside: string[] }
  | { form: 'values'; label: string; before: string | null; after: string | null }

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The content with one side of these changes in it. */
export function withSide(content: Content, changes: readonly StudioMapChange[], side: 'before' | 'after'): Content {
  const next = structuredClone(content) as Record<string, unknown>
  for (const change of changes) {
    const { path } = change
    const last = path.at(-1)
    // the source stands beside the content, and what it says is no field of it
    if (last === undefined || path[0] === 'source') continue
    let group = next
    for (const name of path.slice(0, -1)) {
      if (!isGroup(group[name])) group[name] = {}
      group = group[name] as Record<string, unknown>
    }
    if (change[side] === undefined) delete group[last]
    else group[last] = structuredClone(change[side])
  }
  return next
}

/** The fields that the service sends beside the content, and those that nobody has said yet of a draft. Both sides get the same ones, so they are never a change. */
const ALIKE = { state: 'draft', source: { kind: 'person', ref: 'x' } }
const UNSAID = { owner: 'role:x', valid: { from: '2026-01-01', until: null } }

function described(kind: StudioMapKind, before: Content, after: Content): readonly Change[] | null {
  const path = filePath(PART[kind], String(after.id))
  const unsaid = Object.fromEntries(Object.entries(UNSAID).filter(([field]) => before[field] === undefined && after[field] === undefined))
  const version = (content: Content) => {
    const { package: open } = readPackage(new Map([[path, new TextEncoder().encode(JSON.stringify({ ...content, ...unsaid, ...ALIKE }))]]))
    return { model: open.model, files: open.files, broken: open.broken }
  }
  const [was, is] = [version(before), version(after)]
  if (was.broken.has(path) || is.broken.has(path)) return null
  return describeChanges(was, is).changes
}

const ORDER: readonly Risk[] = ['riskier', 'unclear', 'neutral', 'safer']

export function changeLines(t: TFunction, kind: StudioMapKind, before: Content, after: Content): ChangeLine[] {
  const changes = described(kind, before, after)
  if (changes) {
    return [...changes]
      .sort((a, b) => ORDER.indexOf(a.risk) - ORDER.indexOf(b.risk))
      .map((change) => {
        const said = { ...change, title: change.title ?? change.id } as unknown as StudioChange
        return { form: 'sentence', sentence: sentenceOf(said, t, 'action'), risk: change.risk, inside: placesOf(said, t).slice(1) }
      })
  }
  return diffContents(before as EntryContent, after as EntryContent).map(({ path, before: was, after: is }) => ({
    form: 'values',
    label: written([fieldLabel(t, kind, path[0]!), ...path.slice(1)].join(', ')),
    before: was === undefined ? null : valueWords(t, was),
    after: is === undefined ? null : valueWords(t, is),
  }))
}
