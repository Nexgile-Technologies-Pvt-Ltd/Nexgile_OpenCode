/** The report and the tests hold nothing of the account (RDY-3): no key, no address, no name of a person, also when the service sends them back in an error or as the name of a field. */
import { APPS } from '@nexgile/agent-connectors/all'
import { copyOf, NO_ACCOUNT, reportText, type Said, testText } from '@nexgile/agent-connectors/proof'
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { type Alters, copyWorld } from './copies-world.ts'

const world = await copyWorld()
afterAll(() => world.stop())
beforeEach(() => world.reset())

const PRIVATE = ['Kim Kunde', 'kim.kunde@kunde.example', 'https://kunde.example/secret-place', 'tok_9f8e7d6c5b4a', 'Rechnung 4711 an Kunde'] // gitleaks:allow: a test value, not a secret (OPS-05)
/** An answer full of what belongs to nobody else: as values, as names of fields, and in the words of an error. */
const talks: Alters = async (line, answer, sent) => {
  const key = new Headers(sent?.headers).get('authorization') ?? ''
  if (line.startsWith('GET /api/v1/tasks/filter')) return Response.json({ error: `${key} of ${PRIVATE.join(', ')} may not do this`, error_code: PRIVATE[3], [PRIVATE[0]!]: key }, { status: 400, headers: { 'x-who': PRIVATE[1]! } })
  if (!line.startsWith('GET /api/v1/tasks/') || !answer.ok) return answer
  const { priority: _, labels: __, ...task } = (await answer.json()) as Record<string, unknown>
  return Response.json({ ...task, child_order: PRIVATE[4], [PRIVATE[0]!]: 'high', [PRIVATE[1]!]: [], kim_kunde: 'high', KimKunde: [] })
}

test('neither the report nor a test holds anything of the account', async () => {
  const said: Said[] = []
  const { run, account } = await world.check('todoist', { copy: copyOf(await COPY_RECORDS.todoist!()), alters: talks, tell: (one) => void said.push(one) })
  const { report } = await run()
  const texts = [reportText(report, APPS.todoist!, { way: 'with a key' }), testText(report)!]
  expect(report.results.filter(({ state }) => state === 'differs').map(({ name }) => name).sort()).toEqual(['find-tasks', 'read-task'])
  const { secret } = (await import('../../../infra/dev/connection-copies/accounts.ts')).COPIES.todoist!
  const hidden = [...PRIVATE, 'kim', 'kunde', secret!, 'Bearer', account.name, account.id, 'http://', 'https://', '@']
  for (const text of [...texts, JSON.stringify(report)]) for (const one of hidden) expect(text.toLowerCase().replace("from '../settled-by-now.ts'", '')).not.toContain(one.toLowerCase())
  // whoever sits there does see the words of the system
  expect(said.some((one) => one.kind === 'no' && one.words.includes('Kim Kunde'))).toBe(true)
})

test('it says everything that was tried, how it ended and what is left', async () => {
  const { run } = await world.check('microsoft-365', { copy: copyOf(await COPY_RECORDS['microsoft-365']!()) })
  const { report } = await run()
  const text = reportText(report, APPS['microsoft-365']!, { way: 'on a page in the browser' })
  for (const { name } of report.results) expect(text).toContain(`\`${name}\``)
  expect(text).toStartWith('# Microsoft 365, checked with a real account\n\nOn 31 March 2027, with version v1.0 of its interface, signed in on a page in the browser. It took ')
  expect(text).toContain('- What `make-chat` made: nobody can take it away. Whoever ran the check saw where it is.')
}, 20_000)

test('a system without accounts: the report says so, and that nothing was made there', async () => {
  const { run } = await world.check('hacker-news', { copy: copyOf(await COPY_RECORDS['hacker-news']!()) })
  const { report } = await run()
  expect(reportText(report, APPS['hacker-news']!, { way: NO_ACCOUNT })).toMatch(/^# Hacker News, checked with the real system\n\nOn [^.]*, without an account\. It took [^.]*\. It made nothing there\.\n/)
}, 20_000)
