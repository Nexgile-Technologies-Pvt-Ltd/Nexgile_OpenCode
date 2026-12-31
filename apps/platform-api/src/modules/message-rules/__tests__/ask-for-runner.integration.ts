/** What the platform asks for a runner (CTL-13), against PostgreSQL: the checking service of its organisation, and a model about a subject. */
import { afterEach, describe, expect, test } from 'bun:test'
import { runner as runnerOf, workspace } from '../../rule-sets/__tests__/rules-world.ts'
import { A, B, change, create, ctx, HERON, isSigned, list, make, openMessagesWorld, ownService, path, provider, service, turnMessages, app } from './messages-world.ts'

openMessagesWorld()
afterEach(() => turnMessages(true))

/** A runner that asks the application of these tests, which has a made-up model and the switch of the messages. */
async function runner(id: string) {
  const { token } = await runnerOf(id)
  return {
    async ask(method: 'POST', route: string, body: unknown) {
      const answer = await app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return { status: answer.status, body: (await answer.json()) as Record<string, unknown> }
    },
  }
}
const about = (name: string) => ({ kind: 'subject' as const, about: name, everywhere: false })

describe('a checking service', () => {
  test('gets the text of a workspace, signed, with the place, the member and the workspace; and the page counts the call', async () => {
    const made = await make({ name: 'Ours', what: ownService() })
    const id = await workspace()
    const one = await runner(id)
    const mia = ctx.members.A.editor
    service.answer = () => Response.json({ answer: 'changed', text: 'to our customer' })
    expect(await one.ask('POST', 'message-rules/service', { ruleId: made.rule.id, text: 'to [person 1 abcde]', place: 'file', userId: mia.userId })).toEqual({ status: 200, body: { said: 'changed', text: 'to our customer' } })
    const [asked] = service.asked
    expect(asked!.body).toEqual({ type: 'message.check', organization: A(), rule: { id: made.rule.id, name: 'Ours' }, place: 'file', person: { id: mia.userId, email: mia.email }, workspace: id, text: 'to [person 1 abcde]' })
    expect(isSigned(asked!, made.secret!)).toBe(true)
    expect((await list()).items[0]).toMatchObject({ service: { failed: 0 }, week: 0 })
    service.answer = () => new Response('', { status: 500 })
    expect((await one.ask('POST', 'message-rules/service', { ruleId: made.rule.id, text: 'x', place: 'message' })).body).toEqual({ said: 'away', problem: 'it answered with the status 500' })
    expect(service.asked[1]!.body.person).toBeNull()
    expect((await list()).items[0]).toMatchObject({ service: { failed: 1 } })
  })

  test("is not asked for a rule that is off, of another kind, of another organisation, or while the switch is off; and nobody outside is a person", async () => {
    const { rule } = await make({ name: 'Ours', what: ownService() })
    const words = (await make({ name: 'Names', what: HERON })).rule
    const theirs = await app.call(ctx.members.B.admin, 'POST', path('', B()), { name: 'Theirs', what: ownService(), then: null })
    expect(theirs.status).toBe(201)
    const one = await runner(await workspace())
    const ask = async (ruleId: string, userId?: string) => (await one.ask('POST', 'message-rules/service', { ruleId, text: 'hello', place: 'message', ...(userId && { userId }) })).body
    for (const id of [words.id, (theirs.body as { rule: { id: string } }).rule.id, Bun.randomUUIDv7()]) expect(await ask(id)).toMatchObject({ said: 'away' })
    expect(service.asked).toEqual([])
    expect(await ask(rule.id, ctx.members.B.admin.userId)).toEqual({ said: 'yes' })
    expect(service.asked.map(({ body }) => body.person)).toEqual([null])
    await turnMessages(false)
    expect(await ask(rule.id)).toMatchObject({ said: 'away' })
    await turnMessages(true)
    await change(rule, { on: false })
    expect(await ask(rule.id)).toMatchObject({ said: 'away' })
    expect(service.asked).toHaveLength(1)
  })

  test('a text of a million signs goes, a longer one is refused, and so is a person who signs in', async () => {
    const { rule } = await make({ name: 'Ours', what: ownService() })
    const one = await runner(await workspace())
    // each of these signs is six bytes in JSON
    expect((await one.ask('POST', 'message-rules/service', { ruleId: rule.id, text: '\u0001'.repeat(1_000_000), place: 'file' })).body).toEqual({ said: 'yes' })
    expect(service.asked[0]!.body.text).toHaveLength(1_000_000)
    expect((await one.ask('POST', 'message-rules/service', { ruleId: rule.id, text: 'x'.repeat(1_000_001), place: 'file' })).status).toBe(400)
    const body = { ruleId: rule.id, text: 'x', place: 'message' }
    expect((await one.ask('POST', 'message-rules/service', { ...body, place: 'moon' })).status).toBe(400)
    const outside = await app.request('/internal/v1/runner/message-rules/service', { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect(outside.status).toBe(401)
    expect(service.asked).toHaveLength(1)
  })
})

describe('a model about subjects', () => {
  test('says which of the rules that the runner names a text falls under, and no other rule is asked about', async () => {
    const prices = (await make({ name: 'Prices', what: about('What a customer pays'), then: 'refuse' })).rule
    const staff = (await make({ name: 'Staff', what: about('Notice given to somebody'), then: 'hide' })).rule
    const words = (await make({ name: 'Names', what: HERON })).rule
    const one = await runner(await workspace())
    const ask = async (ruleIds: string[], text: string) => (await one.ask('POST', 'message-rules/subjects', { ruleIds, text, place: 'message', userId: ctx.members.A.editor.userId })).body
    expect(await ask([prices.id, words.id], 'The prices for our staff go up')).toEqual({ about: [prices.id] })
    expect(provider.asked).toHaveLength(1)
    expect(provider.asked[0]).toContain('What a customer pays')
    expect(provider.asked[0]).not.toContain('Notice given')
    expect(await ask([prices.id, staff.id], 'The prices for our staff go up')).toEqual({ about: [prices.id, staff.id] })
    // rules that are not there any more hold nothing
    expect(await ask([words.id, Bun.randomUUIDv7()], 'hello there')).toEqual({ about: [] })
    expect(provider.asked).toHaveLength(2)
    provider.isAway = true
    expect(await ask([prices.id, staff.id], 'hello there')).toEqual({ about: null })
    await turnMessages(false)
    expect(await ask([prices.id], 'hello there')).toEqual({ about: null })
  })
})
