/**
 * RPL-3: the transition steps of a parity plan as an agent reads them (`list_parity` with `steps`): the steps with their
 * dates, and for each kind of record and each feature that some step names, what holds from which step on. So "Who owns
 * the address after step 2?" is answered from one line, which names the step and its date.
 *
 * Steps count from 1, in the order of the table; 0 is the time before the first one. What no step names stays in the old
 * system, and the lines say so: an agent that reads "before step 1: the old system owns it" and nothing more concludes that
 * nobody wrote who owns it today.
 */
import type { Transition, TransitionStep } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { BEFORE_FEATURE, BEFORE_RECORD, currentStep, featureThrough, recordThrough, transitionFindings, type TransitionFeatureRule, type TransitionFinding, type TransitionRecordRule, type TransitionStepLike } from '@nexgile/spec-model/transition'
import { folded } from '../../../text-search/looked-for.ts'

const oneLine = (s: string) => s.replace(/\s+/gu, ' ').trim()
const cut = (s: string | null, max: number = SPECS_MCP_LIMITS.transitionTextChars): string | null => (s === null ? null : [...s].length > max ? `${[...s].slice(0, max - 1).join('')}…` : s)

type From<T> = T & { step: number }
export interface AgentTransition {
  steps: Array<{ step: number; name: string; plannedOn: string | null; doneOn: string | null; today: boolean; entry: string | null; exit: string | null; wayBack: string | null; places: { count: number; names: string[] } | null }>
  records: Array<{ name: string; changedBy: string[]; holds: Array<From<TransitionRecordRule>> }>
  features: Array<{ id: string; name: string; holds: Array<From<TransitionFeatureRule>> }>
  /** `missing`: what nobody wrote about the copies (`copy_unclear` only). */
  problems: Array<{ step: number; kind: TransitionFinding['kind']; record: string | null; feature: string | null; missing?: Array<'delay' | 'conflict'> }>
}

export const asSteps = (steps: readonly TransitionStep[]): TransitionStepLike[] =>
  steps.map((s) => ({ ...s, features: new Map(s.features.map((f) => [f.itemId, { use: f.use, groups: f.groups }])), records: new Map(s.records.map((r) => [r.recordId, { owner: r.owner, share: r.share, delay: r.delay, conflict: r.conflict }])) }))

/** What holds from the start, and from each step that says something else. */
function changes<T extends object>(before: T, through: ReadonlyArray<T & { own: boolean }>): Array<From<T>> {
  const out = [{ ...before, step: 0 }]
  through.forEach(({ own, ...rule }, n) => {
    if (own && JSON.stringify(rule) !== JSON.stringify({ ...out.at(-1)!, step: undefined })) out.push({ ...(rule as unknown as T), step: n + 1 })
  })
  return out
}

/** What the words of a query found, so that an agent does not take a name it did not guess for something nobody wrote. */
export interface TransitionSearch {
  words: string
  /** Names with every word; without any, those with one of them; or no name at all. */
  found: 'every' | 'some' | 'none'
  /** What the plan names without the query. */
  records: string[]
  features: number
}

/**
 * The steps, and one page of the kinds of record and the features (records first): those with the words of `query` in their
 * name, or with one of them when no name has all. A feature that no step names is there for its words only; without a
 * query `unnamed` counts them.
 */
