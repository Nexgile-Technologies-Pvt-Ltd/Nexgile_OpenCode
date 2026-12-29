/**
 * "Invite people" without a browser: what a typed or pasted text holds, the name on the picture of their first page, which
 * spec is offered and what comes with it, and what happens to each address when some are refused or the server stops.
 */
import { describe, expect, test } from 'bun:test'
import { INVITABLE_ROLES, type InvitationStartChoice } from '@nexgile/platform-client'
import { welcomePath } from '../../home/WelcomeCard'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { domainOf, firstNameOf, INVITE_AT_ONCE, readAddresses, withAddresses } from '../invite/addresses'
import { inviteAll, type InviteOptions } from '../invite/invite-all'
import { comesWith, firstOffer, seesNothing } from '../invite/InvitePeople'
import { InvitePreview } from '../invite/InvitePreview'
import type { InviteOutcome } from '../pages/members-model'

const at = (...emails: string[]) => emails.map(email => ({ email, name: null }))

describe('what a text holds', () => {
  test('addresses with any separator, as a list, as links and in brackets', () => {
    for (const text of ['a@acme.test, b@acme.test', 'a@acme.test;b@acme.test', 'a@acme.test b@acme.test', 'a@acme.test\nb@acme.test\r\n', 'mailto:a@acme.test\t<b@acme.test>', '(a@acme.test), "b@acme.test".']) {
      expect([text, readAddresses(text)]).toEqual([text, { found: at('a@acme.test', 'b@acme.test'), rest: '' }])
    }
  })
  test('the names a mail program puts beside them', () => {
    expect(readAddresses('Priya Shah <priya@acme.test>, "Lena Fischer" <lena@acme.test>').found).toEqual([{ email: 'priya@acme.test', name: 'Priya Shah' }, { email: 'lena@acme.test', name: 'Lena Fischer' }])
    expect(readAddresses('Shah, Priya <priya@acme.test>; "Fischer, Lena" <lena@acme.test>').found).toEqual([{ email: 'priya@acme.test', name: 'Priya Shah' }, { email: 'lena@acme.test', name: 'Lena Fischer' }])
  })
  test('what is no address stays, and nothing is made up from it', () => {
    expect(readAddresses('a@acme.test, not-an-email, b@')).toEqual({ found: at('a@acme.test'), rest: 'not-an-email, b@' })
    expect(readAddresses('b@acme a@acme.test')).toEqual({ found: [], rest: 'b@acme a@acme.test' })
    expect(readAddresses('Priya')).toEqual({ found: [], rest: 'Priya' })
    for (const nothing of ['', '  ', ',;\n']) expect(readAddresses(nothing)).toEqual({ found: [], rest: '' })
  })
  test('the rows of a sheet: the address of each, with the other columns left out and the heading too', () => {
    const lena = { email: 'lena@acme.test', name: null }
    expect(readAddresses('First name\tLast name\tEmail\tDepartment\r\nLena\tFischer\tlena@acme.test\tSales\r\nPriya\tShah\tpriya@acme.test\tIT')).toEqual({ found: [lena, { email: 'priya@acme.test', name: null }], rest: '' })
    for (const csv of ['Name;E-Mail\nLena Fischer;lena@acme.test', '"Name","Email"\n"Lena Fischer","lena@acme.test"', 'Lena Fischer\tlena@acme.test']) {
      expect([csv, readAddresses(csv)]).toEqual([csv, { found: [{ email: 'lena@acme.test', name: 'Lena Fischer' }], rest: '' }])
    }
    // a row whose address is broken, or that has none, stays with the person who pasted it
    expect(readAddresses('Lena,lena@acme.test\nPriya,priya@acme\nOtto,\nAda,ada@acme.test')).toEqual({ found: [{ email: 'lena@acme.test', name: 'Lena' }, { email: 'ada@acme.test', name: 'Ada' }], rest: 'Priya,priya@acme, Otto,' })
    // lines of a mail program are no sheet
    expect(readAddresses('a@acme.test, b@acme.test,\nc@acme.test,').found).toEqual(at('a@acme.test', 'b@acme.test', 'c@acme.test'))
    expect(readAddresses('Shah, Priya <priya@acme.test>\nFischer, Lena <lena@acme.test>').found).toEqual([{ email: 'priya@acme.test', name: 'Priya Shah' }, { email: 'lena@acme.test', name: 'Lena Fischer' }])
  })
  test('each address once, whatever its case, and no more than one press sends', () => {
    expect(withAddresses(at('a@acme.test'), at('A@ACME.test', 'b@acme.test', 'b@acme.test'))).toEqual({ addresses: at('a@acme.test', 'b@acme.test'), over: [] })
    const many = at(...Array.from({ length: INVITE_AT_ONCE + 2 }, (_, i) => `p${i}@acme.test`))
    const { addresses, over } = withAddresses([], many)
    expect([addresses.length, over.map(({ email }) => email)]).toEqual([INVITE_AT_ONCE, [`p${INVITE_AT_ONCE}@acme.test`, `p${INVITE_AT_ONCE + 1}@acme.test`]])
  })
  test('a first name only where the address says one', () => {
    const name = (email: string, beside: string | null = null) => firstNameOf({ email, name: beside })
    expect([name('priya.shah@acme.test'), name('lena-fischer@acme.test'), name('x@acme.test', 'Åsa Berg')]).toEqual(['Priya', 'Lena', 'Åsa'])
    expect(['pshah@acme.test', 'p.shah@acme.test', 'info@acme.test', '2024.interns@acme.test'].map(email => name(email))).toEqual([null, null, null, null])
    expect(domainOf('a@Acme.TEST')).toBe('acme.test')
  })
})

