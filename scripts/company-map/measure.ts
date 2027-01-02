/**
 * `bun run map:measure` (PRV-2, #2477): asks the 120 questions of Lumina Lamps as its people do, through the product, and counts what was right, what was refused and what was wrong
 * (docs/agents/company-map-measured.md).
 *
 *   bun run map:measure                                          the programs, with a scripted model that makes no mistake. Costs nothing, for every push
 *   bun run map:measure --model deepseek-flash --key DEEPSEEK_API_KEY   the agent, with a real model. `--key` is the name of the variable, never the key
 *
 *   --way draft           the agent drafts the map first, and everything is approved as it is
 *   --way tables|notes|map what the agent knows beside the tables, and with `map` the right map of the company. Without it: all with a real model, `tables` with the scripted one
 *   --runs 3               how often. Every run is written down, never the best one alone
 *   --people all|one       also the two people who may not see everything (all, and with a real model one)
 *   --only a,b             these questions
 *   --language de          the same questions as somebody asks them in German, or in fr, hi, ja or ar. Only those that stand in this language are asked
 *   --show                 below each answer that is not right: what was asked, what came and what is known. Of each one: what it says of rows without a partner, and in another
 *                          language the words that the agent wrote itself
 *   --write                adds the runs to docs/agents/company-map-measured.json and writes its table anew
 *   --most 5               stops before it has cost more than so many US dollars
 *
 * It needs `TEST_DATABASE_URL`, a PostgreSQL of this machine. Everything is made up, and nothing of a customer can come into it.
 */
import { parseArgs } from 'node:util'
import { alsoRight, type Answer, answersOf, ASKERS, askSql, needsNumbers, OTHER_LANGUAGES, readQuestions, readUnanswerable, type Match, type OtherLanguage, type Question, standsIn, wordsIn } from '../../infra/dev/company/questions.ts'
import { SOURCES, withClient } from '../../infra/dev/company/install.ts'
import type { Row } from '../../infra/dev/company/answers.ts'
import { englishByGerman } from '../../infra/dev/company/erp.ts'
import { FIXED_NUMBER } from '../../infra/dev/company/numbers.ts'
import { missingText, notCountedText } from '../../packages/shared/src/databases/missing.ts'
import { commitNow } from './commit.ts'
import { scriptedAgent, type Plants } from './agent.ts'
import { propose } from './proposals.ts'
import { countUp, kindOf, resultOf, type Expected, type Result } from './count.ts'
import { addRuns, mistakesIn, saidOf, type Run } from './runs.ts'
import { valuesOfRightMap, whoKnows } from './drafts.ts'
import { papersOfLumina } from './papers.ts'
import { NAMES, openMeasuredWorld, readOneSource, readOverTheMap, WAYS, type Came, type MeasuredWorld, type RealModel, type Way } from './world.ts'

const AT_ONCE = { scripted: 6, real: 4 } as const

export interface Measure {
  way: Way
  model: RealModel | null
  runs: number
  people: 'all' | 'one'
  only?: readonly string[]
  /** Without it: in English. */
  language?: OtherLanguage
  seed?: number
  most?: number
  plants?: Plants
  /** Also what the programs propose for the map. */
  proposals?: boolean
  /** Below each answer that is not right: what was asked, what came and what is known. */
  show?: boolean
  say?: (line: string) => void
}

async function each<T, R>(all: readonly T[], atOnce: number, work: (one: T) => Promise<R>): Promise<R[]> {
  const done: R[] = []
  let next = 0
  await Promise.all(Array.from({ length: atOnce }, async () => { for (let i = next++; i < all.length; i = next++) done[i] = await work(all[i]!) }))
  return done
}
const place = (sorted: readonly number[], share: number): number => sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0

