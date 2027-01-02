/**
 * `bun run map:talks` (PRV-6, #2481): the conversations of talks.yaml with Ask over the right map of Lumina Lamps, as somebody has them who may see everything. The 120 questions of `map:measure` are whole sentences, each by
 * itself. People go on with "and the year before?", "only Germany" and "by region", and write "how mnay custmers germny". A program judges each answer, and no model.
 *
 *   bun run map:talks --model deepseek-flash --key DEEPSEEK_API_KEY   all of them once: about 70 answers in four minutes, US$0.15 with this model. `--key` is the name of the variable, never the key
 *
 *   --rounds 3             how often. A small model is not the same twice
 *   --only target,months   these conversations
 *   --show                 each answer, and not only those that are not right
 *
 * It needs `TEST_DATABASE_URL`, a PostgreSQL of this machine. Everything is made up, and nothing of a customer can come into it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { MapAnswer, MapAskLine } from '@nexgile/platform-client'
import { parse } from 'yaml'
import { judge } from '../../apps/platform-api/src/company-map/quality/judge.ts'
import { SOURCES, withClient } from '../../infra/dev/company/install.ts'
import { ASKERS, askSql, type Question } from '../../infra/dev/company/questions.ts'
import { knownOf } from './count.ts'
import { type MeasuredWorld, openMeasuredWorld, type RealModel } from './world.ts'

export interface TalkAsk { q: string; sql?: string | string[]; is?: string | string[] }
export interface Talk { talk: string; asks: TalkAsk[] }
export const readTalks = (): Talk[] => parse(readFileSync(join(import.meta.dir, 'talks.yaml'), 'utf8')) as Talk[]

/** `right` also where it says that nobody knows something that nobody knows. `refused`: no number, though there is one. */
export type Came = 'right' | 'wrong' | 'refused'
export interface Said { talk: string; q: string; came: Came; lines: string[] }

const listOf = <T>(one: T | readonly T[] | undefined): readonly T[] => (one === undefined ? [] : Array.isArray(one) ? (one as readonly T[]) : [one as T])
/** What is known to be right, over the tables that hold the truth. */
export const knownFor = (truthUrl: string, { sql }: TalkAsk) =>
  withClient(truthUrl, async (client) => { const all = []; for (const statement of listOf(sql)) all.push(await askSql((text) => client.query(text), { sql: statement, sources: ['crm', 'erp'] } as unknown as Question, { schema: SOURCES, statement })); return all })

/** The systems call the same regions by different names, and "web share" is the web. Which name stands there is no matter of this measurement. */
const REGIONS: Readonly<Record<string, string>> = { Nord: 'North', Ost: 'East', Süd: 'South' }
const plain = (label: string | null): string | null => label && (REGIONS[label] ?? (label.replace(/\s*\bshare\b\s*/gi, '').trim() || label))

