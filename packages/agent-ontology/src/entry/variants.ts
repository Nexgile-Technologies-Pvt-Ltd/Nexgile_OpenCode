/**
 * A rule whose table has variants, as entries of the map: the rule itself, with the basis of its table, and one entry for each variant. So one
 * person approves the table of the company, another one what is different in their country, and a change of the one is no change of the other.
 *
 * All of them stand in one file, that of the rule. `partsOfRuleFile` of `@nexgile/agent-spec/tables` says what belongs to which.
 */
import { bodiesOf, partId, partOfId, partsOfRuleFile, variantInFile, withBody, wholeRuleOf, type JsonGroup } from '@nexgile/agent-spec/tables'
import type { FileKind } from '../kinds.ts'
import type { EntryContent, MapEntry } from './entry.ts'
import { aloneBecause } from './review.ts'

/** An entry as its file has it. `state` and `approved` are what stands there, which somebody may have typed. */
export interface EntryInFile {
  kind: MapEntry['kind']
  /** Without `state` and `approved`. */
  content: EntryContent
  state: unknown
  approved: unknown
  ofMoney?: true
}

/** The entry whose file holds this one: the rule of a variant, and each other entry itself. */
export function fileEntryOf({ kind, id }: { kind: MapEntry['kind']; id: string }): { kind: FileKind; id: string } {
  return kind === 'variant' ? { kind: 'rule', id: partOfId(id)?.rule ?? id } : { kind, id }
}

/** The entries that stand in the file of one: the rule and its variants, and for any other kind the entry alone. */
export function entriesInFile(kind: FileKind, { state, approved, ...content }: JsonGroup & EntryContent): EntryInFile[] {
  if (kind !== 'rule') return [{ kind, content: content as EntryContent, state, approved }]
  const { basis, variants } = partsOfRuleFile(content)
  const rule = basis as JsonGroup & EntryContent
  const ofMoney = aloneBecause({ kind, content: rule }) === 'money'
  return [
    { kind, content: rule, state, approved },
    ...variants.map((one): EntryInFile => ({ kind: 'variant', content: one.content as EntryContent, state: one.state, approved: one.approved, ...(ofMoney && { ofMoney }) })),
  ]
}

/** What stands in the file about a variant, from its entry. An approval stands there only while it holds, or as that of an outdated one. */
export function variantOfEntry({ content, state, approved }: Pick<MapEntry, 'content' | 'state' | 'approved'>): JsonGroup {
  return variantInFile(content as EntryContent & { title: string }, state, state === 'approved' || state === 'outdated' ? approved : undefined)
}

/** An entry with its state as its file has it. */
export const withState = ({ content, state, approved }: Pick<MapEntry, 'content' | 'state' | 'approved'>): JsonGroup => ({ ...content, state, ...(approved && (state === 'approved' || state === 'outdated') && { approved }) })

/**
 * The file of a rule after a decision about some of its entries: the rule itself, some of its variants, or both. Everything else stays as it stands in
 * the file (`before`). `known`: what the map has for a variant that the basis names and the file does not, because an older basis came back. Null: the
 * rule has no file yet, so there is nothing that a variant could be written into.
 */
export function ruleFileWith(before: JsonGroup | null, changed: readonly Pick<MapEntry, 'kind' | 'content' | 'state' | 'approved'>[], known: (id: string) => MapEntry | undefined): JsonGroup | null {
  const own = changed.find(({ kind }) => kind === 'rule')
  const bodies = before ? bodiesOf(before) : new Map<string, JsonGroup>()
  let rule = own ? wholeRuleOf(withState(own), (variant) => {
    const entry = known(partId(own.content.id, variant))
    return bodies.get(variant) ?? (entry ? variantOfEntry(entry.inUse ? { ...entry.inUse, state: 'approved' } : { content: entry.content, state: 'draft' }) : null)
  }) : before
  if (rule === null) return null
  for (const entry of changed) if (entry.kind === 'variant') rule = withBody(rule, partOfId(entry.content.id)!.variant, variantOfEntry(entry), entry.content.by)
  return rule
}

/** The rule as it is worked out: its basis with what the map has for each of its variants. The very same content for a rule without any. */
export function wholeRule(content: EntryContent, variantOf: (id: string) => Pick<MapEntry, 'content' | 'state' | 'approved'> | undefined): EntryContent {
  return wholeRuleOf(content, (variant) => { const found = variantOf(partId(content.id, variant)); return found ? variantOfEntry(found) : null }) as JsonGroup & EntryContent
}

/** The entries of a map in which each rule is whole, for a check that works it out. The very same entries when no rule has variants. */
export function withWholeRules(entries: readonly MapEntry[]): ReadonlyMap<MapEntry, MapEntry> {
  const variants = new Map(entries.filter(({ kind }) => kind === 'variant').map((entry) => [entry.content.id, entry]))
  return new Map(entries.filter(({ kind }) => kind === 'rule').map((entry) => {
    const content = wholeRule(entry.content, (id) => variants.get(id))
    return [entry, content === entry.content ? entry : { ...entry, content }]
  }))
}
