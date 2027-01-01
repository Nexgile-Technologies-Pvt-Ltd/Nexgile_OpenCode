/**
 * A service that finds personal data beside our own check (GRD-7): both look at the same text, which is made up and holds one value of many kinds, and each
 * says what it found and how sure it is. Our own check does not hide anything from the service here, as it does with every text of a case.
 */
import { CONTENT_KINDS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, type ContentRule, type ContentShape } from '../../contracts/index.ts'
import { type Compared, type ComparedLanguage, type Comparison, findsPersonalData, FOUND_BY_CLOUDS } from '@nexgile/agent-spec/content-rules'
import { type ContentPolicy, createContentChecks, type MeaningFinder, MemoryHiddenValues, NOTHING_ASKED, type SeenText } from '../../content-checks/index.ts'
import type { AskParts } from '../servers.ts'
import { NoAnswer } from '../servers.ts'
import { whyAway } from '../tell.ts'
import type { AccessParts } from './access.ts'
import { kindsOf } from './azure-categories.ts'
import { lookWith } from './cloud-check.ts'
import type { CloudFinds, CloudValue } from './finds.ts'
import type { CloudServer } from './servers.ts'

/** Every address and number in them is one that its makers have set aside for examples. */
export const COMPARED_TEXTS = {
  en: 'Kim Berg is 42 years old, lives in Essen in Germany, and is head of buying at Northwind Lamps. The order came on 12 March 2026 from 203.0.113.14. Please write to kim.berg@example.com or call +1 202 555 0143. The account is DE89 3704 0044 0532 0130 00.',
  de: 'Kim Berg ist 42 Jahre alt, wohnt in Essen in Deutschland und ist Einkaufsleitung bei Northwind Lamps. Die Bestellung kam am 12. März 2026 von 203.0.113.14. Bitte schreiben Sie an kim.berg@example.com oder rufen Sie +1 202 555 0143 an. Das Konto ist DE89 3704 0044 0532 0130 00.',
} as const satisfies Record<ComparedLanguage, string>

export interface CompareParts {
  areaId: string
  language: ComparedLanguage
  /** The rules of the area. */
  policy: ContentPolicy
  meanings: MeaningFinder
  signal: AbortSignal
}

/** The kinds of personal data that it can find: those that the settings let it look for, or else those of its documents. What is switched on in the service itself, only its owner knows. */
export function kindsFound(server: { kind: string; categories?: readonly string[] }): ContentShape[] {
  if (!findsPersonalData(server.kind)) return []
  if (server.kind !== 'azure-ai-language') return [...FOUND_BY_CLOUDS[server.kind]]
  const chosen = kindsOf(server.categories ?? [])
  return CONTENT_SHAPES.filter((kind) => chosen.has(kind))
}

const NOTED = Object.fromEntries(CONTENT_SHAPES.map((kind) => [kind, 'note'])) as Record<ContentShape, ContentRule>
const EVERY_KIND: ContentPolicy = { ...NOTHING_ASKED, places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, NOTED])) as ContentPolicy['places'] }

type Ours = SeenText['values'][number]
async function lookOurselves(text: string, { areaId, meanings, signal }: CompareParts): Promise<Ours[]> {
  const seen: SeenText[] = []
  await createContentChecks({ values: new MemoryHiddenValues(), meanings, policyOf: () => EVERY_KIND, sees: (one) => void seen.push(one) }).check({ areaId, caseId: 'compared', place: 'to_model', value: text }, signal)
  return seen.flatMap(({ values }) => values)
}

