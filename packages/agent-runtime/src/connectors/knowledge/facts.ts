/**
 * What the approved facts of a knowledge base answer, for a read with `ask_facts` (KBS-9, docs/agents/knowledge-facts.md, "For agents and workflows").
 * Each fact comes once, with its words, its document and its place, in the order in which the question goes over them.
 *
 * An agent takes the notes for our own words, so no name of a thing, no title of a kind and no word of a document stands in them.
 */
import { AskFactsReadCallSchema, type DataSchema } from '@nexgile/agent-spec/schema'
import type { Json, ToolCall } from '../../contracts/index.ts'
import type { NotDrafted } from '../../knowledge-bases/drafts.ts'
import type { CannotSay, FactAnswer, FactOnTheWay } from '../../knowledge-facts/ask.ts'
import { PATH_LIMITS } from '../../knowledge-facts/path.ts'
import type { AboutRow } from '../from-index.ts'
import { questionOf } from '../search.ts'

export function factsAsked(call: Pick<ToolCall, 'operation' | 'input' | 'person'>): { question: string; limit: number } {
  const parsed = AskFactsReadCallSchema.safeParse(call.operation)
  if (!parsed.success) throw new TypeError(`The operation asks no facts: ${parsed.error.issues[0]!.path.join('.')} ${parsed.error.issues[0]!.message}`)
  return { question: questionOf(parsed.data.ask_facts, call).trim(), limit: parsed.data.limit }
}

const TRY_DOCUMENTS = 'When there is a search in the documents, use it: a document can say something that nobody has written down as a fact. When nothing is found, say that you do not know.'
const NOT_ASKED: Record<NotDrafted, string> = {
  no_model: 'no model is set up for that', no_price: 'the settings name no price for the model that does it', no_money: 'the money of this knowledge base for questions is used up for today', away: 'the model that does it did not answer', late: 'the model that does it did not answer in time',
  kept: 'the rules of this area keep the question from the model that does it', for_decision: 'this is for a decision',
}
const CANNOT: Record<Exclude<CannotSay, 'not_asked'>, string> = {
  no_facts: `Nobody has approved kinds of things and links here yet, so there are no facts. ${TRY_DOCUMENTS}`,
  no_name: `No name in the question is one that the approved facts know. Ask once more with the name as a document writes it. ${TRY_DOCUMENTS}`,
  cannot: `The approved kinds of links do not say what is asked. ${TRY_DOCUMENTS}`,
  bad_path: `The question could not be turned into a path over the approved links. Ask it in a simpler way: one thing by its name, and what is wanted of it. ${TRY_DOCUMENTS}`,
  nothing: 'The question was looked up, and no approved fact leads to an answer. Say so. It does not mean that there is none: a document can say something that nobody has approved as a fact.',
  too_many: `The question goes over more than ${PATH_LIMITS.onTheWay} things. Ask about something smaller.`,
  too_long: 'The question took too long. Ask about something smaller.',
  graph_away: `The answer stands in a graph of the company that cannot be asked at the moment. Say that you could not look it up, and do not guess. ${TRY_DOCUMENTS}`,
}

