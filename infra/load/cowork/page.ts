/** The page that the walk with many at once writes (LST-4): what was tried, the number, and whether it is good. One file, for every browser, light and dark. */
import type { CoworkRun, Step } from './walk.ts'

const WORDS: Record<Step['part'], string> = { all: 'everything', people: 'people', messages: 'messages', threads: 'threads', pullRequests: 'pull requests', previews: 'previews', waitingCalls: 'calls that wait' }

export interface Line { what: string; number: string; isOk: boolean }

const n = (value: number): string => value.toLocaleString('en-US')
const seconds = (ms: number): string => (ms < 1_000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 100) / 10} s`)

/** Answers with 5xx without trouble: under one in a thousand. */
export const FAILED_MOST = 0.001
/** 95 of 100 answers within a second. */
export const P95_MOST_MS = 1_000
/** One that is over makes room for the next: there are always a few on the way. */
const AT_WORK_LEAST = 0.9

export function linesOf({ size, quiet, troubles, leaks, answersRead }: CoworkRun): Line[] {
  const { comparison } = quiet
  const count = (kind: string) => comparison.differences.filter(one => one.kind === kind).reduce((sum, one) => sum + one.count, 0)
  const memory = Math.max(...Object.values(quiet.programs).map(({ memoryMb }) => memoryMb ?? 0))
  return [
    { what: `${n(size.people)} people signed in`, number: `p95 ${n(quiet.large.p95)} ms`, isOk: quiet.large.p95 <= P95_MOST_MS },
    { what: 'The organisations beside the large one', number: `p95 ${n(quiet.neighbours.p95)} ms`, isOk: quiet.neighbours.p95 <= P95_MOST_MS },
    { what: `${n(size.threads)} threads${size.real > 0 ? `, and those of ${n(size.real)} real workspaces` : ''}`, number: `${n(quiet.threadsAtWork)} at work, ${n(memory)} MB`, isOk: comparison.afterMs !== null && quiet.threadsAtWork >= size.threads * AT_WORK_LEAST },
    { what: `${n(size.messagesPerSecond)} messages a second`, number: `${count('lost')} lost, ${count('doubled')} double`, isOk: count('lost') + count('doubled') === 0 },
    { what: `${n(size.pullRequestsPerHour)} pull requests an hour`, number: `${n(comparison.looked.pullRequests)} with a review`, isOk: comparison.differences.every(({ what }) => !/review|pull request/.test(what)) },
    { what: 'Answers with an error', number: `${n(quiet.failed)} of ${n(quiet.requests)}`, isOk: quiet.failed / Math.max(1, quiet.requests) < FAILED_MOST },
    { what: 'Answers with words of another organisation', number: `${leaks.length} of ${n(answersRead)}`, isOk: leaks.length === 0 },
    ...troubles.map(({ what, comparison: after, hung }): Line => ({
      what, number: after.afterMs === null ? `${after.differences.reduce((sum, one) => sum + one.count, 0)} things are wrong` : hung > 0 ? `${hung} requests hung` : `goes on after ${seconds(after.afterMs)}`, isOk: after.afterMs !== null && hung === 0,
    })),
  ]
}

export const safe = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export const table = (head: readonly string[], rows: ReadonlyArray<readonly string[]>): string =>
  `<div class="scroll"><table><thead><tr>${head.map(one => `<th scope="col">${safe(one)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${safe(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
export const part = (title: string, body: string): string => `<section><h2>${safe(title)}</h2>${body}</section>`

const wide = (title: string, body: string): string => part(title, body).replace('<section>', '<section class="wide">')

export const STYLE = `
:root{color-scheme:light dark;--page:light-dark(#eef2f3,#101415);--card:light-dark(#fff,#181d1f);--line:light-dark(#dfe5e7,#2b3336);--text:light-dark(#14191b,#e9eef0);--quiet:light-dark(#566165,#a3afb3);
--good:light-dark(#0b6b4a,#7fd6b1);--good-back:light-dark(#e3f5ec,#143528);--bad:light-dark(#9a4a00,#ffc48a);--bad-back:light-dark(#fdeedd,#3b2512)}
*{box-sizing:border-box}body{margin:0;padding:28px;background:var(--page);color:var(--text);font:15px/1.5 system-ui,sans-serif}header{display:flex;flex-wrap:wrap;gap:4px 24px;align-items:baseline;justify-content:space-between;margin:0 0 16px}
h1{font-size:26px;margin:0}header p{margin:0;color:var(--quiet)}main{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));align-items:start}
section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;min-width:0}h2{font-size:18px;margin:0 0 8px}.wide{grid-column:1/-1}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th{text-align:left;font-weight:500;color:var(--quiet);font-size:13px}th,td{padding:9px 10px 9px 0;border-bottom:1px solid var(--line);vertical-align:top}tr:last-child td{border-bottom:0}
.number{white-space:nowrap;font-variant-numeric:tabular-nums}.mark{display:inline-block;padding:1px 11px;border-radius:99px;font-size:13px;font-weight:600;background:var(--good-back);color:var(--good)}.mark.bad{background:var(--bad-back);color:var(--bad)}p{margin:6px 0;color:var(--quiet)}`

export function pageOf(run: CoworkRun, at: Date): string {
  const lines = linesOf(run)
  const many = `<table><tbody>${lines.map(({ what, number, isOk }) => `<tr><td>${safe(what)}</td><td class="number">${safe(number)}</td><td><span class="mark${isOk ? '' : ' bad'}">${isOk ? 'ok' : 'not ok'}</span></td></tr>`).join('')}</tbody></table>`
  const wrong = run.troubles.flatMap(({ what, comparison }) => comparison.differences.map(one => [what, one.kind, one.what, n(one.count), one.example]))
  const processorsOf = ({ database = 0, machine = 0, ...platform }: Record<string, number>) => [Object.values(platform).reduce((sum, one) => sum + one, 0), database, machine].map(one => (Math.round(one * 10) / 10).toFixed(1)).join(', ')
  const share = (step: Step) => `${(step.failedShare * 100).toFixed(2)} %`
  const parts = [
    part('Many at once', many),
    wide('More and more', run.steps.length === 0 ? '<p>This run made no steps.</p>' : table(['Part', 'Load', 'Requests a second', '95 of 100 within', 'Failed', 'Message to its run', 'Thread at work', 'Review begins', 'Processors: platform, database, whole machine', 'Waited for the database', 'What gave way'], run.steps.map(step => [
      WORDS[step.part], `${step.factor} times`, n(step.requestsPerSecond), `${n(step.p95)} ms`, share(step), seconds(step.toTheRunP95), seconds(step.toWorkP95), seconds(step.toReviewP95), processorsOf(step.processors), n(step.waited), step.gaveWay ?? 'nothing',
    ]))),
    part('What each program used', table(['Program', 'Processors', 'Memory'], Object.entries(run.quiet.programs).map(([name, one]) => [name, String(one.processors), one.memoryMb === null ? '' : `${n(one.memoryMb)} MB`]))),
    part('Alarms', run.alarms.length === 0 ? '<p>None rang.</p>' : table(['Alarm', 'State', 'For'], run.alarms.map(one => [one.name, one.state === 'firing' ? `rang (${one.severity})` : 'watched, and did not ring', seconds(one.to - one.from)]))),
    part('Limits that were met, and what they say', run.limits.length === 0 ? '<p>None.</p>' : table(['Times', 'Sentence'], run.limits.map(({ sentence, count }) => [n(count), sentence]))),
    part('Tables that were read as a whole', run.fullTables.length === 0 ? '<p>None.</p>' : table(['Table', 'Times', 'Rows it has', 'Question'], run.fullTables.map(one => [one.table, n(one.times), n(one.size), one.question ?? '']))),
    ...(wrong.length ? [part('What is wrong', table(['After', 'Kind', 'What', 'Times', 'Such as'], wrong))] : []),
  ]
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The long walks: many at once</title><style>${STYLE}</style></head><body>
<header><h1>The long walks</h1><p>page that the test program writes, run of ${safe(at.toISOString().slice(0, 16).replace('T', ', '))} UTC</p></header><main>${parts.join('\n')}</main></body></html>\n`
}
