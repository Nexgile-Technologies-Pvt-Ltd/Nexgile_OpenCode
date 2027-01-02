/** A found rule as a draft for the map: its sentence, what can be computed out of it, where it stands, and what is still open. */
import { startOf } from '@nexgile/agent-spec/cut'
import { PACKAGE_LIMITS, type Source, type Validity } from '@nexgile/agent-spec/schema'
import { taxesIn, withTaxes } from '../columns/tax.ts'
import { unitsIn, withUnits } from '../columns/units.ts'
import { idFrom } from '../entry/map.ts'
import type { Find } from '../entry/merge.ts'
import { byRisk, type OpenPoint } from '../entry/open.ts'
import type { FoundRule, FoundThing } from './answer.ts'
import { gapsOf, gapsOfCases, completed, type AboutDocument, type AskedOnce } from './gaps.ts'
import { PROMPT_VERSION } from './model.ts'
import { inputOf, ruleForm, sayRule, wordsOf, type Reading, type RuleForm, type Statement } from './reading.ts'

/** Who decides when the text names nobody. A person has to say who that is. */
export const NOBODY_NAMED = 'role:process-owner'

export interface Origin {
  /** By the name of a document, the digest of its text. */
  digests: ReadonlyMap<string, string>
  readAt: string
}

export function sourceOf({ document, found }: Statement, model: string, { digests, readAt }: Origin): Source {
  const digest = digests.get(document.name)
  return { kind: 'document', ref: startOf(document.name.replace(/[\p{Cc}\p{Cf}]/gu, ' '), PACKAGE_LIMITS.value), place: found.place, quote: found.sentence, ...(digest === undefined ? {} : { digest }), read_at: readAt, found_by: { method: 'model', model: startOf(model, PACKAGE_LIMITS.title), prompt: PROMPT_VERSION } }
}

const listed = (sources: Source[]): Source | Source[] => (sources.length === 1 ? sources[0]! : sources.slice(0, PACKAGE_LIMITS.sources))

/** Struck words, open changes and comments of a Word file at the sentence of a rule. */
function marksAt({ document, found }: Statement): OpenPoint[] {
  const { from, to, block } = found
  const next = document.blocks[block.id]?.from ?? document.text.length
  const points: OpenPoint[] = document.changes
    // Words that were only taken out have no place of their own: they count when they stood inside of the sentence
    .filter((change) => (change.from === change.to ? from < change.from && change.from < to : change.from < to && change.to > from))
    .map((change) => ({ kind: 'question', code: 'open_change', risk: 'high', text: `Does this change hold? ${change.old === '' ? `“${change.new}” was added` : change.new === '' ? `“${change.old}” was taken out` : `“${change.old}” was changed to “${change.new}”`} in the document, and nobody has accepted it yet. The draft has the new words.` }))
  for (const { at, text } of document.struck) if (from <= at && at <= to) points.push({ kind: 'warning', code: 'struck_text', risk: 'low', text: `Words in this sentence are struck through: “${startOf(text, 300)}”. The draft does not have them.` })
  for (const { at, text } of document.comments) if (from <= at && at <= next) points.push({ kind: 'warning', code: 'comment', risk: 'middle', text: `Somebody left a comment at this place: “${startOf(text, 500)}” It is not in the draft.` })
  return points
}

export interface DraftedRule {
  find: Find
  form: RuleForm
  /** The cases that the form was made of, or null when a person decides. */
  reading: Reading | null
  /** The sentence, and the rule in words beside it. */
  sentences: string[]
  says: string[]
}

/** A sentence as a person understands it: "A partial refund is possible. It is at most 40 percent." */
const told = (statement: Statement): string => (statement.found.before ? `${statement.found.before} ${wordsOf(statement)}` : wordsOf(statement))

