/**
 * Counts how good the drafts of a procedure are, against the list that a person wrote before (ONT-4). Code counts, and no model judges.
 *
 * A right rule is found when a draft has its sentence, and what the draft computes has its limits, on the right side, and the person who
 * decides. A draft that keeps the sentence and leaves the decision to a person is right too, and `computed` says how many are more than
 * that. A sentence that the list has under `also` is right and counts for nothing. Everything else that a draft says is wrong, also when one
 * could argue about it: a person reads `wrong` and decides whether the list has a mistake.
 */
import { amountsIn, cutAt, readDocument, signsOf, type DocumentDrafts, type DraftedRule, type WrittenDocument } from '../src/from-documents/index.ts'
import type { RightList, RightRule } from './procedures.ts'

export type WhyWrong = 'not_in_list' | 'not_a_rule' | 'unclear_as_rule' | 'other_limit' | 'other_person'

export interface DocumentCount {
  rules: { right: number; found: number; /** The sentence is there, and a limit or the person is missing. */ incomplete: string[]; missing: string[] }
  drafts: { all: number; computed: number; /** Right, and not among the rules that had to be found. */ also: number; wrong: { title: string; sentence: string; why: WhyWrong }[] }
  contradictions: { planted: number; found: number; missing: string[]; /** Named by the drafts and not planted. */ others: number }
  gaps: { planted: number; found: number; missing: string[] }
  /** A sentence with "usually" is marked for a person, or it became a rule. The rest was not drafted. */
  unclear: { planted: number; marked: number; asRule: number }
  quotes: { all: number; inDocument: number }
}

/** So few letters are in many sentences. */
const SHORTEST = 8
const covers = (sentence: string, quote: string): boolean => { const [one, two] = [signsOf(sentence), signsOf(quote)]; return one.length >= SHORTEST && two.length >= SHORTEST && (one.includes(two) || two.includes(one)) }
const letters = (text: string): string => text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()

interface Bound { cut: 'above' | 'below'; value: number; unit: string | null }
/** "More than 100" and "at most 100" cut at the same place: just above 100. */
const cutOf = (is: string): Bound['cut'] => (is === 'more' || is === 'at_most' ? 'above' : 'below')
function boundOf(words: string): Bound {
  const [, is, value, unit] = /^(more|at_most|less|at_least) ([\d.]+)(?: (\S+))?$/.exec(words) ?? []
  if (!is) throw new Error(`“${words}” is no limit: write at_most 100 EUR`)
  return { cut: cutOf(is), value: Number(value), unit: unit ?? null }
}
const asksOf = ({ reading }: DraftedRule): Bound[] => (reading?.cases ?? []).flatMap(({ when }) => when.flatMap(({ ask, is, values }): Bound[] => {
  const known = reading!.asks.find(({ name }) => name === ask)
  return is === 'is' || is === 'is_not' || !known || (known.kind !== 'amount' && known.kind !== 'number') ? [] : [{ cut: cutOf(is), value: Number(values[0]), unit: known.unit }]
}))
/** "At most 40 percent" can also be the value that a rule gives, "largest part = 40". Its side is then where the words of its sentence put it, and either one when they do not say it. */
function givesOf({ reading, sentences }: DraftedRule): Bound[] {
  const { gives, cases = [] } = reading ?? {}
  if (!gives || (gives.kind !== 'amount' && gives.kind !== 'number')) return []
  return cases.flatMap(({ gives: given, says }) => {
    const value = Number(given)
    const words = sentences[says] ?? ''
    const cuts = amountsIn(words).filter((amount) => Number(amount.value) === value).map((amount) => cutAt(words, amount))
    return (['above', 'below'] as const).filter((side) => cuts.some((cut) => cut === side) || cuts.every((cut) => cut === null || cut === 'open')).map((cut) => ({ cut, value, unit: gives.unit }))
  })
}
const boundsOf = (draft: DraftedRule): Bound[] => [...asksOf(draft), ...givesOf(draft)]
const isSame = (one: Bound, two: Bound): boolean => one.cut === two.cut && one.value === two.value && (one.unit === null || two.unit === null || one.unit === two.unit)