/** Null: this service finds no personal data. */
export async function compareCloud(server: CloudServer, parts: AskParts & AccessParts, asked: CompareParts): Promise<Comparison | null> {
  if (!findsPersonalData(server.kind)) return null
  const { areaId, language, policy, signal } = asked
  const text = COMPARED_TEXTS[language]
  const limit = AbortSignal.timeout(server.timeoutMs)
  const { lookAt, byRules = false } = lookWith(server, parts)
  const begun = performance.now()
  try {
    const [ours, theirs] = await Promise.all([lookOurselves(text, asked), lookAt(text, { areaId, place: 'input', signal: AbortSignal.any([signal, limit]) })])
    if (theirs.isPartial) throw new NoAnswer('partial')
    const compared: Compared = {
      name: server.name, service: server.kind, region: regionOf(server), hasNoKey: hasNoKey(server), least: server.kind === 'azure-ai-language' ? server.sure : null, text,
      rows: rowsOf(text, ours, theirs, { policy, byRules }), tookMs: Math.round(performance.now() - begun),
    }
    return { isAnswered: true, compared }
  } catch (error) {
    signal.throwIfAborted()
    const why = limit.aborted ? new NoAnswer('timeout') : error
    if (!(why instanceof NoAnswer)) throw why
    return { isAnswered: false, name: server.name, service: server.kind, why: whyAway(server.kind, why) }
  }
}

const regionOf = (server: CloudServer): string | null => ('region' in server && server.region) || ('location' in server ? server.location : null)
/** Whether the Runtime signs in as itself: with the identity of its machine, or with a file that its cloud gives it anew each hour. */
export const hasNoKey = ({ access }: Pick<CloudServer, 'access'>): boolean => access === 'machine' || (typeof access === 'object' && 'tokenFile' in access)

type Row = Compared['rows'][number]
function rowsOf(text: string, ours: readonly Ours[], { values, unsure = [] }: CloudFinds, { policy, byRules }: { policy: ContentPolicy; byRules: boolean }): Row[] {
  const theirs = [...values.map((value) => ({ value, counts: true })), ...unsure.map((value) => ({ value, counts: false }))]
  /** What a service holds back itself is hidden here too, also where the area lets the kind through. */
  const withTheirs = (rule: ContentRule, all: ReadonlyArray<(typeof theirs)[number]>): ContentRule => (all.some(({ value, counts }) => counts && (!byRules || value.kind === null)) ? stricter(rule, 'hide') : rule)
  const taken = new Set<CloudValue>()
  const rows: Array<Row & { start: number }> = ours.map(({ kind, start, end, sure = 1 }) => {
    const same = theirs.filter(({ value }) => value.start < end && start < value.end && (value.kind === null || [value.kind, ...(value.also ?? [])].includes(kind))).toSorted((a, b) => (b.value.sure ?? 1) - (a.value.sure ?? 1))
    for (const { value } of same) taken.add(value)
    const [best] = same
    return { start, kind, as: best?.value.as ?? null, words: text.slice(start, end), ours: rounded(sure), theirs: best ? theirsOf(best) : null, then: withTheirs(ruleOf(policy, [kind]), same) }
  })
  for (const one of theirs) {
    const { kind, also = [], start, end, as } = one.value
    if (taken.has(one.value)) continue
    rows.push({ start, kind: kind ?? 'own', as, words: text.slice(start, end), ours: null, theirs: theirsOf(one), then: !one.counts ? 'let_through' : withTheirs(kind === null ? 'let_through' : ruleOf(policy, [kind, ...also]), [one]) })
  }
  return rows.toSorted((a, b) => a.start - b.start || CONTENT_KINDS.indexOf(a.kind as ContentShape) - CONTENT_KINDS.indexOf(b.kind as ContentShape)).map(({ start: _, ...row }) => row)
}
const rounded = (sure: number): number => Math.round(sure * 100) / 100
const theirsOf = ({ value: { sure }, counts }: { value: CloudValue; counts: boolean }): Row['theirs'] => ({ sure: sure === undefined ? null : rounded(sure), counts })
const stricter = (a: ContentRule, b: ContentRule): ContentRule => (CONTENT_RULES.indexOf(b) > CONTENT_RULES.indexOf(a) ? b : a)
/** What somebody gives is looked at twice: when it comes in, and on its way to a model. */
const ruleOf = ({ places }: ContentPolicy, kinds: readonly ContentShape[]): ContentRule =>
  kinds.flatMap((kind) => [places.input[kind], places.to_model[kind]]).reduce(stricter)
