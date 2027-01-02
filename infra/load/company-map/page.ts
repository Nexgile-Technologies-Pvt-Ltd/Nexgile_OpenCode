/** The page that the walk over the company map writes (PRV-4): what was tried, the number, and whether it is good. One file, for every browser, light and dark. */
import { pageWith, part, safe, table, wide } from '../cowork/page-parts.ts'
import type { MapRun } from './walk.ts'

/** What a person waits beyond the time in which a source worked, for 95 of 100 questions over two sources. */
export const OVER_SOURCES_MOST_MS = 3_000
/** From the moment at which a source is back until it answers again. */
export const WORKS_MOST_MS = 30_000
/** How much more memory a program may have at the end than after the first quarter. */
export const GREW_MOST = 0.1

export interface Line { what: string; number: string; isOk: boolean }

const n = (value: number): string => value.toLocaleString('en-US')
const seconds = (ms: number): string => (ms < 1_000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 100) / 10} s`)

export function linesOf({ size, quiet, troubles, broken, leaks, planted, left, restored }: MapRun): Line[] {
  const grew = Math.max(0, ...Object.values(quiet.grew).map((share) => share ?? 0))
  return [
    { what: `${n(size.people)} people at once`, number: quiet.twoOver.count === 0 ? 'nobody asked over two sources' : `p95 ${seconds(quiet.two.p95)} over two sources, ${seconds(quiet.twoOver.p95)} of it not in a source`, isOk: quiet.twoOver.p95 < OVER_SOURCES_MOST_MS },
    { what: 'Questions without an answer, with nothing broken', number: `${n(quiet.without.length)} of ${n(quiet.asked)}`, isOk: quiet.without.length === 0 },
    { what: 'Answers that are not the known one', number: `${n(quiet.wrong.length)} of ${n(quiet.asked)}`, isOk: quiet.wrong.length === 0 },
    { what: `${n(size.schedules)} kept answers at the full hour`, number: quiet.clock.count === 0 ? 'none was due' : `95 of 100 within ${seconds(quiet.clock.p95)}`, isOk: quiet.clock.count > 0 },
    { what: `${n(size.drafts)} drafts at once`, number: `${n(quiet.drafts.ended)} done, ${n(quiet.drafts.failed)} failed`, isOk: quiet.drafts.failed === 0 },
    { what: `Memory after ${n(quiet.minutes)} minutes`, number: `${Object.entries(quiet.memoryMb).map(([name, mb]) => `${name} ${n(mb)} MB`).join(', ')}`, isOk: grew <= GREW_MOST },
    ...troubles.map(({ what, comparison, wrong }): Line => ({
      what, number: comparison.worksAfterMs === null ? 'does not answer again' : comparison.afterMs === null ? `${n(comparison.differences.reduce((sum, one) => sum + one.count, 0))} things are wrong` : `answers again after ${seconds(comparison.worksAfterMs)}`,
      isOk: comparison.worksAfterMs !== null && comparison.worksAfterMs < WORKS_MOST_MS && comparison.afterMs !== null && wrong.length === 0,
    })),
    ...(broken ? [{ what: 'Broken in the middle', number: `${n(broken.wrong.length)} half answers in ${n(broken.breaks)} breaks`, isOk: broken.wrong.length === 0 }] : []),
    { what: 'Answers to somebody of another organisation', number: n(leaks.length), isOk: leaks.length === 0 },
    { what: 'Rows of a source that were kept', number: n(planted.length), isOk: planted.length === 0 },
    { what: 'Left behind when nobody asks any more', number: n(left.reduce((sum, one) => sum + one.count, 0)), isOk: left.length === 0 },
    { what: 'Made anew out of its backup', number: `${n(restored.rows)} rows in ${n(restored.tables)} tables, ${n(restored.wrong.length)} things are not as before`, isOk: restored.rows > 0 && restored.wrong.length === 0 },
  ]
}

export function pageOf(run: MapRun, at: Date): string {
  const { quiet, troubles, broken } = run
  const good = `<table><tbody>${linesOf(run).map(({ what, number, isOk }) => `<tr><td>${safe(what)}</td><td class="number">${safe(number)}</td><td><span class="mark${isOk ? '' : ' bad'}">${isOk ? 'ok' : 'not good'}</span></td></tr>`).join('')}</tbody></table>`
  const wrong = [
    ...troubles.flatMap(({ what, comparison, wrong: answers }) => [...comparison.differences.map((one) => [what, one.what, n(one.count), one.example]), ...answers.map((one) => [what, 'a wrong answer', '1', one])]),
    ...[...quiet.without, ...quiet.wrong].map((one) => ['nothing broken', 'no answer, or a wrong one', '1', one]), ...(broken?.wrong ?? []).map((one) => ['one question broken', 'a wrong answer', '1', one]),
    ...run.left.map((one) => ['the end', one.what, n(one.count), one.example]), ...run.leaks.map((one) => ['any time', 'an answer to somebody of another organisation', '1', one]), ...run.planted.map((one) => ['the end', 'a row was kept', '1', one]),
    ...run.restored.wrong.map((one) => ['the backup', 'not as before', '1', one]),
  ]
  return pageWith('the company map under load', at, [
    wide('Under load', good),
    part('How long a person waits', table(['What', 'Asked', 'Half within', '95 of 100 within', 'The longest'], ([
      ['From one source', quiet.one], ['Over two sources', quiet.two], ['Over two, without the time of the sources', quiet.twoOver], ['The same, outside the half minute after a full hour', quiet.twoBetween], ['Over three sources', quiet.three], ['A number for a program', quiet.numbers], ['A kept answer, from its hour on', quiet.clock],
    ] as const).map(([what, { count, p50, p95, max }]) => [what, n(count), ...(count === 0 ? ['', '', ''] : [seconds(p50), seconds(p95), seconds(max)])]))),
    part('What each program used', table(['Program', 'Processors', 'The most memory', 'More at the end'], Object.entries(quiet.memoryMb).map(([name, mb]) => {
      const [grew, processors] = [quiet.grew[name] ?? null, quiet.processors[name] ?? null]
      return [name === 'closed' ? `the closed processes, ${n(quiet.closed)} at the most` : name, processors === null ? '' : String(processors), `${n(mb)} MB`, grew === null ? '' : `${Math.round(grew * 100)} %`]
    }))),
    part('Connections at the most', table(['To', 'Connections'], [['the five systems', n(quiet.connections.sources)], ['the database of the platform', n(quiet.connections.platform)]])),
    ...(broken ? [part('One question broken at a moment of chance', table(['What broke', 'Times', 'Answers', 'Sentences instead'], broken.by.filter(({ breaks }) => breaks > 0).map((one) => [one.what, n(one.breaks), n(one.answers), n(one.sentences)])))] : []),
    wide('What people read meanwhile', troubles.length === 0 ? '<p>This run broke nothing.</p>' : table(['What broke', 'Asked', 'Without an answer', 'What they read instead'],
      troubles.map(({ what, asked, without, sentences }) => [what, n(asked), n(without), sentences.slice(0, 3).map(({ said, count }) => `${n(count)} times ${said}`).join(' · ')]))),
    ...(wrong.length > 0 ? [wide('What is wrong', table(['After', 'What', 'Times', 'Such as'], wrong.slice(0, 100)))] : []),
  ])
}