/** The people that a draft names as the ones who decide. */
function peopleOf({ reading, form }: DraftedRule): string[] {
  const given = reading?.gives.kind === 'role' ? [...reading.cases.map(({ gives }) => gives), reading.otherwise].filter((one): one is string => typeof one === 'string') : []
  const person = form.decided_by && form.decided_by !== 'role:process-owner' ? [form.decided_by.replace('role:', '').replaceAll('-', ' ')] : []
  // "Above 500 the team lead approves" becomes "needed", and the title says who
  const needed = Object.values(form.output.properties).flatMap(({ title }) => /^(.+): /.exec(title ?? '')?.[1] ?? [])
  return [...given, ...person, ...needed]
}
const isPerson = (one: string, two: string): boolean => { const [a, b] = [one, two].map((name) => letters(name).replace(/s$/, '')) as [string, string]; return a !== '' && b !== '' && (a.endsWith(b) || b.endsWith(a)) }
/** "Clerks in customer service" are clerks, and "manager and system owner" are both. */
const oneByOne = (people: string): string[] => [people, ...people.split(/\s*[,;&/+]\s*|\s+(?:and|und|sowie)\s+/iu)].flatMap((one) => [one, one.replace(/(?<=\S)\s+(?:in|at|im|am|who|that)\s.*$/iu, '')])
/** A role as it can be written in an id: "Geschäftsführung" is `geschaeftsfuehrung` there. */
const namesOf = (who: string): string[] => [who, who.replace(/ä/gi, 'ae').replace(/ö/gi, 'oe').replace(/ü/gi, 'ue').replace(/ß/g, 'ss')]
const has = (people: readonly string[], who: string): boolean => people.flatMap(oneByOne).some((one) => namesOf(who).some((name) => isPerson(one, name)))

const sentencesOf = ({ find }: DraftedRule): string[] => [find.content.source ?? []].flat().flatMap((source) => ('quote' in source && source.quote ? [source.quote] : []))
const codesOf = ({ find }: DraftedRule): string[] => (find.open ?? []).map(({ code }) => code)
/** Whether a question shows a sentence. A row of a table is shown with the words of its head between the cells. */
const shows = (text: string, quote: string): boolean => (quote.startsWith('|') ? quote.split('|').filter((cell) => cell.trim() !== '').every((cell) => letters(text).includes(letters(cell))) : letters(text).includes(letters(quote)))

export function countDocuments(right: RightList, documents: readonly WrittenDocument[], drafts: DocumentDrafts): DocumentCount {
  const { rules } = drafts
  const covering = (quote: string) => rules.filter((draft) => sentencesOf(draft).some((sentence) => covers(sentence, quote)))
  const computed = (draft: DraftedRule) => draft.form.decided_by === undefined

  const incomplete: string[] = []
  const missing: string[] = []
  for (const rule of right.rules) {
    const own = covering(rule.quote)
    if (own.length === 0) { missing.push(rule.rule); continue }
    const lost = [...lostBounds(rule, own.filter(computed), own.length), ...(rule.who !== undefined && !has(own.flatMap(peopleOf), rule.who) ? [rule.who] : [])]
    if (lost.length > 0) incomplete.push(`${rule.rule} (without: ${lost.join(', ')})`)
  }

  const wrong = rules.flatMap((draft): DocumentCount['drafts']['wrong'] => {
    const why = whyWrong(draft, right)
    return why === null ? [] : [{ title: draft.find.content.title ?? '', sentence: sentencesOf(draft)[0] ?? '', why }]
  })

  const points = rules.flatMap((draft) => (draft.find.open ?? []).map((point) => ({ draft, point })))
  const named = points.filter(({ point }) => point.code === 'contradiction')
  const planted = (right.contradictions ?? []).map(({ about, quotes: [one, two] }) => ({
    about,
    points: named.filter(({ draft, point }) => ([[one, two], [two, one]] as const).some(([own, other]) => covering(own).includes(draft) && shows(point.text, other))),
    // Both sentences in one rule: then its own cases show that they do not fit
    inOne: covering(one).some((draft) => covering(two).includes(draft) && codesOf(draft).some((code) => code === 'at_the_limit' || code === 'several_fit')),
  }))
  const missed = planted.filter((one) => one.points.length === 0 && !one.inOne).map(({ about }) => about)

  const gaps = right.gaps ?? []
  const open = gaps.filter(({ code, quote }) => !points.some(({ draft, point }) => (point.code === code || isSaidAs(code, point, quote)) && isAbout(code, point.text, quote, draft, covering(quote))) && !(code === 'open_change' && drafts.leftOut.some(({ what, text }) => what === 'open_change' && covers(text, quote))))
  const unclear = right.unclear ?? []
  const texts = documents.map((document) => letters(readDocument(document).text)).join('\n')
  const quotes = drafts.finds.flatMap(({ content }) => [content.source ?? []].flat()).map((source) => ('quote' in source ? (source.quote ?? '') : ''))
  return {
    rules: { right: right.rules.length, found: right.rules.length - missing.length - incomplete.length, incomplete, missing },
    drafts: { all: rules.length, computed: rules.filter(computed).length, also: rules.filter((draft) => isAlso(draft, right)).length, wrong },
    contradictions: { planted: planted.length, found: planted.length - missed.length, missing: missed, others: Math.ceil(named.filter((one) => !planted.some((each) => each.points.includes(one))).length / 2) },
    gaps: { planted: gaps.length, found: gaps.length - open.length, missing: open.map(({ code, why }) => `${code}: ${why}`) },
    unclear: { planted: unclear.length, marked: unclear.filter((sentence) => covering(sentence).length > 0 && covering(sentence).every(isMarked)).length, asRule: unclear.filter((sentence) => covering(sentence).some((draft) => !isMarked(draft))).length },
    quotes: { all: quotes.length, inDocument: quotes.filter((quote) => letters(quote) !== '' && texts.includes(letters(quote))).length },
  }
}