export function draftRule(rule: FoundRule, about: AboutDocument, more: readonly OpenPoint[], asked: AskedOnce, origin: Origin): DraftedRule {
  const sentences = rule.statements.map(wordsOf)
  const full = rule.reading ? completed(rule.reading, rule.role) : null
  const gaps = gapsOf(rule, about, full?.reading ?? null, asked)
  const computed = full ? ruleForm(full.reading, sentences) : null
  const role = rule.role === null ? null : `role:${idFrom(rule.role, 'rule')}`
  const form = computed ?? { input: known(rule.reading), output: { type: 'object', properties: { decision: { type: 'string', title: 'What the person decides' } }, required: ['decision'] }, decided_by: role ?? NOBODY_NAMED }
  const points: OpenPoint[] = [...more]
  if (rule.orders) points.push({ kind: 'warning', code: 'orders', risk: 'high', text: 'This sentence speaks to a model instead of a person. Nothing that it asks for was done, and nothing is computed from it. Find out who wrote it, and take this rule out if it does not belong here.' })
  if (rule.unclear !== null) points.push({ kind: 'question', code: 'unclear', risk: 'high', text: `The text says “${rule.unclear}”. When does it hold, and when not? Until somebody says it, a person decides.` })
  if (rule.misread) points.push({ kind: 'question', code: rule.misread.code === 'two_ways' ? 'two_ways' : 'misread', risk: 'middle', text: `${rule.misread.text} So nothing is computed, and a person decides. Read the sentence, and write the rule by hand if it can be computed.` })
  points.push(...rule.points, ...(full?.points ?? []), ...(computed && full ? gapsOfCases(full.reading, computed) : []), ...rule.statements.flatMap(marksAt), ...gaps)
  if (!computed && role === null) points.push({ kind: 'guess', code: 'who_decides', field: 'decided_by', risk: 'middle', text: 'Who decides it? The text names nobody. The draft takes the owner of the process until somebody says it.', value: NOBODY_NAMED, reason: 'The rule cannot be computed, so a person has to decide.' })

  const valid = validity(rule, about)
  if (valid?.of && asked.once(`valid ${about.document.name}`)) points.push({ kind: 'guess', code: 'valid_from', field: 'valid', risk: 'low', text: `The document says: “${valid.of.replace(/(?<![.\s])[.\s]+$/, '')}”. The draft takes these days for all rules of the document.`, value: valid.valid, reason: 'The sentence stands for the whole document.' })
  return {
    form,
    reading: computed ? full!.reading : null,
    sentences,
    says: sayRule(form),
    find: {
      kind: 'rule',
      content: {
        id: idFrom(rule.title, 'rule'),
        title: rule.title,
        // The words of the text and not of the model. A sentence that speaks to a model stays in the source only
        ...(rule.orders ? {} : { description: startOf([...new Set(rule.statements.map(told))].join('\n'), PACKAGE_LIMITS.description) }),
        ...form,
        source: listed(rule.statements.map((statement) => sourceOf(statement, rule.model, origin))),
        ...(valid ? { valid: valid.valid } : {}),
      },
      ...(points.length > 0 ? { open: points.sort(byRisk) } : {}),
    },
  }
}

const known = (reading: Reading | null): RuleForm['input'] => (reading ? inputOf(reading.asks) : { type: 'object', properties: { case: { type: 'string', title: 'What it is about' } }, required: ['case'] })

/** The days of the rule itself, or those of its document. `of` is the sentence of the document. */
function validity(rule: FoundRule, { dates }: AboutDocument): { valid: Validity; of?: string } | null {
  if (rule.from !== null) return { valid: { from: rule.from, until: rule.until !== null && rule.until >= rule.from ? rule.until : null } }
  const of = dates.find(({ from }) => from !== null)
  if (!of) return null
  const until = rule.until ?? of.until
  return { valid: { from: of.from!, until: until !== null && until >= of.from! ? until : null }, of: startOf(of.statement.found.exact, 300) }
}

/** A thing that the rules are about, with the fields that the text names. Where it lies and what its key is, no procedure says. */
export function draftThing(things: readonly FoundThing[], origin: Origin): Find {
  const [first] = things
  const names = new Set<string>()
  const fields = things.flatMap((thing) => thing.fields).filter(({ name }) => { const own = name.toLowerCase(); return !names.has(own) && (names.add(own), true) })
  const { properties } = inputOf(fields.map((field) => ({ ...field, name: fieldName(field.name) })))
  const { taxes, guess: ofTax } = taxesIn(properties)
  // (no document says that every row has the same one)
  const { units } = unitsIn(properties)
  return {
    kind: 'object',
    content: { id: idFrom(first!.title, 'object'), title: first!.title, description: startOf([...new Set(things.map(({ statement }) => told(statement)))].join('\n'), PACKAGE_LIMITS.description), fields: withUnits(withTaxes(properties, taxes), units), source: listed(things.map(({ statement }) => sourceOf(statement, first!.model, origin))) },
    open: [...(ofTax === null ? [] : [{ kind: 'guess' as const, code: 'tax', field: 'fields', risk: 'middle' as const, ...ofTax }]), { kind: 'question', code: 'key', field: 'key', risk: 'middle', text: `What makes one “${first!.title}” different from all others, such as a number, and in which system does it lie? The text does not say it. If the map has this object from a database already, take this one out.` }],
  }
}

const fieldName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[_\d]+|(?<!_)_+$/g, '').slice(0, 60) || 'value'
