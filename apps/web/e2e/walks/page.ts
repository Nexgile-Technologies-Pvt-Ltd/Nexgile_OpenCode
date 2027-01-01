/** The page that a long walk writes: each step with its time and its goal, what was measured beside it, and what was left behind. */
import { pageWith, part, safe, table, wide } from '../../../../infra/load/cowork/page.ts'
import { isLate, wrongIn, type WalkRound, type WalkStep } from './steps.ts'

const time = (ms: number): string => (ms < 60_000 ? `${(ms / 1_000).toFixed(1)} s` : ms < 120_000 ? `${Math.round(ms / 1_000)} s` : `${Math.round(ms / 60_000)} min`)
const mark = (text: string, isGood: boolean): string => `<span class="mark${isGood ? '' : ' bad'}">${safe(text)}</span>`

function row(rounds: readonly WalkRound[], name: string): string {
  const found = rounds.map(({ steps }) => steps.find(({ what }) => what === name))
  const { what, task, goalMs, leftOut } = found.find(Boolean)!
  const cell = (step: WalkStep | undefined) => (!step ? '' : step.ms === null ? mark('left out', false) : isLate(step) ? mark(time(step.ms), false) : time(step.ms))
  return `<tr><td>${safe(what)}${leftOut ? `<br><small>${safe(leftOut)}</small>` : ''}</td><td>${safe(task)}</td>${found.map(step => `<td class="number">${cell(step)}</td>`).join('')}<td class="number">${goalMs === undefined ? '' : `under ${goalMs / 1_000} s`}</td></tr>`
}

export function walkPage(title: string, rounds: readonly WalkRound[], at: Date): string {
  const names = [...new Set(rounds.flatMap(({ steps }) => steps.map(({ what }) => what)))]
  const head = ['Step', 'Task', ...(rounds.length === 1 ? ['Time'] : rounds.map((_, i) => `Round ${i + 1}`)), 'Goal']
  const steps = `<div class="scroll"><table><thead><tr>${head.map(one => `<th scope="col">${one}</th>`).join('')}</tr></thead><tbody>${names.map(name => row(rounds, name)).join('')}</tbody></table></div>`
  const left = rounds.at(-1)?.left
  const counts = left ? Object.entries(left).map(([what, found]) => `${found.length} ${what}`).join(', ') : 'nobody counted'
  const isClean = rounds.every(round => round.left && Object.values(round.left).every(found => found.length === 0))
  const facts = [...new Set(rounds.flatMap(round => round.facts.map(({ what }) => what)))].map(name => [name, ...rounds.map(round => round.facts.find(({ what }) => what === name)?.number ?? '')])
  const wrong = wrongIn(rounds)
  return pageWith(title.toLowerCase(), at, [
    wide(title, `${steps}<p>${mark(isClean ? 'Nothing is left behind' : 'Left behind', isClean)} ${safe(counts)}</p>`),
    ...(facts.length ? [part('Memory and disk', table(['What', ...rounds.map((_, i) => `Round ${i + 1}`)], facts))] : []),
    ...(wrong.length ? [part('What is not as it should be', table(['What'], wrong.map(one => [one])))] : []),
  ])
}