/** One conversation: each question goes on from the one before it. */
export async function haveTalk({ truthUrl, inside: { x, app, people } }: Pick<MeasuredWorld, 'truthUrl' | 'inside'>, { talk, asks }: Talk): Promise<Said[]> {
  const said: Said[] = []
  let follows: string | null = null
  for (const ask of asks) {
    const id = Bun.randomUUIDv7()
    const res = await app.call(people.get(ASKERS[0])!, 'POST', `/api/v1/orgs/${x.A}/company-map/ask`, { question: ask.q, id, follows, timeZone: 'Europe/Berlin' })
    const answer: MapAnswer | null = res.status !== 200 ? null : (res.text.split('\n').filter(Boolean).map((line) => MapAskLine.parse(JSON.parse(line))).flatMap((line) => ('answer' in line ? [MapAnswer.parse(line.answer)] : []))[0] ?? null)
    const known = await knownFor(truthUrl, ask)
    const card = answer?.card ?? null
    if (card?.points) card.points.labels = card.points.labels.map(plain) as typeof card.points.labels
    const without = answer?.which ? 'ask' : answer?.reasons.length ? 'no' : null
    const isRight = card !== null ? known.some((rows) => judge(answer!, knownOf(rows)).verdict === 'right') : without !== null && listOf(ask.is).includes(without)
    const shown = card === null ? (answer?.which ? `asks: ${answer.which.question} ${answer.which.options.join(' / ')}` : answer?.reasons.map(({ why, of }) => `${why}: ${of ?? ''}`).join(' | ') || `broken: ${res.status} ${answer?.no?.message ?? ''}`)
      : card.points ? card.points.labels.map((label, at) => `${label ?? ''}=${card.points!.series.map(({ values }) => values[at]).join('/')}`).join('; ') : String(card.value)
    said.push({
      talk, q: ask.q, came: isRight ? 'right' : card === null ? 'refused' : 'wrong', lines: [
        `came   ${shown.slice(0, 400)}`, ...(card === null ? [] : [`time   ${card.period ?? 'none'}`, ...listOf(card.says).map((one) => `says   ${one.slice(0, 200)}`)]),
        ...(isRight ? [] : [...(card === null ? [] : [`query  ${card.statement.replace(/\s+/g, ' ').slice(0, 900)}`]), ...known.map((rows) => `known  ${rows.map(([name, value]) => (name === null ? value : `${name}=${value}`)).join('; ').slice(0, 300)}`), ...listOf(ask.is).map((one) => `known  ${one}`)]),
      ],
    })
    // somebody goes on from what stands there, and not from an answer that broke
    if (card !== null || without !== null) follows = id
  }
  return said
}

/** So many conversations at once. */
const AT_ONCE = 6
export async function haveTalks(world: MeasuredWorld, talks: readonly Talk[], rounds: number, heard: (said: Said[]) => void = () => {}): Promise<Record<Came, number>> {
  const counts = { right: 0, wrong: 0, refused: 0 }
  for (let round = 0; round < rounds; round++) {
    const rest = [...talks]
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let one = rest.shift(); one; one = rest.shift()) {
        const said = await haveTalk(world, one)
        for (const { came } of said) counts[came]++
        heard(said)
      }
    }))
    // else the next round gets the answers of this one
    await world.forget()
  }
  return counts
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { model: { type: 'string' }, key: { type: 'string' }, preset: { type: 'string', default: 'deepseek' }, rounds: { type: 'string', default: '1' }, only: { type: 'string' }, show: { type: 'boolean', default: false } } })
  const wrongUse = (sentence: string): never => { console.error(sentence); process.exit(2) }
  if (!values.model || !values.key) wrongUse('Say --model, and --key with the name of the variable that holds its key: the scripted model knows no conversations')
  const apiKey = process.env[values.key!] || wrongUse(`The variable ${values.key} is empty`)
  const rounds = /^[1-9]\d?$/.test(values.rounds) ? Number(values.rounds) : wrongUse('--rounds is a whole number, up to 99')
  const only = values.only?.split(',')
  const talks = readTalks().filter(({ talk }) => only?.includes(talk) ?? true)
  if (talks.length === 0) wrongUse('There is no such conversation in talks.yaml')
  const model: RealModel = { id: values.model!, preset: values.preset, apiKey }
  const world = await openMeasuredWorld({ way: 'map', model })
  try {
    const counts = await haveTalks(world, talks, rounds, (said) => {
      for (const { talk, q, came, lines } of said) if (values.show || came !== 'right') console.log([`${came.padEnd(8)}${talk}: ${q}`, ...lines.map((line) => `        ${line}`)].join('\n'))
    })
    console.log(`${model.id}: ${counts.right} of ${counts.right + counts.wrong + counts.refused} right, ${counts.wrong} wrong, ${counts.refused} without a number that there is; tokens: ${(await world.spent()).tokens}`)
  } finally { await world.close() }
  process.exit(0)
}
