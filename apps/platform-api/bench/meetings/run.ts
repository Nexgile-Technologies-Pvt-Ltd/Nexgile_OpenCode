#!/usr/bin/env bun
/**
 * KNW-4: what a real model reads out of three made-up meetings with 14 decisions (`packages/spec-model/src/__tests__/fixtures/meetings.ts`),
 * by the prompt and the reading of the answer that the product has (README.md):
 *
 *   ANTHROPIC_API_KEY=... bun apps/platform-api/bench/meetings/run.ts --model claude-opus-5-6
 *
 *   --kind openai-compatible --address https://... --key OTHER_API_KEY --prices 0.15,0.6
 *   --times 5   how often each meeting is read (3)
 *   --show      prints each decision that was missed or put elsewhere, and each that nobody made
 *
 * It ends with 1 when the middle one of the runs misses a target of the plan: 12 of 14 decisions found, 11 on the right page, the time
 * right within 10 seconds for 12, at most 1 that nobody made, and at most 1 taken as decided that was only talked about. It ends with 2
 * when it could not begin.
 */
import { parseArgs } from 'node:util'
import { buildMeetingPointsPrompt, isDecision, parseMeetingPoints, type MeetingPoint, type MeetingPointsInput } from '@nexgile/spec-model/meeting-points'
import { MEETINGS, passagesOf, SHOP_FOLDERS, SHOP_PAGES, SHOP_PHASES, type ExpectedDecision, type MadeUpMeeting } from '../../../../packages/spec-model/src/__tests__/fixtures/meetings.ts'
import { askModel, atOnce, MODEL_FLAGS, modelOf } from '../old-systems/model.ts'
import { saidAt } from '../../src/specs/meetings/passages.ts'

const { values } = parseArgs({ options: { ...MODEL_FLAGS, times: { type: 'string', default: '3' }, show: { type: 'boolean', default: false } } })
// each run asks anew: a kept answer would be counted as another one
const model = modelOf({ ...values, keep: '' })
const times = Number(values.times)
if (!model || !Number.isInteger(times) || times < 1) {
  console.error(`${values.key} is not set, or --kind, --prices or --times is wrong. Only a key of your own counts, never one of a customer.`)
  process.exit(2)
}

const NEAR_SECONDS = 10
const usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }

interface Counted {
  found: number
  page: number
  time: number
  refused: number
  madeUp: string[]
  talkedAbout: string[]
  missed: string[]
  elsewhere: string[]
}

const plain = (s: string) => s.toLowerCase().replace(/\*\*[^*]*\*\*\s*\([\d:]+\):/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** Whether a point rests on the words of an expected one, or on more or fewer of them. */
const rests = (point: { quote: string }, quote: string) => plain(point.quote).includes(plain(quote)) || plain(quote).includes(plain(point.quote))
const pageOf = (p: MeetingPoint) => (p.page === null ? (p.title ?? '') : SHOP_PAGES[p.page]!.title)

async function readOnce(meeting: MadeUpMeeting): Promise<Counted> {
  const passages = passagesOf(meeting)
  const input: MeetingPointsInput = {
    name: meeting.file,
    part: 1,
    parts: 1,
    passages,
    pages: SHOP_PAGES,
    folders: SHOP_FOLDERS.map((f) => [...f]),
    phases: SHOP_PHASES.map((p) => ({ ...p })),
    before: [],
    language: meeting.language,
    tools: null,
  }
  const answer = await askModel(model!, buildMeetingPointsPrompt(input))
  for (const k of ['inputTokens', 'outputTokens', 'costUsd'] as const) usage[k] += answer[k]
  const read = parseMeetingPoints(answer.text, input)
  const points = read?.points ?? []
  const isNear = (p: MeetingPoint, second: number) => {
    const said = saidAt(passages, p.passage, p.quote)
    return said !== null && Math.abs(said.second - second) <= NEAR_SECONDS
  }
  const left = new Set(points.filter((p) => isDecision(p.what)))
  /** The point that says this: first one on the page that rests on the same words, last one that was said at the same time. */
  const take = (d: ExpectedDecision) => {
    const all = [...left]
    const isThere = (p: MeetingPoint) => pageOf(p) === d.page
    return (
      all.find((p) => isThere(p) && rests(p, d.quote)) ??
      all.find((p) => isThere(p) && d.at !== null && p.at === d.at && isNear(p, d.second)) ??
      all.find((p) => rests(p, d.quote)) ??
      all.find((p) => isNear(p, d.second))
    )
  }
  const count: Counted = { found: 0, page: 0, time: 0, refused: read?.refused ?? 0, madeUp: [], talkedAbout: [], missed: [], elsewhere: [] }
  for (const d of meeting.decisions) {
    const point = take(d)
    if (!point) {
      count.missed.push(`${d.page}: ${d.short}`)
      continue
    }
    left.delete(point)
    count.found++
    if (pageOf(point) === d.page) count.page++
    else count.elsewhere.push(`${d.short}: on "${pageOf(point)}", not on "${d.page}"`)
    if (isNear(point, d.second)) count.time++
  }
  for (const point of left) {
    const line = `${point.what} on "${pageOf(point)}": ${point.short || point.text} ("${point.quote.slice(0, 100)}")`
    if (meeting.discussed.some((t) => rests(point, t.quote))) count.talkedAbout.push(line)
    else count.madeUp.push(line)
  }
  return count
}

const jobs = Array.from({ length: times }, (_, run) => MEETINGS.map((meeting) => ({ run, meeting }))).flat()
const counted = await atOnce(6, jobs, ({ meeting }) => readOnce(meeting))
const expected = MEETINGS.reduce((n, m) => n + m.decisions.length, 0)

const runs = Array.from({ length: times }, (_, run) => {
  const of = counted.filter((_count, i) => jobs[i]!.run === run)
  const sum = (what: 'found' | 'page' | 'time' | 'refused') => of.reduce((n, c) => n + c[what], 0)
  const lines = (what: 'missed' | 'elsewhere' | 'madeUp' | 'talkedAbout') => of.flatMap((c) => c[what])
  return { found: sum('found'), page: sum('page'), time: sum('time'), refused: sum('refused'), missed: lines('missed'), elsewhere: lines('elsewhere'), madeUp: lines('madeUp'), talkedAbout: lines('talkedAbout') }
})
for (const [i, r] of runs.entries()) {
  console.log(`run ${i + 1}: ${r.found} of ${expected} found, ${r.page} on the right page, ${r.time} at the right time, ${r.madeUp.length} that nobody made, ${r.talkedAbout.length} only talked about, ${r.refused} left out by the reading`)
  if (values.show) for (const what of ['missed', 'elsewhere', 'madeUp', 'talkedAbout'] as const) for (const line of r[what]) console.log(`    ${what}: ${line}`)
}
const middle = (of: (r: (typeof runs)[number]) => number) => runs.map(of).sort((a, b) => a - b)[Math.floor((runs.length - 1) / 2)]!
console.log(`${model.model}: ${usage.inputTokens} tokens in, ${usage.outputTokens} out, US$${usage.costUsd.toFixed(4)}, US$${(usage.costUsd / times / MEETINGS.length).toFixed(4)} for a meeting`)
const isGood = middle((r) => r.found) >= 12 && middle((r) => r.page) >= 11 && middle((r) => r.time) >= 12 && middle((r) => r.madeUp.length) <= 1 && middle((r) => r.talkedAbout.length) <= 1
process.exit(isGood ? 0 : 1)
