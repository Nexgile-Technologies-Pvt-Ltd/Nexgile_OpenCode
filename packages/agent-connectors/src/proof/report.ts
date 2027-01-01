/**
 * What a check found, as a file for an issue, and the small test for each difference (RDY-3, docs/agents/check-a-connection.md). Neither holds anything of
 * the account: names of actions and fields, kinds of values, codes and times. What is left over there is named, and its address stays on the screen.
 */
import { type Checked, type CheckReport, type CheckState, countsOf, type Difference, sayDifference, WHYS } from './results.ts'

export const STATE_WORDS: Readonly<Record<CheckState, string>> = { works: 'works', refused: 'refused, and right so', differs: 'differs from our copy', not_tried: 'not tried' }
const KIND_WORDS: Readonly<Record<Checked['kind'], string>> = { account: 'sign-in', action: 'action', start: 'start', choice: 'list to choose from', fields: 'own fields', channel: 'channel' }

/** How a check signs in to a system that knows no accounts, such as arXiv. */
export const NO_ACCOUNT = 'without an account'

/** `way`: how the check signed in, such as "with a key". `isMadeUp`: it was no real account. */
export function reportText(report: CheckReport, app: { name: string }, { way, isMadeUp = false }: { way: string; isMadeUp?: boolean }): string {
  const { results, isWhole, isStopped, left, made, takenAway, version, day, ms } = report
  const counts = countsOf(results)
  const of = (state: CheckState) => results.filter((one) => one.state === state)
  const lines = [
    `# ${app.name}, checked with ${isMadeUp ? 'a made-up copy' : way === NO_ACCOUNT ? 'the real system' : 'a real account'}`, '', ...(isMadeUp ? ['It says nothing about the real system.', ''] : []),
    `On ${sayDay(day)}${version === null ? '' : `, with version ${version} of its interface`}, ${way === NO_ACCOUNT ? way : `signed in ${way}`}. It took ${sayLength(ms)}. ${!isWhole ? 'Only what reads was tried.' : made === 0 ? 'It made nothing there.' : 'What changes something was tried too, on things that the check had made itself.'}${isStopped ? ' **Somebody stopped it before its end.**' : ''}`, '',
    `**${counts.works} work, ${counts.refused} refused and right so, ${counts.differs} differ from our copy, ${counts.not_tried} not tried.**`, '',
  ]
  const part = (title: string, some: readonly Checked[], said: (one: Checked) => string[]) => {
    if (some.length > 0) lines.push(`## ${title}`, '', ...some.flatMap(said), '')
  }
  part('Differs from our copy', of('differs'), (one) => one.differences.map((difference) => `- \`${one.name}\`${difference.line === null ? '' : ` (\`${difference.line}\`)`}: ${sayDifference(difference)}`))
  part('Refused, and right so', of('refused'), (one) => [`- \`${one.name}\`: ${sayWhy(one)}`])
  part('Not tried', of('not_tried'), (one) => [`- \`${one.name}\`: ${sayWhy(one)}`])
  lines.push('## Everything', '', '| What | | Result | Slowest answer |', '|---|---|---|---|')
  for (const { kind, name, state, ms: took, isOnlyAsked } of results) lines.push(`| \`${name}\` | ${KIND_WORDS[kind]} | ${STATE_WORDS[state]}${isOnlyAsked ? ', and nothing came that it could tell' : ''} | ${took === null ? '' : sayMs(took)} |`)
  lines.push('', '## What is left over there', '', made === 0 ? 'The check made nothing.' : `The check made ${made} ${made === 1 ? 'thing' : 'things'} and took ${takenAway} away again.${left.length === 0 ? ' Nothing is left.' : ''}`)
  if (left.length > 0) lines.push('', ...left.map(({ action, isForGood }) => `- What \`${action}\` made: ${isForGood ? 'nobody can take it away' : 'it could not be taken away'}. Whoever ran the check saw where it is.`))
  return `${lines.join('\n')}\n`
}

export const sayWhy = ({ why, about }: Pick<Checked, 'why' | 'about'>): string => (why === null ? '' : `${WHYS[why]}${about === null ? '' : ` (${about})`}`)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export function sayDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return `${date} ${MONTHS[month - 1]} ${year}`
}
export const sayMs = (ms: number): string => (ms < 1_000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 100) / 10} s`)
export function sayLength(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))
  const [minutes, rest] = [Math.floor(seconds / 60), seconds % 60]
  const say = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
  return [...(minutes > 0 ? [say(minutes, 'minute')] : []), ...(rest > 0 ? [say(rest, 'second')] : [])].join(' and ')
}

/** Each difference with the action that it is about, in the order of the report. */
export const differencesOf = ({ results }: Pick<CheckReport, 'results'>): Array<{ name: string; difference: Difference }> => results.flatMap(({ name, differences }) => differences.map((difference) => ({ name, difference })))

/** One test for each difference. All of them are red until our copy answers as the system does. Null: there is none. */
export function testText(report: CheckReport): string | null {
  const all = differencesOf(report)
  if (all.length === 0) return null
  const said = all.map(({ name, difference }) => `  // ${sayDifference(difference)}\n  ${JSON.stringify({ name, ...difference })},`)
  return `/**
 * In this a real account was not as our made-up copy, on ${sayDay(report.day)}: \`bun run connection:prove ${report.system}\`. Each test is red until the copy or the description
 * says the same, or \`known.ts\` says why it may stay so (docs/agents/check-a-connection.md).
 */
import { settledByNow } from '../settled-by-now.ts'

settledByNow('${report.system}', [
${said.join('\n')}
])
`
}