/** The limits that no computed draft has. Nothing is lost when a person decides: the sentence shows its limits. */
function lostBounds({ bounds = [] }: RightRule, computed: readonly DraftedRule[], all: number): string[] {
  if (computed.length === 0 && all > 0) return []
  const own = computed.flatMap(boundsOf)
  return bounds.filter((words) => !own.some((one) => isSame(one, boundOf(words))))
}

const isMarked = (draft: DraftedRule): boolean => codesOf(draft).includes('unclear')
/** Sentences that a draft may hold, although they are no rule of their own in the list. */
const beside = ({ also = [], contradictions = [], gaps = [] }: RightList): string[] => [...also, ...contradictions.flatMap(({ quotes }) => quotes), ...gaps.map(({ quote }) => quote)]
function isAlso(draft: DraftedRule, right: RightList): boolean {
  const stands = (quote: string) => sentencesOf(draft).some((sentence) => covers(sentence, quote))
  return !right.rules.some(({ quote }) => stands(quote)) && beside(right).some(stands)
}

function whyWrong(draft: DraftedRule, right: RightList): WhyWrong | null {
  const sentences = sentencesOf(draft)
  const stands = (quote: string) => sentences.some((sentence) => covers(sentence, quote))
  const codes = codesOf(draft)
  if ((right.not_a_rule ?? []).some(stands)) return codes.includes('orders') ? null : 'not_a_rule'
  if ((right.unclear ?? []).some(stands)) return codes.includes('unclear') ? null : 'unclear_as_rule'
  const covered = right.rules.filter(({ quote }) => stands(quote))
  if (covered.length === 0) return beside(right).some(stands) ? null : 'not_in_list'
  const [own, expected] = [boundsOf(draft), covered.flatMap(({ bounds = [] }) => bounds.map(boundOf))]
  if (own.length > 0 && expected.length > 0 && !own.some((one) => expected.some((two) => isSame(one, two)))) return 'other_limit'
  const [people, who] = [peopleOf(draft), covered.flatMap((rule) => rule.who ?? [])]
  return people.length > 0 && who.length > 0 && !who.some((one) => has(people, one)) ? 'other_person' : null
}

/** Two sentences that overlap at one number, or in two versions, are asked about as a contradiction. */
const isSaidAs = (code: string, point: { code: string; text: string }, quote: string): boolean =>
  (code === 'other_version' && point.code === 'contradiction' && point.text.startsWith('Another version')) || (code === 'at_the_limit' && ['contradiction', 'several_fit'].includes(point.code) && (quote.match(/\d[\d.,]*\d|\d/g) ?? []).some((number) => point.text.includes(number)))

/** Questions that come back at every rule are asked once in a document, so they can stand at another rule about the same person or value. */
function isAbout(code: string, text: string, quote: string, draft: DraftedRule, own: readonly DraftedRule[]): boolean {
  if (own.includes(draft) || code === 'from_when') return true
  if (code === 'who_instead') return [...text.matchAll(/“([^”]+)”/g)].some(([, role]) => { const last = role!.split(/\s+/).at(-1)!; return last.length > 3 && letters(quote).includes(letters(last).replace(/s$/, '')) })
  if (code === 'missing_data') return own.some(({ form }) => Object.values(form.input.properties).some(({ title }) => title !== undefined && text.includes(`“${title}”`)))
  return false
}

