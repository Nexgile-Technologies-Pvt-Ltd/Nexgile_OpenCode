/**
 * What is different between two contents of one entry (ONT-6), with the sentences of the comparison of two versions (STU-7). A draft that
 * misses something has no such sentences: then each field that differs is shown with its two values.
 */
import type { TFunction } from 'i18next'
import { diffContents, type EntryContent } from '@nexgile/agent-ontology/entry'
import { describeChanges, type Change, type Risk } from '@nexgile/agent-spec/changes'
import { readPackage } from '@nexgile/agent-spec/files'
import { filePath, type PartName } from '@nexgile/agent-spec/schema'
import { variantInFile, wholeRuleOf, withOnly, type VariantPart } from '@nexgile/agent-spec/tables'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioChange, StudioMapChange, StudioMapKind } from '@nexgile/platform-client'
import { placesOf } from '../changes/places'
import { sentenceOf, type Sentence } from '../changes/sentences'
import type { StepTitles } from '../words'
import { fieldLabel, ownerWords, rowsOf, valueWords } from './entry-words'
import type { MapKind } from './map-entry'

type Content = Readonly<Record<string, unknown>>

/** In which folder of a package an entry of this kind stands. A match is in the company map only. */
export const PART: Readonly<Record<StudioMapKind, PartName> & Partial<Record<MapKind, PartName>>> = { object: 'objects', link: 'links', thing: 'things', word: 'words', read: 'reads', rule: 'rules', variant: 'rules', action: 'actions', number: 'numbers', example: 'examples' }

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

/** What the page of a variant has to know of its rule: the columns of the table, so that a cell can be read. */
type RuleOfVariant = Readonly<Record<string, unknown>> | null

/** An entry as the file of a package has it. A variant is one that stands alone in its table; a rule only names its variants. */
function asInFile(kind: MapKind, content: Content, rule: RuleOfVariant): Content | null {
  if (kind === 'rule') return wholeRuleOf(content, () => null)
  if (kind !== 'variant') return content
  const table = rule && isGroup(rule.table) && isGroup(rule.table.variants) ? rule.table : null
  if (!rule || !table) return null
  return withOnly({ ...rule, table: { ...table, variants: { ...(table.variants as object), by: content.by } } }, variantInFile(content as VariantPart['content'], 'draft'))
}

function described(kind: MapKind, beforeAsEntry: Content, afterAsEntry: Content, rule: RuleOfVariant): readonly Change[] | null {
  const [before, after] = [asInFile(kind, beforeAsEntry, rule), asInFile(kind, afterAsEntry, rule)]
  if (!before || !after) return null
  const part = PART[kind]
  if (!part) return null
  const path = filePath(part, String(after.id))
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

/** `rule`: of a variant, what its rule says now. `titles`: what the columns in a formula and in a condition are called, where somebody knows it. */
export function changeLines(t: TFunction, kind: MapKind, before: Content, after: Content, rule: RuleOfVariant = null, titles: StepTitles = 'action'): ChangeLine[] {
  const changes = described(kind, before, after, rule)
  if (changes) {
    return [...changes]
      .sort((a, b) => ORDER.indexOf(a.risk) - ORDER.indexOf(b.risk))
      .map((change) => {
        const said = { ...change, title: change.title ?? change.id } as unknown as StudioChange
        return { form: 'sentence', sentence: sentenceOf(said, t, titles), risk: change.risk, inside: placesOf(said, t).slice(kind === 'variant' ? 2 : 1) }
      })
  }
  const found = diffContents(before as EntryContent, after as EntryContent)
  if (kind === 'match') {
    // what is compared reads as whole lines, and not as the third name in the second of them
    const said = (content: Content, field: string) => rowsOf(t, kind, content).find((row) => row.field === field)?.lines.join('; ') ?? null
    return [...new Set(found.map(({ path }) => path[0]!))].map((field) => ({ form: 'values', label: written(fieldLabel(t, kind, field)), before: said(before, field), after: said(after, field) }))
  }
  const words = (path: readonly string[], value: unknown) => (value === undefined ? null : path.length === 1 && path[0] === 'owner' && typeof value === 'string' ? ownerWords(t, value) : valueWords(t, value))
  return found.map(({ path, before: was, after: is }) => ({
    form: 'values',
    label: written([fieldLabel(t, kind, path[0]!), ...path.slice(1)].join(', ')),
    before: words(path, was),
    after: words(path, is),
  }))
}
