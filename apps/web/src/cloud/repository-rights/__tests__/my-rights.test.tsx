/** CTL-5: what a person reads about the repositories that they may not read: one reading for all pages, and why a door is closed. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, REPOSITORY_RIGHTS_PROBLEMS, type MyRepositoryRights } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { render, textOf } from '../../../specs/__tests__/fixtures'
import { ClosedReason, WHY_KEYS } from '../ClosedForYou'
import { showsNote } from '../RightsNote'
import { closedOf, closedWorkspaceOf, FRESH_MS, helpsToLink, MyRights, outcomeOf } from '../my-rights'

const words = en as Record<string, string>
const AT = { provider: 'gitlab', baseUrl: 'https://gitlab.example', host: 'gitlab.example' } as const
const ANSWER: MyRepositoryRights = { by: 'person', places: [{ why: 'not_linked', ...AT }], workspaces: [{ id: '01890000-0000-7000-8000-000000000001', name: 'Shop', closed: { why: 'not_linked', ...AT } }] }

function store(answers: Array<MyRepositoryRights | Error>) {
  const calls: string[] = []
  const clock = { now: 1_000 }
  const client = {
    call: async (id: string, input: unknown) => {
      calls.push(`${id} ${JSON.stringify(input)}`)
      const next = answers.shift() ?? ANSWER
      if (next instanceof Error) throw next
      return next
    },
  }
  return { rights: new MyRights(client as never, 'o1', () => clock.now), calls, clock }
}
const failure = (status: number, code: string, details?: unknown, retryAfterSeconds?: number) =>
  new PlatformApiError({ status, code, message: code, details: details as never, requestId: status === 0 ? null : 'r', retryAfterSeconds, method: 'POST', url: '/x' } as never)
const MINE = 'repositoryRights.mine {"params":{"orgId":"o1"}}'
const LOOK = 'repositoryRights.look {"params":{"orgId":"o1"}}'

describe('one reading for all pages', () => {
  test('two pages at once ask once, the next one a minute later asks again', async () => {
    const { rights, calls, clock } = store([])
    let heard = 0
    const stop = rights.subscribe(() => { heard++ })
    rights.subscribe(() => {})
    await rights.read()
    expect([calls, heard, rights.getSnapshot()]).toEqual([[MINE], 1, { rights: ANSWER }])
    clock.now += FRESH_MS - 1
    await rights.read()
    expect(calls).toHaveLength(1)
    clock.now += 1
    stop()
    await rights.read()
    expect([calls.length, heard]).toEqual([2, 1])
  })

  test('a door that closed a moment ago is asked for although the last answer is new', async () => {
    const { rights, calls } = store([{ ...ANSWER, workspaces: [] }])
    await rights.read()
    expect((await rights.read(true))!.rights).toEqual(ANSWER)
    expect(calls).toEqual([MINE, MINE])
  })

  test('a door that closed while the answer was on its way is asked for once more after it, once for all who ask (#2493)', async () => {
    const { rights, calls } = store([{ ...ANSWER, workspaces: [] }])
    const before = rights.read()
    const sure = [rights.read(true), rights.read(true)]
    expect(calls).toEqual([MINE])
    expect((await before)!.rights!).toMatchObject({ workspaces: [] })
    expect((await Promise.all(sure)).map((r) => r!.rights)).toEqual([ANSWER, ANSWER])
    expect(calls).toEqual([MINE, MINE])
  })

  test('Look again has the hosts asked, after a reading that is under way', async () => {
    const { rights, calls } = store([])
    void rights.read()
    const looked = rights.look()
    expect(calls, 'the older answer would come after the newer one and take its place').toEqual([MINE])
    await looked
    expect(calls).toEqual([MINE, LOOK])
  })

  test('without an answer nothing is known, and what was known stays on the page', async () => {
    const away = failure(0, 'network')
    const { rights } = store([away, ANSWER, away, ANSWER])
    expect(await rights.read()).toEqual({ rights: null, failed: true })
    expect(await rights.read()).toEqual({ rights: ANSWER })
    expect(await rights.look(), 'whoever pressed Look again reads that nobody answered, not that it was asked').toEqual({ rights: null, failed: true, why: { key: 'cloud.common.offline' } })
    expect(rights.getSnapshot()).toEqual({ rights: ANSWER })
    expect(await rights.look()).toEqual({ rights: ANSWER })
  })

  test('whoever pressed Look again reads why nobody looked: only without a line is it the connection', async () => {
    const said = async (error: Error) => outcomeOf(await store([error]).rights.look(), 'cloud.rights.stillClosed')
    expect(await said(failure(0, 'timeout'))).toEqual({ key: 'cloud.common.offline' })
    expect(await said(failure(429, 'rate_limited', undefined, 12))).toEqual({ key: 'web.common.rateLimited', values: { seconds: 12 } })
    expect(await said(failure(503, 'unavailable'))).toEqual({ key: 'cloud.errors.unavailable' })
    expect(await said(failure(403, 'feature_disabled'))).toEqual({ key: 'web.flags.disabled' })
    expect(await said(failure(500, 'internal'))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'r' } })
    expect(outcomeOf(await store([]).rights.look(), 'cloud.rights.stillClosed')).toEqual({ key: 'cloud.rights.stillClosed' })
  })
})

test('the note stands beside every choice, and beside a list only when a Git server says nothing, or after Look again', () => {
  const silent = ANSWER
  const answered = { ...ANSWER, places: [] }
  expect([showsNote(null, false, true), showsNote(answered, false, false), showsNote(silent, false, false)]).toEqual([false, true, true])
  expect([showsNote(answered, true, false), showsNote(silent, true, false), showsNote(answered, true, true)]).toEqual([false, true, true])
})

describe('why a door is closed', () => {
  const refusal = (details: unknown) => new PlatformApiError({ status: 403, code: 'forbidden', message: 'closed', details: details as never, requestId: 'r', method: 'GET', url: '/x' } as never)

  test('its refusal says it, and no other refusal does', () => {
    expect(closedOf(refusal({ reason: 'repository_rights', closed: { why: 'away', ...AT } }))).toEqual({ why: 'away', ...AT })
    for (const other of [{ reason: 'repository_rights' }, { reason: 'repository_rights', closed: { why: 'else', ...AT } }, { reason: 'org_viewer', closed: { why: 'away', ...AT } }, undefined]) expect(closedOf(refusal(other))).toBeNull()
    expect(closedOf(new Error('network'))).toBeNull()
  })

  test('the workspace of their own chats is named by the refusal, and by no other one', () => {
    const closed = { why: 'no_access', ...AT }
    expect(closedWorkspaceOf(refusal({ reason: 'repository_rights', closed, workspaceId: 'w1' }))).toBe('w1')
    for (const other of [{ reason: 'repository_rights', closed }, { reason: 'repository_rights', closed, workspaceId: 7 }, { reason: 'org_viewer', workspaceId: 'w1' }]) expect(closedWorkspaceOf(refusal(other))).toBeNull()
  })

  const shown = (why: (typeof REPOSITORY_RIGHTS_PROBLEMS)[number], ownerHelps = true) =>
    render(createElement(ClosedReason, { closed: { why, ...AT }, ownerHelps, isLooking: false, onLook: () => {} }))

  test('each reason has words with the name of the server, and a link to the accounts where that helps', () => {
    for (const why of REPOSITORY_RIGHTS_PROBLEMS) {
      const html = shown(why)
      expect(textOf(html), why).toContain(words[WHY_KEYS[why]]!.replaceAll('{{host}}', 'gitlab.example'))
      expect([why, html.includes('href="/account/git-accounts"')]).toEqual([why, helpsToLink(why)])
      expect(html, why).toContain('data-rights-look')
    }
    expect(REPOSITORY_RIGHTS_PROBLEMS.filter(helpsToLink)).toEqual(['not_linked', 'ended', 'sso'])
  })

  test('an Owner is named only where they can let somebody in, which they cannot for a chat', () => {
    const owner = words['cloud.rights.askOwner']!
    expect(REPOSITORY_RIGHTS_PROBLEMS.filter(why => textOf(shown(why)).includes(owner))).toEqual(['no_access', 'no_sign_in'])
    expect(REPOSITORY_RIGHTS_PROBLEMS.filter(why => textOf(shown(why, false)).includes(owner))).toEqual([])
  })
})
