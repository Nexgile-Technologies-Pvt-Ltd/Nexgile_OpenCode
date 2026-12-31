#!/usr/bin/env bun
/**
 * SOU-4: how long it takes from the file of a meeting to everything that its decisions need, and what is found, with a real model that
 * thinks as much as asked (README.md). The parts, the prompts, the groups of decisions and the reading of the answers are those of the
 * product; only the queue and the database are left out.
 *
 *   DEEPSEEK_API_KEY=... bun apps/platform-api/bench/meetings/depth.ts --pages <folder of an export of specs:depth new> --thinking points=low,cases=low
 *
 *   --meeting <file.vtt>   the meeting (the made-up one of docs/test-scenarios/depth/invoice)
 *   --show                 prints what was found
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { convertTranscript } from '@nexgile/file-readers/transcript'
import { buildMeetingCasesPrompt, MEETING_CASES, parseMeetingCases, passagesAround, type MeetingDecision } from '@nexgile/spec-model/meeting-cases'
import { buildMeetingPointsPrompt, isDecision, meetingParts, parseMeetingPoints, type MeetingPassage, type MeetingPoint } from '@nexgile/spec-model/meeting-points'
import { casesOf } from '@nexgile/spec-model/requirement-cases'
import { chunkMarkdown } from '../../src/knowledge/chunker.ts'
import { piecesOf } from '../../src/knowledge/text.ts'
import { batchesOf } from '../../src/specs/meetings/cases.ts'
import { statementsOf } from '../../src/specs/meetings/edits.ts'
import { askModel, atOnce, type ModelOptions } from '../old-systems/model.ts'

const ROOT = join(import.meta.dir, '../../../..')
const { values } = parseArgs({
  options: {
    pages: { type: 'string' },
    meeting: { type: 'string', default: join(ROOT, 'docs/test-scenarios/depth/invoice/meeting-10-december.vtt') },
    model: { type: 'string', default: 'deepseek-flash' },
    address: { type: 'string', default: 'https://api.deepseek.com/v1' },
    key: { type: 'string', default: 'DEEPSEEK_API_KEY' },
    prices: { type: 'string', default: '0.3,1.2' },
    /** How much the model of each step thinks: `off`, `low` or `high`. */
    thinking: { type: 'string', default: 'points=off,cases=off' },
    /** Jobs of one organisation at the same time. */
    'at-once': { type: 'string', default: '3' },
    show: { type: 'boolean', default: false },
  },
})
const key = process.env[values.key]
if (!key || !values.pages) {
  console.error('Say --pages <folder>, and set the key of the model. Only a key of your own counts, never one of a customer.')
  process.exit(2)
}

type Step = 'points' | 'cases'
const thinking = Object.fromEntries(values.thinking.split(',').map((x) => x.split('='))) as Record<Step, string>
const [input = 0, output = 0] = values.prices.split(',').map(Number)
const optionsOf = (step: Step): ModelOptions => ({
  model: values.model,
  kind: 'openai-compatible',
  address: values.address,
  key,
  prices: [input, output],
  keep: null,
  maxTokens: 128_000,
  extra: thinking[step] === 'off' ? { thinking: { type: 'disabled' } } : { thinking: { type: 'enabled' }, reasoning_effort: thinking[step] },
})
const spent = { usd: 0, output: 0 }
const began = performance.now()
const seconds = () => Math.round((performance.now() - began) / 1_000)
async function ask(step: Step, prompt: string): Promise<string> {
  const from = seconds()
  const a = await askModel(optionsOf(step), prompt)
  spent.usd += a.costUsd
  spent.output += a.outputTokens
  console.log(`  ${step}: ${prompt.length} characters asked, ${a.outputTokens} tokens out for ${a.text.length} characters, second ${from} to ${seconds()}`)
  return a.text
}

const exported = JSON.parse(readFileSync(join(values.pages, 'export.json'), 'utf8')) as { pages: Array<{ name: string; kind: string; file: string }> }
const pages = exported.pages.filter((p) => p.kind === 'feature' || p.kind === 'requirements').map((p) => ({ title: p.name, folder: [], statements: statementsOf(readFileSync(join(values.pages!, p.file), 'utf8'), p.kind) }))
const passages: MeetingPassage[] = piecesOf(chunkMarkdown(convertTranscript(readFileSync(values.meeting, 'utf8'), 'text/vtt')))

