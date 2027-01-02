/**
 * `bun run map:wrong` (DRF-5, #2450): ten mistakes stand in the map of Lumina Lamps, somebody says of ten answers that they are wrong, and the agent looks why, through the product
 * (docs/agents/company-map-measured.md, "This is wrong"). A program counts what came of it, and no model judges: the same questions are asked again, and so are all questions with known answers.
 *
 *   bun run map:wrong                                                   the programs alone. Costs nothing
 *   bun run map:wrong --model deepseek-flash --key DEEPSEEK_API_KEY     with a real model for what the programs do not find. `--key` is the name of the variable, never the key
 *
 *   --said both|number|words   what somebody says: the right number, what is wrong in their own words, or both (both)
 *   --language de              somebody asks and says it in German (also fr, hi, ja, ar), over the same English map
 *   --runs 3                   how often. Every run is written down, never the best one alone
 *   --only a,b                 these mistakes of mistakes.yaml
 *   --most 2                   stops before it has cost more than so many US dollars
 *   --write                    adds the runs to docs/agents/company-map-wrong-measured.json and writes the table anew
 *
 * It needs `TEST_DATABASE_URL`, a PostgreSQL of this machine. Everything is made up, and nothing of a customer can come into it.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { CompanyMapEntry, MapKnownNew, MapQuality, MapQuestion, MapWrong, MapWrongSaid } from '@nexgile/platform-client'
import { parse } from 'yaml'
import { workOnMeasure } from '../../apps/platform-api/src/company-map/quality/work.ts'
import { wrongEnv } from '../../apps/platform-api/src/company-map/wrong/env.ts'
import { lookForWrong, workOnWrong } from '../../apps/platform-api/src/company-map/wrong/work.ts'
import { type GotByModel, type ModelSays, ScriptedChat } from '../../apps/platform-api/test/helpers/scripted-chat.ts'
import type { Row } from '../../infra/dev/company/answers.ts'
import { answersOf, ASKERS, needsNumbers, type Match, OTHER_LANGUAGES, type OtherLanguage, type Question, readQuestions, readUnanswerable, wordsIn } from '../../infra/dev/company/questions.ts'
import { isInOtherLanguage } from '../../packages/shared/src/databases/asked-in.ts'
import { scriptedAgent } from './agent.ts'
import { commitNow } from './commit.ts'
import { mapEntries, openMeasuredWorld, readOneSource, readOverTheMap, type RealModel } from './world.ts'

const DOCS = join(import.meta.dir, '../../docs/agents')
export const WRONG_RUNS = join(DOCS, 'company-map-wrong-measured.json')
const GUIDE = join(DOCS, 'company-map-measured.md')

export interface Mistake { id: string; entry: string; set: Record<string, unknown>; question: string; said: string; in: Record<OtherLanguage, { said: string; question?: string }> }
export const readMistakes = (): Mistake[] => parse(readFileSync(join(import.meta.dir, 'mistakes.yaml'), 'utf8')) as Mistake[]
type Entries = ReturnType<typeof mapEntries>

/** The map with these mistakes in it. A name with dots is a place inside of the entry. */
export function withMistakes(entries: Entries, mistakes: readonly Mistake[]): Entries {
  const changed = structuredClone(entries)
  for (const { entry, set } of mistakes) {
    const one = changed.find(({ kind, content }) => `${kind}/${content.id as string}` === entry)
    if (!one) throw new Error(`The right map has no ${entry}`)
    for (const [path, value] of Object.entries(set)) {
      const names = path.split('.')
      const last = names.pop()!
      const at = names.reduce<Record<string, any>>((part, name) => part[name], one.content)
      if (Bun.deepEquals(at[last], value)) throw new Error(`${entry} says so already: ${path}`)
      at[last] = value
    }
  }
  return changed
}