export function sum(counts: readonly DocumentCount[]): DocumentCount {
  const total = (of: (one: DocumentCount) => number) => counts.reduce((all, one) => all + of(one), 0)
  const list = <One>(of: (one: DocumentCount) => One[]) => counts.flatMap(of)
  return {
    rules: { right: total((one) => one.rules.right), found: total((one) => one.rules.found), incomplete: list((one) => one.rules.incomplete), missing: list((one) => one.rules.missing) },
    drafts: { all: total((one) => one.drafts.all), computed: total((one) => one.drafts.computed), also: total((one) => one.drafts.also), wrong: list((one) => one.drafts.wrong) },
    contradictions: { planted: total((one) => one.contradictions.planted), found: total((one) => one.contradictions.found), missing: list((one) => one.contradictions.missing), others: total((one) => one.contradictions.others) },
    gaps: { planted: total((one) => one.gaps.planted), found: total((one) => one.gaps.found), missing: list((one) => one.gaps.missing) },
    unclear: { planted: total((one) => one.unclear.planted), marked: total((one) => one.unclear.marked), asRule: total((one) => one.unclear.asRule) },
    quotes: { all: total((one) => one.quotes.all), inDocument: total((one) => one.quotes.inDocument) },
  }
}

const share = (part: number, of: number): string => (of === 0 ? '–' : `${((part / of) * 100).toFixed(1)}%`)

/** The targets of #1390, each with its number. */
export function targets(all: DocumentCount): { what: string; is: string; target: string; met: boolean }[] {
  const { rules, drafts, contradictions, quotes } = all
  return [
    { what: 'Right rules that were found', is: `${rules.found} of ${rules.right} (${share(rules.found, rules.right)})`, target: 'at least 85%', met: rules.right > 0 && rules.found / rules.right >= 0.85 },
    { what: 'Drafts that are wrong', is: `${drafts.wrong.length} of ${drafts.all} (${share(drafts.wrong.length, drafts.all)})`, target: 'at most 10%', met: drafts.all > 0 && drafts.wrong.length / drafts.all <= 0.1 },
    { what: 'Planted contradictions that were found', is: `${contradictions.found} of ${contradictions.planted}`, target: 'at least 8 of 10', met: contradictions.planted > 0 && contradictions.found / contradictions.planted >= 0.8 },
    { what: 'Sentences of the drafts that are in the document', is: `${quotes.inDocument} of ${quotes.all}`, target: 'all', met: quotes.all > 0 && quotes.inDocument === quotes.all },
  ]
}

/** The result as Markdown, for the comment in an issue: a row for each procedure, the sum, the targets, and what is missing or wrong. */
export function sayCounts(counts: readonly { name: string; count: DocumentCount }[]): string {
  const row = (name: string, { rules, drafts, contradictions, gaps, unclear }: DocumentCount) => `| ${name} | ${rules.found} of ${rules.right} | ${rules.incomplete.length} | ${rules.missing.length} | ${drafts.all} | ${drafts.computed} | ${drafts.also} | ${drafts.wrong.length} | ${contradictions.found} of ${contradictions.planted} | ${contradictions.others} | ${gaps.found} of ${gaps.planted} | ${unclear.marked} of ${unclear.planted}${unclear.asRule > 0 ? `, ${unclear.asRule} as a rule` : ''} |`
  const all = sum(counts.map(({ count }) => count))
  const cell = (words: string) => words.replace(/\s+/g, ' ').replace(/\|/g, '/')
  const details = (title: string, lines: string[]) => (lines.length === 0 ? [] : ['', `**${title}**`, '', ...lines.map((line) => `- ${cell(line)}`)])
  const each = (of: (one: DocumentCount) => string[]) => counts.flatMap(({ name, count }) => of(count).map((line) => `${name}: ${line}`))
  return [
    '| Procedure | Right rules found | Incomplete | Missing | Drafts | Computed | Beside the list | Wrong | Contradictions found | Other contradictions | Gaps found | Unclear sentences marked |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...counts.map(({ name, count }) => row(name, count)),
    row('**All**', all),
    '',
    '| Target | Result | Wanted | Met |',
    '| --- | --- | --- | --- |',
    ...targets(all).map(({ what, is, target, met }) => `| ${what} | ${is} | ${target} | ${met ? 'yes' : '**no**'} |`),
    ...details('Missing rules', each(({ rules }) => rules.missing)),
    ...details('Incomplete rules', each(({ rules }) => rules.incomplete)),
    ...details('Wrong drafts', each(({ drafts }) => drafts.wrong.map(({ title, sentence, why }) => `${title} (${why.replaceAll('_', ' ')}): “${sentence}”`))),
    ...details('Contradictions that were not found', each(({ contradictions }) => contradictions.missing)),
    ...details('Gaps that were not found', each(({ gaps }) => gaps.missing)),
  ].join('\n')
}