describe('one call for each', () => {
  const options: InviteOptions = { role: 'editor', start: null, sendEmail: true }
  const invited = (email: string): InviteOutcome => ({ kind: 'invited', acceptUrl: `https://x.test/invite#token=${email}`, emailed: true, invitation: { id: email, email } as never })
  const failed = (key: string, field?: 'email' | 'start'): InviteOutcome => ({ kind: 'failed', problem: { key, ...(field ? { field } : {}) } })
  const form = (answers: Record<string, InviteOutcome>) => {
    const calls: object[] = []
    return { calls, submit: (values: { email: string }) => { calls.push(values); return Promise.resolve(answers[values.email] ?? invited(values.email)) } }
  }

  test('in the order of the field, counting as they go out', async () => {
    const f = form({})
    const counts: number[] = []
    const result = await inviteAll(f, at('a@x.test', 'b@x.test'), options, count => counts.push(count))
    expect([result.sent.map(({ email }) => email), result.kept, result.stopped, counts]).toEqual([['a@x.test', 'b@x.test'], [], null, [1, 2]])
    expect(f.calls).toEqual([{ email: 'a@x.test', role: 'editor' }, { email: 'b@x.test', role: 'editor' }])
  })
  test('with what they see first, and without an email when the links are asked for', async () => {
    const f = form({})
    await inviteAll(f, at('a@x.test'), { role: 'viewer', start: { kind: 'agent', id: 'x' }, sendEmail: false })
    expect(f.calls).toEqual([{ email: 'a@x.test', role: 'viewer', start: { kind: 'agent', id: 'x' }, sendEmail: false }])
  })
  test('a member already stays in the field with the reason, and the others are invited', async () => {
    const result = await inviteAll(form({ 'b@x.test': failed('already', 'email') }), at('a@x.test', 'b@x.test', 'c@x.test'), options)
    expect(result.sent.map(({ email }) => email)).toEqual(['a@x.test', 'c@x.test'])
    expect([result.kept, result.stopped]).toEqual([[{ email: 'b@x.test', name: null, problem: { key: 'already', field: 'email' } }], null])
  })
  test('the limit of a minute is waited out, and the same address is sent again; the limit of an hour stops it', async () => {
    const pauses: number[] = []
    const pause = (seconds: number) => { pauses.push(seconds); return Promise.resolve() }
    const limited = (retryAfterSeconds: number): InviteOutcome => ({ kind: 'failed', problem: { key: 'limited', retryAfterSeconds } })
    const answers = [invited('a@x.test'), limited(41), invited('b@x.test'), limited(2_400)]
    const asked: string[] = []
    const submit = ({ email }: { email: string }) => { asked.push(email); return Promise.resolve(answers.shift()!) }
    const result = await inviteAll({ submit }, at('a@x.test', 'b@x.test', 'c@x.test', 'd@x.test'), options, () => {}, pause)
    expect([asked, pauses]).toEqual([['a@x.test', 'b@x.test', 'b@x.test', 'c@x.test'], [41]])
    expect([result.sent.map(({ email }) => email), result.kept.map(({ email }) => email), result.stopped]).toEqual([['a@x.test', 'b@x.test'], ['c@x.test', 'd@x.test'], { key: 'limited', retryAfterSeconds: 2_400 }])
  })
  test('no seat, too many in an hour or a spec that is gone stop it: the rest stays and is not tried', async () => {
    for (const outcome of [failed('seats'), failed('gone', 'start'), { kind: 'handled' } as const, { kind: 'busy' } as const]) {
      const f = form({ 'b@x.test': outcome })
      const result = await inviteAll(f, at('a@x.test', 'b@x.test', 'c@x.test'), options)
      expect([result.sent.length, result.kept.map(({ email, problem }) => [email, problem]), result.stopped]).toEqual([1, [['b@x.test', null], ['c@x.test', null]], outcome.kind === 'failed' ? outcome.problem : null])
      expect(f.calls).toHaveLength(2)
    }
  })
})