/** What was asked, what came and what is known, for whoever repairs it. */
function shownOf({ answer, out }: Came, should: Expected): string {
  const card = answer?.card
  const came = !answer ? JSON.stringify(out) : !card ? [answer.which?.question, ...(answer.which?.options ?? []), ...answer.reasons.map(({ why, of }) => `${why} ${of ?? ''}`), answer.no?.message].filter(Boolean).join(' | ') : card.points ? card.points.labels.map((label, at) => `${label}=${card.points!.series.map(({ values }) => values[at]).join('/')}`).join('; ') : card.value
  const known = 'rows' in should ? should.rows.map((rows) => rows.map(([name, value]) => (name === null ? value : `${name}=${value}`)).join('; ')).join(' | or ') : 'closed' in should ? `closed: ${should.closed.join()}` : 'nobody knows it'
  return `       asked: ${(card?.statement ?? '').replace(/\s+/g, ' ')}\n       came:  ${String(came).slice(0, 400)}\n       right: ${known.slice(0, 400)}`
}
/** The ERP has each name in German and in English, and whoever asks in another language than English may get either: the lines are the same. */
function withEnglishNames(out: Came['out'], names: ReadonlyMap<string, string>): Came['out'] {
  const points = 'card' in out ? out.card?.points : null
  return points ? { ...out, card: { ...(out as { card: NonNullable<Extract<Came['out'], { card: unknown }>['card']> }).card, points: { ...points, labels: points.labels.map((label) => names.get(label) ?? label) } } } as Came['out'] : out
}
/** What the comment "10 Web, 20 Laden, 30 Telefon" becomes in an English draft, and what the list of the right answers calls it. */
const CHANNELS = [['Web', 'web'], ['Online', 'web'], ['Shop', 'shop'], ['Store', 'shop'], ['Phone', 'phone'], ['Telephone', 'phone']] as const
/** What the agent wrote itself, for whoever looks whether it is in the language of the question. */
const ownWords = ({ answer }: Came, id: string): string[] => {
  const words = [answer?.card?.unit, answer?.card?.period, answer?.which?.question, ...(answer?.which?.options ?? []), ...(answer?.reasons ?? []).map(({ of }) => of)].filter(Boolean)
  return words.length === 0 ? [] : [`       ${id}, its words: ${words.join(' | ')}`]
}
/** What an answer says of rows without a partner (ACR-6): whoever reads a right one is stopped by it, and a wrong one is warned of by it. */
const saidMissing = ({ answer }: Came, id: string): string[] => [...(answer?.card?.missing ?? []).map(missingText), ...notCountedText(answer?.card?.notCounted ?? [])].map((text) => `       ${id}: ${text}`)
/** Nothing of a source that is closed to them was asked, and the answer names the system of a field for which another one counts (ONE-5): `"Country" of Customer is the one of "crm" here.` */
function saysWhose({ answer }: Came, closed: readonly string[]): boolean {
  const card = answer?.card
  const names = new Set(closed.map((system) => NAMES[system as keyof typeof NAMES]))
  return card?.from?.every(({ source }) => !names.has(source)) === true && (card.says ?? []).some((said) => / is the one of ".+" here\.$/.test(said))
}
/** What somebody gets who steps into a trap of this question. */
async function wrongRows(world: MeasuredWorld, question: Question): Promise<Map<string, Row[]>> {
  return withClient(world.truthUrl, async (client) => {
    const out = new Map<string, Row[]>()
    for (const [trap, statement] of Object.entries(question.wrong)) out.set(trap, await askSql((text) => client.query(text), question, { schema: SOURCES, statement }))
    return out
  })
}

