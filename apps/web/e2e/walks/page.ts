/** The page that a long walk writes: each step with its time and its goal, what was measured beside it, and what was left behind. */
import { pageWith, part, safe, table, wide } from '../../../../infra/load/cowork/page-parts.ts'
import { isLate, wrongIn, type WalkRound, type WalkStep, type WalkTry } from './steps.ts'

const time = (ms: number): string => (ms < 60_000 ? `${(ms / 1_000).toFixed(1)} s` : ms < 120_000 ? `${Math.round(ms / 1_000)} s` : `${Math.round(ms / 60_000)} min`)
const money = (usd: number): string => `US$${usd.toFixed(usd < 0.995 ? 3 : 2)}`
const mark = (text: string, isGood: boolean): string => `<span class="mark${isGood ? '' : ' bad'}">${safe(text)}</span>`

function row(rounds: readonly WalkRound[], name: string, hasCosts: boolean): string {
  const found = rounds.map(({ steps }) => steps.find(({ what }) => what === name))
  const { what, task, goalMs, leftOut } = found.find(Boolean)!
  const cell = (step: WalkStep | undefined) => (!step ? '' : step.ms === null ? mark('left out', false) : isLate(step) ? mark(time(step.ms), false) : time(step.ms))
  const costs = found.flatMap(step => step?.usd ?? [])
  const cost = hasCosts ? `<td class="number">${costs.length === 0 ? '' : money(Math.max(...costs))}</td>` : ''
  return `<tr><td>${safe(what)}${leftOut ? `<br><small>${safe(leftOut)}</small>` : ''}</td><td class="number">${safe(task)}</td>${found.map(step => `<td class="number">${cell(step)}</td>`).join('')}${cost}<td class="number">${goalMs === undefined ? '' : `under ${goalMs / 1_000} s`}</td></tr>`
}

/** What was tried beside the story, and the pictures (a file beside the page each). */
export interface Beside {
  tried?: readonly WalkTry[]
  pictures?: ReadonlyArray<{ what: string; file: string }>
}

export function walkPage(title: string, rounds: readonly WalkRound[], at: Date, { tried = [], pictures = [] }: Beside = {}): string {
  const roundNames = rounds.map(({ name }, i) => name ?? `Round ${i + 1}`)
  const names = [...new Set(rounds.flatMap(({ steps }) => steps.map(({ what }) => what)))]
  const hasCosts = rounds.some(({ steps }) => steps.some(({ usd }) => usd !== undefined))
  const head = ['Step', 'Task', ...(rounds.length === 1 ? ['Time'] : roundNames), ...(hasCosts ? ['Cost'] : []), 'Goal']
  const steps = `<div class="scroll"><table><thead><tr>${head.map(one => `<th scope="col">${one}</th>`).join('')}</tr></thead><tbody>${names.map(name => row(rounds, name, hasCosts)).join('')}</tbody></table></div>`
  const left = rounds.at(-1)?.left
  const counts = left ? Object.entries(left).map(([what, found]) => `${found.length} ${what}`).join(', ') : 'nobody counted'
  const isClean = rounds.every(round => round.left && Object.values(round.left).every(found => found.length === 0))
  const facts = [...new Set(rounds.flatMap(round => round.facts.map(({ what }) => what)))].map(name => [name, ...rounds.map(round => round.facts.find(({ what }) => what === name)?.number ?? '')])
  const wrong = wrongIn(rounds, tried)
  const good = tried.filter(one => one.wrong === undefined).length
  return pageWith(title.toLowerCase(), at, [
    wide(title, `${steps}<p>${mark(isClean ? 'Nothing is left behind' : 'Left behind', isClean)} ${safe(counts)}</p>`),
    ...(tried.length ? [part(`Also with trouble: ${good} of ${tried.length}`, `<div class="scroll"><table><tbody>${tried.map(({ what, task, ms, wrong: why }) => `<tr><td>${safe(what)}</td><td class="number">${safe(task)}</td><td class="number">${time(ms)}</td><td>${mark(why === undefined ? 'ok' : 'not ok', why === undefined)}</td></tr>`).join('')}</tbody></table></div>`)] : []),
    ...(facts.length ? [part('What was measured beside it', table(['What', ...roundNames], facts))] : []),
    ...(wrong.length ? [part('What is not as it should be', table(['What'], wrong.map(one => [one])))] : []),
    ...pictures.map(({ what, file }) => part(what, `<img src="${safe(file)}" alt="${safe(what)}" style="max-width:100%;border:1px solid var(--line);border-radius:8px">`)),
  ])
}
