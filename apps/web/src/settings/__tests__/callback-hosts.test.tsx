/**
 * DOR-2 (#2307): what the page of API tokens says of the hosts that hear of changes, of what was sent there, and of the workspaces of a service
 * token, with the English sentences. With the real API and a real receiver: `apps/web/e2e/api-threads.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { ApiTokenWorkspaces, CallbackHost, CALLBACK_PROBLEMS, PlatformApiError } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { HostCalls, HostPart } from '../pages/CallbackHostsCard'
import { answerOf, changeOf, hostProblem, type HostCall } from '../pages/callback-hosts-model'
import { notMine, tickedAtFirst, WorkspaceChoice } from '../pages/TokenWorkspacesDialog'

const NOW = Date.parse('2026-12-31T12:00:00.000Z')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const at = (seconds: number) => new Date(Date.parse('2026-12-31T10:04:40.000Z') + seconds * 1000).toISOString()
type Try = HostCall['tries'][number]
const tried = (seconds: number, status: number | null, problem: Try['problem'] = null): Try => ({ at: at(seconds), status, problem })
const call = (over: Partial<HostCall> = {}): HostCall => ({ id: id(1), threadId: id(2), at: at(0), from: 'starting', to: 'working', changed: ['state'], version: 2, state: 'taken', tries: [tried(0, 200)], nextTryAt: null, title: 'Fix the red test', ...over })
const host = (over: Partial<CallbackHost> = {}): CallbackHost => CallbackHost.parse({ id: id(9), host: 'ci.example.com', secretEnds: 'aB3=', oldSecretUntil: null, addedBy: { userId: id(5), name: 'Olivia Owner' }, addedAt: at(-3600), calls: [], ...over })
const said = (over: Partial<HostCall>) => answerOf(call(over), en, (iso) => iso.slice(11, 19))

describe('a change', () => {
  test('is the state before and the one after, or what else changed', () => {
    expect(changeOf(call())).toBe('starting → working')
    expect(changeOf(call({ from: 'working', to: 'needs_you', changed: ['state', 'question'] }))).toBe('working → needs_you')
    expect(changeOf(call({ from: 'working', to: 'working', changed: ['report', 'pullRequest'] }))).toBe('working: report, pullRequest')
  })

  test('says what the address answered, how often it was tried, and what comes next', () => {
    expect(said({})).toBe('200')
    expect(said({ tries: [tried(0, 500), tried(10, 200)] })).toBe('500, again after 10 s: 200')
    expect(said({ tries: [tried(0, 500), tried(10, 502), tried(40, 500), tried(100, 200)] })).toBe('500, 4 tries in 2 min: 200')
    expect(said({ tries: [tried(0, null, 'timeout'), tried(7200, 204)] })).toBe('no answer in 10 s, again after 2 h: 204')
    expect(said({ state: 'waiting', tries: [tried(0, 500)], nextTryAt: at(10) })).toBe('500, next try at 10:04:50')
    expect(said({ state: 'waiting', tries: [] })).toBe('Not sent yet')
    expect(said({ state: 'given_up', tries: [] })).toBe('Not sent: nobody may hear of this thread there any more')
    expect(said({ state: 'given_up', tries: [tried(0, 404)] })).toBe('404, given up after 1 try')
    expect(said({ state: 'given_up', tries: [tried(0, 404), tried(10, null, 'redirect')] })).toBe('a redirect, not followed, given up after 2 tries')
    for (const problem of CALLBACK_PROBLEMS) expect(said({ tries: [tried(0, null, problem)] })).not.toMatch(/web\.|undefined|null/)
  })

  test('stands in a table with its thread, the time of the day for today and the date for another day', () => {
    const html = render(<HostCalls host="ci.example.com" now={NOW} calls={[call({ title: '<b>Rounding</b>' }), call({ id: id(3), at: '2026-12-29T10:00:00.000Z', state: 'given_up', tries: [tried(0, 500)] })]} />)
    const text = textOf(html).replaceAll(/\s+/g, ' ')
    expect(text).toContain('When')
    expect(text).toContain('starting → working')
    expect(html).toContain('&lt;b&gt;Rounding&lt;/b&gt;')
    expect(text).toContain('Dec 29, 2026')
    expect(text).not.toContain('Dec 31, 2026')
    expect(textOf(render(<HostCalls host="x" now={NOW} calls={[]} />))).toContain('Nothing was sent there yet.')
  })
})

describe('a host', () => {
  const words = (one: CallbackHost) => textOf(render(<HostPart host={one} now={NOW} onRenew={() => {}} onRemove={() => {}} />)).replaceAll(/\s+/g, ' ')
  test('says who allowed it, the end of its secret, and until when the one of before signs too', () => {
    expect(words(host())).toContain('Changes sent to ci.example.com')
    expect(words(host())).toContain('Signed')
    expect(words(host())).toContain('Allowed by Olivia Owner on Dec 31, 2026. Its secret ends in aB3=.')
    expect(words(host())).not.toContain('of before')
    expect(words(host({ addedBy: null }))).toContain('Allowed on Dec 31, 2026.')
    expect(words(host({ oldSecretUntil: '2027-01-01T08:00:00.000Z' }))).toContain('The secret of before signs too until Jan 1, 2027')
  })

  test('that is refused says why, under the field where the field is wrong', () => {
    const refused = (code: string, status: number, details: unknown) => new PlatformApiError({ code: code as never, status, message: 'x', requestId: 'r', details: details as never })
    const problem = (error: unknown) => {
      const { key, values, field } = hostProblem(error, 'ci.example.com')
      return [en(key, values), field === true]
    }
    expect(problem(refused('conflict', 409, { reason: 'host_there' }))).toEqual(['ci.example.com is on the list already.', true])
    expect(problem(refused('conflict', 409, { reason: 'too_many_hosts' }))).toEqual(['You can allow at most 20 hosts. Remove one first.', true])
    expect(problem(refused('validation_failed', 400, [{ path: 'body.host', message: 'x' }]))).toEqual(['Enter a host that everybody on the internet reaches, for example ci.example.com.', true])
    expect(problem(refused('forbidden', 403, {}))[1]).toBe(false)
  })
})

describe('the workspaces of a service token', () => {
  const [shop, pay, old, gone] = [{ id: id(21), name: 'shop' }, { id: id(22), name: 'payments' }, { id: id(23), name: 'old' }, { id: id(24), name: 'gone' }]
  const answer = (over: Partial<ApiTokenWorkspaces> = {}): ApiTokenWorkspaces =>
    ApiTokenWorkspaces.parse({ workspaces: [{ ...shop, works: true }, { ...old, works: true }, { ...gone, works: false }], namedBy: { userId: id(5), name: 'Olivia Owner' }, namedAt: at(0), mine: [pay, shop], ...over })
  const words = (one: ApiTokenWorkspaces, me: string) => textOf(render(<WorkspaceChoice answer={one} me={me} ticked={tickedAtFirst(one)} busy={false} onTick={() => {}} />)).replaceAll(/\s+/g, ' ')

  test('the ones that the person works in are ticked; the others are named with the reason why they go', () => {
    expect(tickedAtFirst(answer())).toEqual([shop.id])
    expect(notMine(answer()).map((w) => w.name)).toEqual(['old', 'gone'])
    const text = words(answer(), id(5))
    expect(text).toContain('Chosen by Olivia Owner on Dec 31, 2026.')
    expect(text).not.toContain('with your rights instead')
    expect(text).toContain('old You do not work in it')
    expect(text).toContain('gone Whoever chose it does not work there any more')
  })

  test('whoever takes over from somebody else is told so, and one without a workspace what to do', () => {
    expect(words(answer(), id(6))).toContain('When you save, its threads work with your rights instead.')
    expect(words(answer({ workspaces: [], namedBy: null, namedAt: null, mine: [] }), id(6))).toBe('You work in no workspace yet. Make one, then choose it here.')
  })
})