export function agentTransition(table: Transition, { query, offset, limit }: { query?: string; offset: number; limit: number }): { transition: AgentTransition; total: number; next: number | null; search: TransitionSearch | null; unnamed: number } {
  const steps = asSteps(table.steps)
  const number = new Map(steps.map((s, n) => [s.id, n + 1]))
  const featureName = new Map(table.features.map((f) => [f.itemId, f.name]))
  const recordName = new Map(table.records.map((r) => [r.id, r.name]))
  const placeName = new Map(table.places.list.map((p) => [p.id, p.name]))
  const today = currentStep(steps)?.id ?? null
  const words = folded(query ?? '').split(/\s+/u).filter(Boolean)
  const named = new Set(steps.flatMap((s) => [...s.features.keys()]))
  const said = table.features.filter((f) => named.has(f.itemId))
  const having = (fits: (test: (word: string) => boolean) => boolean) => {
    const wanted = ({ name }: { name: string }) => fits((w) => folded(name).includes(w))
    return { records: table.records.filter(wanted), features: (words.length > 0 ? table.features : said).filter(wanted) }
  }
  const every = having((test) => words.every(test))
  const none = every.records.length + every.features.length === 0
  const { records, features } = none ? having((test) => words.some(test)) : every
  const total = records.length + features.length
  return {
    transition: {
      steps: table.steps.map((s, n) => ({ step: n + 1, name: s.name, plannedOn: s.plannedOn, doneOn: s.doneOn, today: s.id === today, entry: cut(s.entry), exit: cut(s.exit), wayBack: cut(s.wayBack), places: s.places.length === 0 ? null : { count: s.places.length, names: s.places.slice(0, SPECS_MCP_LIMITS.transitionPlaces).flatMap((id) => placeName.get(id) ?? []) } })),
      records: records.slice(offset, offset + limit).map((r) => ({
        name: r.name,
        changedBy: r.features.slice(0, SPECS_MCP_LIMITS.transitionChangedBy).map((id) => featureName.get(id)!),
        holds: changes(BEFORE_RECORD, recordThrough(steps, r.id)).map((h) => ({ ...h, conflict: cut(h.conflict) })),
      })),
      features: features.slice(Math.max(0, offset - records.length), Math.max(0, offset + limit - records.length)).map((f) => ({ id: f.itemId, name: f.name, holds: changes(BEFORE_FEATURE, featureThrough(steps, f.itemId)) })),
      problems: transitionFindings(steps, table.records, new Set(featureName.keys()))
        .slice(0, SPECS_MCP_LIMITS.transitionProblems)
        .map((f) => ({ step: number.get(f.step)!, kind: f.kind, record: 'record' in f ? recordName.get(f.record)! : null, feature: 'feature' in f ? featureName.get(f.feature)! : null, ...('missing' in f ? { missing: [...f.missing] } : {}) })),
    },
    total,
    next: offset + limit < total ? offset + limit : null,
    search: words.length === 0 ? null : { words: words.join(' '), found: !none ? 'every' : total > 0 ? 'some' : 'none', records: table.records.map((r) => r.name), features: said.length },
    unnamed: words.length === 0 ? table.features.length - said.length + table.featuresLeftOut : 0,
  }
}

const USE = { old: 'used in the old system', new: 'used in the new system', both: 'used in both systems', off: 'used in neither system' } as const
const MISSING = { delay: 'how late a copy may be', conflict: 'what holds after a conflict' } as const
const PROBLEM: Record<TransitionFinding['kind'], (p: AgentTransition['problems'][number]) => string> = {
  two_owners: (p) => `both systems own ${oneLine(p.record!)}`,
  no_copy_back: (p) => `people change ${oneLine(p.record!)} with ${oneLine(p.feature!)} in a system that does not own it, and nothing copies the change to the owner`,
  copy_unclear: (p) => `${oneLine(p.record!)} is copied, and nobody wrote ${(p.missing ?? ['delay', 'conflict']).map((m) => MISSING[m]).join(' or ')}`,
  no_way_back: () => 'it has no way back',
  out_of_order: () => 'it is planned before a step in front of it',
}

function ruleLine({ owner, share, delay, conflict }: TransitionRecordRule): string {
  if (owner === 'both') return `both systems own it${conflict ? `; after a conflict: ${oneLine(conflict)}` : ''}`
  const [mine, other] = owner === 'old' ? ['the old system', 'the new system'] : ['the new system', 'the old system']
  const shares = {
    none: `${other} has nothing of it`,
    reads: `${other} reads it there`,
    copies: `${other} gets copies`,
    copies_back: `what is changed in ${other} is copied back to ${mine}`,
    both_ways: `changes are copied both ways`,
  }[share]
  const copied = share !== 'none' && share !== 'reads'
  return `${mine} owns it; ${shares}${copied ? ` (${delay ? `delay: ${oneLine(delay)}` : 'nobody wrote how late a copy may be'})` : ''}${share === 'copies_back' || share === 'both_ways' ? `; ${conflict ? `after a conflict: ${oneLine(conflict)}` : 'nobody wrote what holds after a conflict'}` : ''}`
}