export async function measure({ way, model, runs, people, only, language, seed = FIXED_NUMBER, most = Infinity, plants, proposals: isProposing = false, show = false, say = () => undefined }: Measure): Promise<Run[]> {
  const words = language && wordsIn(language)
  const isWanted = ({ id }: { id: string }): boolean => (only === undefined || only.includes(id)) && (words === undefined || words.has(id))
  const [allQuestions, allUnanswerable] = [readQuestions(), readUnanswerable()]
  const [questions, unanswerable] = [allQuestions.filter(isWanted), allUnanswerable.filter(isWanted)]
  for (const id of only ?? []) if (![...questions, ...unanswerable].some((one) => one.id === id)) throw new Error(`There is no question “${id}” ${language ? `in ${OTHER_LANGUAGES[language]} in infra/dev/company/other-languages.yaml` : 'in infra/dev/company/questions.yaml and unanswerable.yaml'}`)
  const rightOnes = way === 'draft' ? await valuesOfRightMap(seed, say) : []
  const world = await openMeasuredWorld({ way, model, seed, say })
  const made: Run[] = []
  const names = new Map([...(language ? englishByGerman(world.company) : []), ...(way === 'draft' ? CHANNELS : [])])
  try {
    if (world.scripted) world.scripted.says = scriptedAgent({ questions: allQuestions, unanswerable: allUnanswerable, oneSource: readOneSource(), ...(way === 'map' && { overTheMap: readOverTheMap() }), ...(plants && { plants }) })
    if (way === 'draft') {
      const { run } = await world.draft({ withModel: model !== null, mostUsd: 2, language: language ?? 'en', papers: papersOfLumina(), answer: whoKnows(rightOnes) })
      const { approved, left } = await world.approveDrafts()
      say(`The agent drafted the map (${run.state}, US$${run.usd ?? 0}), and ${approved} entries were approved as they are${left.length === 0 ? '' : `. ${left.length} could not be:\n${left.join('\n')}`}`)
    }
    const whole = ASKERS[0]
    const asking = people === 'all' ? ASKERS : [whole]
    // the pairs that the matches of the map find for this person: how good they are is measured by `infra/dev/company/__tests__/matches.test.ts`, and here an answer is right when it follows them
    const right = new Map<string, Array<Map<string, Answer>>>()
    const ways = new Map<string, Match[]>()
    for (const mail of asking) {
      ways.set(mail, ['all', 'number', ...(way === 'map' ? [await world.found(mail)] : [])])
      right.set(mail, ways.get(mail)!.map((match) => answersOf(world.company, questions, mail, match)))
    }
    const rowsOf = (mail: (typeof ASKERS)[number], question: Question): Row[][] =>
      right.get(mail)!.flatMap((by) => { const answer = by.get(question.id)!; return 'rows' in answer ? [answer.rows] : [] }).slice(0, needsNumbers(question) ? 3 : 1).concat(question.when_said ? [] : alsoRight(world.company, question, mail, ways.get(mail)!))
    const expected = (mail: (typeof ASKERS)[number], question: Question): Expected | null => {
      const answer = right.get(mail)![0]!.get(question.id)!
      // what somebody who sees a part cannot know is no question to them
      return 'refused' in answer ? { closed: answer.refused, instead: standsIn(world.company, question, mail, ways.get(mail)!) } : 'partly' in answer ? null : { rows: rowsOf(mail, question), ...(question.when_said && { whenSaid: alsoRight(world.company, question, mail, ways.get(mail)!) }), ranked: question.ranked === true }
    }
    const list = asking.flatMap((mail) => [
      ...questions.flatMap((question) => { const should = expected(mail, question); return should ? [{ mail, question, should }] : [] }),
      // that nobody can know it does not depend on who asks
      ...(mail === whole ? unanswerable.map((question) => ({ mail, question, should: { nobodyKnows: true } as Expected })) : []),
    ])
    let paid = 0
    for (let n = 1; n <= runs; n += 1) {
      if (paid > 0 && paid + paid / (n - 1) > most) { say(`The next run could cost more than US$${most}: it is left out`); break }
      await world.forget()
      const began = performance.now()
      const spentBefore = await world.spent()
      const times: number[] = []
      const results: Result[] = await each(list, model ? AT_ONCE.real : AT_ONCE.scripted, async ({ mail, question, should }) => {
        const came = await world.ask(mail, words?.get(question.id) ?? question.question)
        times.push(came.ms)
        const result = await resultOf({ id: question.id, person: mail, kind: kindOf(question), ...('trap' in question && { trap: question.trap }) }, names.size > 0 ? withEnglishNames(came.out, names) : came.out, should, {
          ofTraps: () => ('wrong' in question ? wrongRows(world, question) : Promise.resolve(new Map<string, Row[]>())), ofAll: mail === whole || !('wrong' in question) ? [] : rowsOf(whole, question), saysWhose: 'closed' in should && saysWhose(came, should.closed), saysMissing: saidMissing(came, question.id).length > 0,
        })
        if (model) say(`${result.verdict.padEnd(6)} ${result.id} ${result.why ?? ''} ${result.trap ?? ''} ${(came.ms / 1_000).toFixed(1)} s ${came.answer?.card?.value ?? came.answer?.reasons.map(({ why }) => why).join() ?? ''}`)
        if (show) for (const line of [...(result.verdict === 'right' ? [] : [shownOf(came, should)]), ...saidMissing(came, question.id), ...(words ? ownWords(came, question.id) : [])]) say(line)
        return result
      })
      const spent = await world.spent()
      paid += spent.usd - spentBefore.usd
      times.sort((a, b) => a - b)
      const took = Math.round((performance.now() - began) / 1_000)
      const proposals = isProposing ? await propose(world.readerUrls, world.company) : undefined
      made.push({
        at: new Date().toISOString().slice(0, 16).replace('T', ' '), commit: commitNow(), model: model?.id ?? 'scripted', way, ...(language && { language }), run: n, number: seed, ...(only && { only: list.length }), counts: countUp(results, whole),
        seconds: { all: took, half: place(times, 0.5) / 1_000, most: place(times, 0.95) / 1_000 }, calls: spent.calls - spentBefore.calls, usd: Number((model ? spent.usd - spentBefore.usd : 0).toFixed(4)),
        mistakes: mistakesIn(results, whole), ...(proposals && { proposals }),
      })
      say(saidOf(made.at(-1)!))
    }
    return made
  } finally { await world.close() }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { model: { type: 'string' }, key: { type: 'string' }, preset: { type: 'string', default: 'deepseek' }, way: { type: 'string' }, runs: { type: 'string' }, people: { type: 'string' }, only: { type: 'string' }, language: { type: 'string' }, show: { type: 'boolean' }, number: { type: 'string' }, most: { type: 'string', default: '5' }, write: { type: 'boolean', default: false } },
  })
  const wrongUse = (sentence: string): never => { console.error(sentence); process.exit(2) }
  const whole = (name: 'runs' | 'number', otherwise: number): number => { const text = values[name]; return text === undefined ? otherwise : /^\d{1,9}$/.test(text) ? Number(text) : wrongUse(`--${name} is a whole number`) }
  if (values.model && !values.key) wrongUse('--model needs --key with the name of the variable that holds its key')
  const apiKey = values.key ? process.env[values.key] : undefined
  if (values.key && !apiKey) wrongUse(`The variable ${values.key} is empty, so only the programs can be measured: leave --model and --key out`)
  const ways = values.way === undefined ? (values.model ? WAYS : (['tables'] as const)) : [...WAYS, 'draft'].includes(values.way) ? [values.way as Way] : wrongUse(`--way is one of ${[...WAYS, 'draft'].join(', ')}`)
  const people = values.people ?? (values.model ? 'one' : 'all')
  if (people !== 'all' && people !== 'one') wrongUse('--people is all or one')
  const isLanguage = (text: string): text is OtherLanguage => Object.keys(OTHER_LANGUAGES).includes(text)
  const language = values.language === undefined || isLanguage(values.language) ? values.language : wrongUse(`--language is one of ${Object.keys(OTHER_LANGUAGES).join(', ')}`)
  // the scripted model knows each question by its English words
  if (language && !values.model) wrongUse('--language needs a real model: leave it out, or give --model and --key')
  // the lines of the service in this process are for its tests, and not for whoever reads a measurement
  const say = (line: string): void => void process.stdout.write(`${line}\n`)
  const runs: Run[] = []
  for (const way of ways) runs.push(...await measure({
    way, model: values.model ? { id: values.model, preset: values.preset, apiKey: apiKey! } : null, runs: whole('runs', values.model ? 3 : 1), people: people as 'all' | 'one', seed: whole('number', FIXED_NUMBER), most: Number(values.most) / ways.length, ...(values.only ? { only: values.only.split(',') } : { proposals: !values.model && way === 'tables' }), ...(language && { language }), show: values.show === true, say,
  }))
  if (values.write) { if (values.only) wrongUse('A part of the questions is not written down: leave --only out'); say(`Written: ${addRuns(runs)}`) }
  process.exit(0)
}