describe('what they see first', () => {
  const spec = (isPrivate: boolean, name = 'Checkout revamp'): InvitationStartChoice => ({ kind: 'spec', id: name, name, place: 'Shop', isPrivate })
  const page: InvitationStartChoice = { kind: 'document', id: 'd', name: 'One basket on one page', place: 'Shop', isPrivate: true }
  const agent: InvitationStartChoice = { kind: 'agent', id: 'a', name: 'Refund a customer', place: null, isPrivate: false }

  test('the newest that everybody may see is offered, never a closed one', () => {
    expect(firstOffer([spec(true, 'Secret'), spec(false), agent])?.name).toBe('Checkout revamp')
    expect(firstOffer([spec(true)])).toBeNull()
    expect(firstOffer([])).toBeNull()
  })
  test('the form says what else comes with it', () => {
    expect(INVITABLE_ROLES.map(role => comesWith(spec(false), role))).toEqual([null, 'web.settings.invite.start.writes', null])
    expect(INVITABLE_ROLES.map(role => comesWith(spec(true), role))).toEqual([null, 'web.settings.invite.start.writes', 'web.settings.invite.start.reads'])
    expect(INVITABLE_ROLES.map(role => comesWith(agent, role))).toEqual([null, null, null])
    expect(INVITABLE_ROLES.map(role => comesWith(page, role))).toEqual([null, 'web.settings.invite.start.writes', 'web.settings.invite.start.reads'])
    expect(comesWith(null, 'editor')).toBeNull()
  })
  test('that they would see nothing is said, while nothing is chosen and everything is closed', () => {
    const closedAgent = { ...agent, isPrivate: true }
    const said = (starts: InvitationStartChoice[], start: InvitationStartChoice | null = null) => INVITABLE_ROLES.map(role => seesNothing(starts, start, role)?.split('.').pop() ?? null)
    expect(said([spec(true), closedAgent])).toEqual([null, 'closed', 'closed'])
    expect(said([closedAgent])).toEqual([null, 'closedAgents', 'closedAgents'])
    expect(said([page, closedAgent])).toEqual([null, 'closed', 'closed'])
    // let in with it; something is open to everybody; nothing is there yet, which the form says already
    for (const [starts, start] of [[[spec(true)], spec(true)], [[spec(true), agent], null], [[], null]] as const) expect(said([...starts], start)).toEqual([null, null, null])
    const html = render(<InvitePreview name="Priya" invitedBy="Marco Ruiz" orgName="Northwind" role="viewer" start={null} isEmpty hour={9} />)
    expect(textOf(html)).toContain(en('web.settings.invite.preview.empty'))
  })
  test('the picture greets them by name, names who invites and what they may do; nothing in it can be pressed', () => {
    const html = render(<InvitePreview name="Priya" invitedBy="Marco Ruiz" orgName="Northwind" role="editor" start={spec(false)} hour={9} />)
    const text = textOf(html)
    for (const words of ['What Priya sees first', 'Good morning, Priya', 'Marco Ruiz invited you to Northwind.', 'Checkout revamp', en('web.home.welcome.spec.writes'), en('web.home.welcome.spec.open')]) expect(text).toContain(words)
    expect(html).not.toMatch(/<(a|button)\b/)
  })
  test('QAL-1: a page is one to read, and its card leads to where it stands', () => {
    const text = textOf(render(<InvitePreview name="Mara" invitedBy="Rosa Lind" orgName="Rain" role="viewer" start={page} hour={9} />))
    for (const words of ['One basket on one page', en('web.home.welcome.spec.reads'), en('web.home.welcome.document.read')]) expect(text).toContain(words)
    const fields = { mayWrite: false, projectKey: 'RL', projectName: 'Rain', documentId: 'd', name: 'One basket' }
    expect(welcomePath('rain', { kind: 'document', documentKind: 'product', docName: 'basket-on-one-page', ...fields })).toBe('/o/rain/specs/RL/product/basket-on-one-page')
    expect(welcomePath('rain', { kind: 'document', documentKind: 'feature', docName: 'basket', ...fields })).toBe('/o/rain/specs/RL/features/basket')
  })
  test('for a viewer, without a name and without anything to show', () => {
    expect(textOf(render(<InvitePreview name={null} invitedBy={null} orgName="Northwind" role="viewer" start={agent} hour={20} />))).toContain(en('web.home.welcome.agent.reads'))
    const text = textOf(render(<InvitePreview name={null} invitedBy={null} orgName="Northwind" role="viewer" start={null} hour={20} />))
    for (const words of [en('web.settings.invite.preview.titleAll'), 'You were invited to Northwind.', en('web.settings.invite.preview.nothing')]) expect(text).toContain(words)
  })
})