/** Nothing has the words of the query in its name: what the plan does name, and how to read it. */
function otherNames({ words, records, features }: TransitionSearch): string {
  const shown = records.slice(0, SPECS_MCP_LIMITS.transitionChangedBy).map(oneLine).join(', ')
  const kinds = records.length === 0 ? 'no kind of record' : `${records.length} ${records.length === 1 ? 'kind' : 'kinds'} of record (${shown}${records.length > SPECS_MCP_LIMITS.transitionChangedBy ? ' and more' : ''})`
  return `No kind of record or feature has “${oneLine(words)}” in its name. The plan does say who owns what: it names ${kinds} and ${features} ${features === 1 ? 'feature' : 'features'}. Call again without query to read them.`
}

/** The same as lines, for a client that reads only text. */
export function transitionLines(t: AgentTransition, search: TransitionSearch | null = null, unnamed = 0): string[] {
  if (t.steps.length === 0) return ['The plan has no transition steps yet: a person writes them on the page below. Until then the old system has everything.']
  const date = (s: AgentTransition['steps'][number]) => (s.doneOn ? `done ${s.doneOn}` : s.plannedOn ? `planned for ${s.plannedOn}` : 'no date yet')
  const at = (step: number, now: boolean) => {
    if (step === 0) return `from the start${now ? ' (holds today)' : ''}`
    const s = t.steps[step - 1]!
    return `from step ${step} "${oneLine(s.name)}" (${date(s)}${now ? ', holds today' : ''})`
  }
  const today = t.steps.find((s) => s.today)
  const holding = <H extends { step: number }>(holds: readonly H[], say: (h: H) => string) => {
    if (holds.length === 1) return `in every step, so today too: ${say(holds[0]!)}`
    const now = holds.findLast((h) => h.step <= (today?.step ?? 0))
    return holds.map((h) => `${at(h.step, h === now)}: ${say(h)}`).join('. ')
  }
  const lines = [
    today ? `Today: step ${today.step} "${oneLine(today.name)}".` : 'Today: before step 1.',
    '',
    '**Steps**',
    ...t.steps.map((s) => `${s.step}. ${oneLine(s.name)}, ${date(s)}${s.entry ? `. Begins when: ${oneLine(s.entry)}` : ''}${s.exit ? `. Is over when: ${oneLine(s.exit)}` : ''}${s.wayBack ? `. Way back: ${oneLine(s.wayBack)}` : ''}${s.places ? `. For ${s.places.names.length > 0 ? `${s.places.names.map(oneLine).join(', ')}${s.places.count > s.places.names.length ? ` and ${s.places.count - s.places.names.length} more` : ''}` : `${s.places.count} places`} only` : ''}`),
  ]
  if (search?.found === 'some') lines.push('', `No name has all of the words “${oneLine(search.words)}”: these have one of them.`)
  if (t.records.length > 0) lines.push('', '**Kinds of record**', ...t.records.map((r) => `- ${oneLine(r.name)}${r.changedBy.length > 0 ? ` (changed by ${r.changedBy.map(oneLine).join(', ')})` : ''}: ${holding(r.holds, ruleLine)}.`))
  if (t.features.length > 0) lines.push('', '**Features**', ...t.features.map((f) => `- ${oneLine(f.name)}: ${holding(f.holds, (h) => `${USE[h.use]}${h.groups ? ` (${oneLine(h.groups)})` : ''}`)}.`))
  if (unnamed > 0) lines.push('', `${unnamed} ${unnamed === 1 ? 'feature' : 'features'} of the plan ${unnamed === 1 ? 'is' : 'are'} named by no step: used in the old system in every step.`)
  if (t.records.length + t.features.length === 0) lines.push('', search?.found === 'none' && search.records.length + search.features > 0 ? otherNames(search) : 'No step says anything about a kind of record or a feature yet.')
  if (t.problems.length > 0) lines.push('', '**What does not fit together**', ...t.problems.map((p) => `- Step ${p.step}: ${PROBLEM[p.kind](p)}.`))
  return lines
}