/** What somebody asks and says who speaks this language. */
export function inLanguage(mistakes: readonly Mistake[], language: OtherLanguage): Map<string, { question: string; said: string }> {
  const words = wordsIn(language)
  return new Map(mistakes.map(({ id, question, in: { [language]: one } }) => {
    const asks = one.question ?? words.get(question)
    if (asks === undefined) throw new Error(`Nobody has written the question “${question}” in ${OTHER_LANGUAGES[language]}`)
    return [id, { question: asks, said: one.said }]
  }))
}

/** As a person writes a number down: two digits after the point, and none when there are none. */
const written = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(2))
/** What is known of a question: the number, or the rows. Where two systems write a customer in two ways, each of these counts is right. */
export function knownOf(question: Pick<Question, 'ranked'>, rows: Row[], others: readonly Row[][] = []): MapKnownNew | null {
  const isOne = (all: Row[]): boolean => all.length === 1 && all[0]![0] === null
  if (isOne(rows)) {
    const is = written(rows[0]![1])
    return { kind: 'number', is, also: [...new Set(others.filter(isOne).map((one) => written(one[0]![1])))].filter((one) => one !== is) }
  }
  if (rows.length === 0 || rows.length > 100 || rows.some(([name]) => name === null)) return null
  return { kind: 'rows', rows: rows.map(([name, value]) => ({ label: name!, is: written(value) })), ranked: question.ranked === true }
}

export const SAID = ['both', 'number', 'words'] as const
export type Said = (typeof SAID)[number]
/** What became of one mistake. */
export interface Became {
  id: string
  /** Something was proposed, and by whom: a program needs no model. */
  found: 'program' | 'model' | null
  /** It was found in the entry that has the mistake. */
  at: boolean
  /** After somebody approved it, the same question has the right answer. */
  right: boolean
  /** What the agent said when it found nothing. */
  why: string | null
  /** So many known answers would become wrong, as it stood at the change before somebody approved it. */
  told: number
  calls: number
  usd: number
  seconds: number
}
export interface WrongRun {
  at: string
  commit: string
  /** `programs`: no model looked. */
  model: string
  said: Said
  /** Somebody asked and said it in this language. Without it: in English. */
  language?: OtherLanguage
  run: number
  mistakes: Became[]
  /** Of the questions with known answers, with the mistakes in the map and after the repairs. */
  known: { of: number; before: number; after: number }
  /** Right before, and not any more. */
  worse: string[]
  usd: number
}

interface Order { model: RealModel | null; runs: number; said?: Said; language?: OtherLanguage; only?: readonly string[]; most?: number; say?: (line: string) => void }
export async function measureWrong({ model, runs, said = 'both', language, only, most = Infinity, say = () => undefined }: Order): Promise<WrongRun[]> {
  const mistakes = readMistakes().filter(({ id }) => only === undefined || only.includes(id))
  for (const id of only ?? []) if (!mistakes.some((one) => one.id === id)) throw new Error(`There is no mistake “${id}” in scripts/company-map/mistakes.yaml`)
  const made: WrongRun[] = []
  let paid = 0
  for (let run = 1; run <= runs; run += 1) {
    if (paid > 0 && paid + paid / (run - 1) > most) { say(`The next run could cost more than US$${most}: it is left out`); break }
    const one = await oneRun({ model, run, said, language, mistakes, say })
    paid += one.usd
    made.push(one)
    say(saidOf(one))
  }
  return made
}