const { parts } = meetingParts(passages)
let points: MeetingPoint[] = []
const isBack = new Set<MeetingPoint>()
for (const [i, part] of parts.entries()) {
  const before = points.filter((p) => !isBack.has(p))
  const about = { passages: part, pages, phases: [], before: before.map((p) => ({ what: p.what, short: p.short, page: p.title ?? (p.page === null ? null : pages[p.page]!.title) })) }
  const read = parseMeetingPoints(await ask('points', buildMeetingPointsPrompt({ ...about, name: 'Meeting', part: i + 1, parts: parts.length, folders: [], language: 'English', tools: null, inDepth: true })), about)
  if (!read) throw new Error('The answer cannot be read')
  for (const n of read.back) isBack.add(before[n]!)
  points = [...points, ...read.points]
  console.log(`  part ${i + 1} of ${parts.length}: ${read.points.length} points, ${read.back.length} taken back, ${read.refused} left out`)
}
const readIn = seconds()

const list = casesOf(null).filter((c) => c.on)
const decisions = points.filter((p) => isDecision(p.what) && !isBack.has(p) && (p.text !== '' || p.what === 'page' || p.what === 'remove'))
const wordsOf = (p: MeetingPoint): MeetingDecision => {
  const was = p.page === null || p.what === 'add' ? null : (pages[p.page]!.statements.find((s) => s.id === p.at)?.text ?? null)
  return { what: p.what, page: p.page, at: p.at, title: p.title ?? p.short, was, text: p.what === 'remove' ? (was ?? '') : p.text, quote: p.quote }
}
const batches = batchesOf(decisions.map((p) => ({ p, quote: p.quote, documentId: p.page === null ? null : String(p.page), title: p.title })))
const found = await atOnce(Number(values['at-once']), batches, async (batch) => {
  const around = passagesAround(passages, batch.map(({ p }) => passages.findIndex((x) => x.text.includes(p.quote.slice(0, 40)))))
  const about = {
    passages: around.passages,
    decisions: batch.map(({ p }) => wordsOf(p)),
    others: decisions.filter((d) => !batch.some(({ p }) => p === d)).map((d) => ({ short: d.text || d.short, page: d.title ?? (d.page === null ? null : pages[d.page]!.title) })),
    pages: pages.slice(0, MEETING_CASES.decisions + MEETING_CASES.pages),
    cases: list,
  }
  const answers = parseMeetingCases(await ask('cases', buildMeetingCasesPrompt({ ...about, name: 'Meeting', isWhole: around.isWhole, language: 'English', tools: null })), about)
  return batch.map(({ p }, i) => ({ p, answer: answers?.[i] ?? null }))
})
const all = found.flat()
const count = (of: (a: NonNullable<(typeof all)[number]['answer']>) => number) => all.reduce((n, { answer }) => n + (answer ? of(answer) : 0), 0)
if (values.show) {
  for (const p of points) console.log(`${isBack.has(p) ? '(taken back) ' : ''}${p.what} ${p.page === null ? (p.title ?? '-') : pages[p.page]!.title} ${p.at ?? ''}: ${p.text || p.short} ["${p.quote.slice(0, 100)}"]`)
  for (const { p, answer } of all) {
    console.log(`\n== ${p.text || p.short}${answer ? '' : ' NO ANSWER'}`)
    for (const c of answer?.criteria ?? []) console.log(`  ${c.what} ${c.at ?? ''} (${c.case}): ${c.text} ["${c.quote.slice(0, 100)}"]`)
    for (const q of answer?.questions ?? []) console.log(`  ? (${q.case}) ${q.text}\n${q.answers.map((a) => `      ${a.answer}: ${a.text}`).join('\n')}`)
  }
}
console.log(
  `${values.thinking}: ${points.length} points, ${decisions.length} decisions in ${readIn} s; ${count((a) => a.criteria.length)} criteria and ${count((a) => a.questions.length)} questions, ${count((a) => a.refused)} left out, ${all.filter((x) => !x.answer).length} without an answer, all in ${seconds()} s; ${spent.output} tokens out, US$${spent.usd.toFixed(3)}`,
)