/** What whoever reads the answer has to know. */
export function notesOnFacts({ cannot, why, path, answers, count, more, facts, gone, isUndecided, isComparing, notAsked, missing }: FactAnswer): string[] {
  return [
    // names that the owner of the base has chosen, in small letters and without a space
    ...(path ? [`Looked up from one "${path.start.kind}" over ${path.steps.length === 1 ? 'the link' : 'the links'} ${path.steps.map(({ link, isBack }) => `"${link.id}"${isBack ? ' (backwards)' : ''}`).join(', ')}.`] : []),
    ...(cannot === 'not_asked' ? [`The facts could not be asked, because ${NOT_ASKED[why!]}. Do not guess: say that you could not look it up.`] : cannot ? [CANNOT[cannot]] : [
      `${count === null || more ? `These are ${answers.length} answers${count === null ? '' : ` of ${count}`}, and there are more` : answers.length === 1 ? 'There is one answer' : `There are ${answers.length} answers, and these are all of them`}: they stand in "answer", and the other facts lead there.`,
    ]),
    ...(facts.some((fact) => fact.contradicts) ? ['Some of these facts cannot be true at the same time: those with "contradicts". Name each of them with its document, and do not choose one yourself.'] : []),
    ...(isUndecided ? ['The thing that is asked about can be the same as another one with a similar name, and nobody has decided it yet. Say that something can be missing.'] : []),
    ...(gone > 0 ? [`${gone === 1 ? 'A document' : 'Some documents'} said more about this once and ${gone === 1 ? 'does' : 'do'} not say it any more. That is left out.`] : []),
    ...(isComparing ? ['Some documents have changed just now, and nobody has compared their facts yet. Say that something can be missing.'] : []),
    ...(facts.some((fact) => fact.graph) ? ['Some of these facts stand in a graph of the company, and in no document: their "title" says in which. Name it as the source of these.'] : []),
    ...(missing !== null && cannot !== 'graph_away' ? [missing === 'away' ? 'A graph of the company could not be asked now. Say that something can be missing.' : 'The rules of this area keep a name from the graph of the company. Say that something can be missing.'] : []),
    ...notAsked.map((title) => `Nobody could say now who may read some documents of "${title}", so their facts are left out. Say that something can be missing.`),
  ]
}

/** The rows of the answer. `about`: what an answer names of a document, `placeOf`: where a person reads this part of it. */
export function rowsOfFacts({ path, answers, facts }: FactAnswer, about: (fact: FactOnTheWay) => AboutRow, schema: DataSchema | null): Json[] {
  const steps = path?.steps ?? []
  // every fact belongs to a link of the path, also one that says otherwise
  const kinds = new Map(steps.flatMap(({ from, to }) => [[from.id, from.title], [to.id, to.title]]))
  const links = new Map(steps.map(({ link }) => [link.id, link.title]))
  const answerOf = new Map(answers.map(({ thing, way }) => [way.at(-1)!, thing.name]))
  const isText = schema?.type === 'array' && schema.items.type === 'string'
  return facts.map((fact) => {
    const { address, addressAt, version, changedAt } = fact.graph ? { address: '', version: '', changedAt: null } as AboutRow : about(fact)
    const row = {
      from: fact.from.main, from_kind: kinds.get(fact.from.kind)!, relation: links.get(fact.link)!, to: fact.to.main, to_kind: kinds.get(fact.to.kind)!, words: fact.graph ? shownIn(fact.graph, fact) : fact.words,
      title: fact.graph?.title ?? fact.document!.title, address: addressAt?.(fact.place) ?? address, version, changed_at: changedAt, place: fact.place, contradicts: fact.contradicts, step: fact.step,
      answer: answerOf.get(fact.id) ?? null,
    }
    return isText ? textOf(row) : row
  })
}

/** What the graph says beside the names: "M-17: site Hall 3, built 2019. since 2021". */
const shownIn = ({ from, to, link }: NonNullable<FactOnTheWay['graph']>, fact: FactOnTheWay): string => {
  const said = (values: Record<string, string>): string => Object.entries(values).map(([name, value]) => `${name}: ${value}`).join(', ')
  return [[fact.from.main, said(from)], [fact.to.main, said(to)], ['', said(link)]].flatMap(([name, text]) => (text === '' ? [] : [name === '' ? text! : `${name} (${text})`])).join('; ')
}
const textOf = (row: { from: string; from_kind: string; relation: string; to: string; to_kind: string; words: string; title: string; address: string; version: string; place: string; contradicts: boolean; answer: string | null }): string =>
  [
    `${row.from} (${row.from_kind}) | ${row.relation} | ${row.to} (${row.to_kind})`,
    ...(row.answer === null ? [] : [`An answer to the question: ${row.answer}`]),
    ...(row.contradicts ? ['Another fact of this answer says otherwise.'] : []),
    ...(row.version === '' ? [...(row.words === '' ? [] : [row.words]), row.title] : [`"${row.words}"`, `${row.title}${row.place === '' ? '' : `, ${row.place}`}, ${row.address}, version ${row.version}`]),
  ].join('\n')