type Answers = ReturnType<typeof answersOf>
async function oneRun({ model, run, said, language, mistakes, say }: { model: RealModel | null; run: number; said: Said; language?: OtherLanguage; mistakes: readonly Mistake[]; say: (line: string) => void }): Promise<WrongRun> {
  const world = await openMeasuredWorld({ way: 'map', model, entries: withMistakes(mapEntries(), mistakes), at: Date.parse('2026-12-31T19:00:00Z'), say })
  const env = wrongEnv(world.inside.app.deps)
  const { company, inMap } = world
  const { clock, t: { admin: sql } } = world.inside.x.w
  const orgId = world.inside.x.A
  const questions = readQuestions()
  const questionOf = (id: string): Question => questions.find((question) => question.id === id)!
  const spoken = language && inLanguage(mistakes, language)
  /** The program that asks the sources knows the questions in English. */
  const english = new Map<string, `user: ${string}`>(mistakes.flatMap(({ id, question }) => (spoken ? [[`user: ${spoken.get(id)!.question}`, `user: ${questionOf(question).question}`] as const] : [])))
  const agent = scriptedAgent({ questions, unanswerable: readUnanswerable(), oneSource: readOneSource(), overTheMap: readOverTheMap() })
  /** What the map says of a word is read by whoever reads it: the value of the site stands in the instructions, or in the table that is read when no word of the question is in the map. */
  const SITE = /'Hamburg' stands for '([A-Z]+)'/
  const reads = (given: GotByModel): ModelSays => {
    const table = given.talk.find((one) => one.startsWith('tool: ') && SITE.test(one))
    const got = { ...given, talk: given.talk.filter((one) => one !== table).map((one) => english.get(one) ?? one) }
    const asked = got.talk.find((one) => one.startsWith('user: '))?.slice(6) ?? ''
    if (asked.startsWith('The question was: ')) return { calls: [['finish', { verdict: 'unknown' }]] }
    if (asked !== questionOf('parcels-from-hamburg-december').question) return agent(got)
    const site = (SITE.exec(got.instructions) ?? SITE.exec(table ?? ''))?.[1]
    if (site === undefined && language) return { calls: [['read_map', { names: ['parcel'] }]] }
    return JSON.parse(JSON.stringify(agent(got)).replace("'HAM'", `'${site ?? 'HAM'}'`)) as ModelSays
  }
  /** The questions are asked by a model that makes no mistake, so that whatever is wrong is a mistake of the map. Only whoever looks why it is wrong can be a real one. */
  async function scripted<T>(does: () => Promise<T>): Promise<T> {
    const chat = world.scripted ?? new ScriptedChat()
    chat.says = reads
    try { return await does() } finally { if (!world.scripted) chat.close() }
  }
  const signal = () => AbortSignal.timeout(900_000)
  const nextMeasure = async () => ((await sql`select id from company_map_measures where state = 'waiting' order by created_at limit 1`) as unknown as Array<{ id: string }>)[0]?.id
  const caseOf = async (id: string) => ((await sql`select state, rounds from company_wrong_answers where id = ${id}`) as unknown as Array<{ state: string; rounds: number }>)[0]!
  const ids = new Map<string, string>()
  /** Every known question is asked, and what was approved counts when none of them is worse. */
  const measured = (): Promise<Set<string>> => scripted(async () => {
    clock.now += 61_000
    if (!(await nextMeasure())) await inMap('asker', 'POST', '/quality/measures', { id: Bun.randomUUIDv7() })
    // what was away for a moment is asked again some minutes later: here at once
    for (let id = await nextMeasure(); id; id = await nextMeasure()) {
      if ((await workOnMeasure(env, orgId, id, signal())) === 'done') continue
      const [left] = (await sql`select count(*)::int as n from company_map_measured where measure_id = ${id} and verdict is null`) as unknown as [{ n: number }]
      if (left.n > 0) say(`${left.n} questions are asked again`)
      clock.now += 5 * 60_000
    }
    const { gate } = await inMap<MapQuality>('asker', 'GET', '/quality')
    // what makes something worse waits for a person, and this one says yes: what is worse is counted here
    if (gate) { say(`It waits: ${JSON.stringify(gate).slice(0, 200)}`); await inMap('approver', 'POST', '/quality/count', {}) }
    const right = new Set<string>()
    for (let cursor: string | null = ''; cursor !== null;) {
      const page: { items: MapQuestion[]; nextCursor: string | null } = await inMap('asker', 'GET', `/quality/questions?limit=100${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)
      for (const { id, last } of page.items) if (last?.verdict === 'right') right.add(ids.get(id)!)
      cursor = page.nextCursor
    }
    return right
  })
  try {
    // what the right map says: a client of Support without a number counts when a program found out who it is. Whoever knows all of them is right too, and whoever leaves them out
    const [inRightMap, all, byNumber] = [await world.found(ASKERS[0]), 'all', 'number'].map((match) => answersOf(company, questions, ASKERS[0], match as Match)) as [Answers, Answers, Answers]
    const rowsIn = (answers: Answers, { id }: Question): Row[] => { const answer = answers.get(id)!; return 'rows' in answer ? answer.rows : [] }
    const known = (question: Question): MapKnownNew | null => knownOf(question, rowsIn(inRightMap, question), needsNumbers(question) ? [rowsIn(all, question), rowsIn(byNumber, question)] : [])
    for (const question of questions) {
      const is = known(question)
      if (is === null) continue
      const id = Bun.randomUUIDv7()
      await inMap('asker', 'POST', '/quality/questions', { id, question: question.question, known: is, sources: question.sources })
      ids.set(id, question.id)
    }
    const before = await measured()
    say(`${before.size} of ${ids.size} known answers are right with ${mistakes.length} mistakes in the map`)

    // somebody says so of every wrong answer, and nothing of the map has changed yet
    const cases: Array<{ mistake: Mistake; question: string; isRight(value: string | null | undefined): boolean; wrongId: string }> = []
    for (const mistake of mistakes) {
      const asks = questionOf(mistake.question)
      const { is, also } = known(asks) as { is: string; also: string[] }
      const isRight = (value: string | null | undefined): boolean => typeof value === 'string' && [is, ...also].some((right) => Math.abs(Number(value) - Number(right)) < 0.0051)
      const words = spoken?.get(mistake.id) ?? { question: asks.question, said: mistake.said }
      const { answer, out } = await scripted(() => world.ask(ASKERS[0], words.question))
      if (!answer?.card || isRight(answer.card.value)) throw new Error(`“${words.question}” should be wrong with the mistake ${mistake.id}, and it came ${answer?.card?.value ?? JSON.stringify(out).slice(0, 300)}`)
      const { wrongId } = await inMap<MapWrongSaid>('asker', 'POST', '/wrong-answers', {
        id: Bun.randomUUIDv7(), about: { kind: 'asked', id: answer.id }, said: said === 'number' ? '' : words.said,
        right: said === 'words' ? null : { is, row: null },
      })
      cases.push({ mistake, question: words.question, isRight, wrongId })
    }

    const became: Became[] = []
    for (const { mistake: { id, entry }, question, wrongId } of cases) {
      const began = performance.now()
      const look = async (): Promise<void> => { while ((await caseOf(wrongId)).state === 'looking') { await workOnWrong(env, orgId, wrongId, signal()); clock.now += 60_000 } }
      await (world.scripted ? scripted(look) : look())
      const seconds = Math.round((performance.now() - began) / 100) / 10
      const { state, change, reason, sentence, usd } = await inMap<MapWrong>('keeper', 'GET', `/wrong-answers/${wrongId}`)
      const { rounds: calls } = await caseOf(wrongId)
      const found = state === 'found' && change ? (calls > 0 ? 'model' : 'program') : null
      became.push({ id, found, at: found !== null && change!.entries.some((one) => `${one.kind}/${one.id}` === entry), right: false, why: reason, told: change?.known?.worse ?? 0, calls, usd: usd ?? 0, seconds })
      const what = change ? change.entries.map((one) => `${one.kind}/${one.id} ${one.changes.map(({ after }) => JSON.stringify(after)).join(', ')}`).join('; ').slice(0, 200) : `${state}, ${reason}`
      say(`${(found ?? 'nobody').padEnd(8)} ${id} at ${entry}: ${what}${sentence ? ` “${sentence}”${isInOtherLanguage(sentence, question) ? ' (in another language than the question)' : ''}` : ''}; known ${change?.known ? `${change.known.before} to ${change.known.after}` : 'none'}, ${calls} calls, ${seconds} s`)
      if (found === null) continue
      try {
        await inMap('keeper', 'POST', `/wrong-answers/${wrongId}/propose`, {})
      } catch (error) {
        // it counts as not repaired, and the others go on
        say(`         but it cannot be put beside its entry: ${error instanceof Error ? error.message.slice(0, 300) : 'no reason'}; ${JSON.stringify(change!.entries.map(({ kind, id: of, changes }) => ({ kind, of, changes })))}`)
        continue
      }
      for (const one of change!.entries) {
        const at = `/entries/${one.kind}/${one.id}`
        const waits = await inMap<CompanyMapEntry>('keeper', 'GET', at)
        await inMap('keeper', 'POST', at, { decision: 'take', proposal: waits.proposals[0]!.digest, revision: waits.revision })
      }
    }
    // somebody else approves them all, and what is new counts after it was measured
    for (const [nth, { wrongId }] of cases.entries()) {
      if (!became[nth]!.found) continue
      for (const one of (await inMap<MapWrong>('approver', 'GET', `/wrong-answers/${wrongId}`)).change!.entries) {
        const at = `/entries/${one.kind}/${one.id}`
        const { digest: seen, revision, state } = await inMap<CompanyMapEntry>('approver', 'GET', at)
        if (state !== 'approved') await inMap('approver', 'POST', at, { decision: 'approve', seen, revision })
      }
    }
    const after = await measured()
    await lookForWrong(env)
    for (const [nth, { mistake: { id }, question, isRight }] of cases.entries()) {
      const { answer, out } = await scripted(() => world.ask(ASKERS[0], question))
      became[nth]!.right = isRight(answer?.card?.value)
      if (!became[nth]!.right && became[nth]!.found) say(`         ${id} is still wrong with the change: ${answer?.card?.value ?? JSON.stringify(answer ?? out).slice(0, 300)}; ${answer?.card?.statement?.replace(/\s+/g, ' ') ?? 'not asked'}`)
    }
    return {
      at: new Date().toISOString().slice(0, 16).replace('T', ' '), commit: commitNow(), model: model?.id ?? 'programs', said, ...(language && { language }), run, mistakes: became,
      known: { of: ids.size, before: before.size, after: after.size }, worse: [...before].filter((one) => !after.has(one)).sort(), usd: Number(became.reduce((sum, { usd }) => sum + usd, 0).toFixed(4)),
    }
  } finally {
    env.sessions.close()
    await world.close()
  }
}

const sum = ({ mistakes, worse }: WrongRun) => ({
  all: mistakes.length, right: mistakes.filter(({ right }) => right).length, byProgram: mistakes.filter(({ found, right }) => right && found === 'program').length,
  silent: Math.max(0, worse.length - mistakes.reduce((count, { told }) => count + told, 0)), calls: mistakes.reduce((count, { calls }) => count + calls, 0), most: Math.max(...mistakes.map(({ seconds }) => seconds)),
})
export function saidOf(run: WrongRun): string {
  const { all, right, byProgram, silent, calls, most } = sum(run)
  return `${run.model}, ${run.said}${run.language ? ` in ${OTHER_LANGUAGES[run.language]}` : ''}, run ${run.run}: ${right} of ${all} found and repaired (${byProgram} by a program), known answers right ${run.known.before} before and ${run.known.after} after of ${run.known.of}, ${silent} worse in silence; ${calls} calls, US$${run.usd}, the longest ${most} s`
}

export const readWrongRuns = (): WrongRun[] => (existsSync(WRONG_RUNS) ? (JSON.parse(readFileSync(WRONG_RUNS, 'utf8')) as WrongRun[]) : [])
const SAYS: Readonly<Record<Said, string>> = { both: 'the number and why', number: 'the number', words: 'why, without a number' }
/** The table for people: the newest first. */
export function tableOf(runs: readonly WrongRun[]): string {
  const head = '| Day | Commit | Model | Somebody says | Run | Found and repaired | By a program alone | Known answers right before | After | Worse in silence | Calls of the model | US$ | The longest, s | Not repaired |'
  return [head, `|${' --- |'.repeat(head.split('|').length - 2)}`, ...runs.toReversed().map((run) => {
    const { all, right, byProgram, silent, calls, most } = sum(run)
    const left = run.mistakes.filter((one) => !one.right).map(({ id, found, why }) => `${id} (${found ? 'another change' : why})`).join(', ')
    return `| ${[run.at.slice(0, 10), `\`${run.commit}\``, `\`${run.model}\``, `${SAYS[run.said]}${run.language ? `, in ${OTHER_LANGUAGES[run.language]}` : ''}`, run.run, `${right} of ${all}`, byProgram, `${run.known.before} of ${run.known.of}`, run.known.after, silent, calls, run.usd, most, left || 'none'].join(' | ')} |`
  })].join('\n')
}
const PLACE = /(<!-- wrong: written by `bun run map:wrong --write` -->\n)[\s\S]*?(<!-- end of wrong -->)/
export function guideWithWrong(guide: string, runs: readonly WrongRun[]): string {
  if (!PLACE.test(guide)) throw new Error('The guide has no place for "This is wrong"')
  return guide.replace(PLACE, (_, begin: string, end: string) => `${begin}\n${tableOf(runs)}\n\n${end}`)
}
function addWrongRuns(runs: readonly WrongRun[]): void {
  const all = [...readWrongRuns(), ...runs]
  writeFileSync(WRONG_RUNS, `[\n${all.map((run) => `  ${JSON.stringify(run)}`).join(',\n')}\n]\n`)
  writeFileSync(GUIDE, guideWithWrong(readFileSync(GUIDE, 'utf8'), all))
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    model: { type: 'string' }, key: { type: 'string' }, preset: { type: 'string', default: 'deepseek' }, runs: { type: 'string' }, most: { type: 'string', default: '2' }, said: { type: 'string', default: 'both' }, language: { type: 'string' }, only: { type: 'string' }, write: { type: 'boolean' },
  } })
  const wrongUse = (sentence: string): never => { console.error(sentence); process.exit(2) }
  if (values.model && !values.key) wrongUse('--model needs --key with the name of the variable that holds its key')
  const apiKey = values.key ? process.env[values.key] : undefined
  if (values.key && !apiKey) wrongUse(`The variable ${values.key} is empty, so only the programs can be measured: leave --model and --key out`)
  if (!(SAID as readonly string[]).includes(values.said)) wrongUse(`--said is one of ${SAID.join(', ')}`)
  if (values.language !== undefined && !(values.language in OTHER_LANGUAGES)) wrongUse(`--language is one of ${Object.keys(OTHER_LANGUAGES).join(', ')}`)
  const runs = values.runs ?? (values.model ? '3' : '1')
  if (!/^[1-9]\d?$/.test(runs)) wrongUse('--runs is a whole number from 1 to 99')
  const most = Number(values.most)
  if (!(most >= 0)) wrongUse('--most is an amount in US dollars')
  if (values.write && values.only) wrongUse('A part of the mistakes is not written down: leave --only out')
  // the lines of the service in this process are for its tests, and not for whoever reads a measurement
  const say = (line: string): void => void process.stdout.write(`${line}\n`)
  const made = await measureWrong({ model: values.model ? { id: values.model, preset: values.preset, apiKey: apiKey! } : null, runs: Number(runs), said: values.said as Said, ...(values.language && { language: values.language as OtherLanguage }), ...(values.only && { only: values.only.split(',') }), most, say })
  if (values.write) { addWrongRuns(made); say('Written: docs/agents/company-map-wrong-measured.json and the table of company-map-measured.md') }
  process.exit(0)
}
