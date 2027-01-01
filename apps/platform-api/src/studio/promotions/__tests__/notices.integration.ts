/** Who hears of a branch that somebody brings into another one, and who does not (BLD-9). At the host: promotions-git.integration.ts. Run by `bun run test:platform studio/promotions/__tests__/notices`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioPromotion } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, FILE, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { promotionsWorld, refused, type Body } from './promotions-world.ts'

setDefaultTimeout(60_000)

let s: AccessWorld
let p: ReturnType<typeof promotionsWorld>
let olivia: Person, adam: Person, eddie: Person, mia: Person, victor: Person
const names = new Map<string, string>()
beforeAll(async () => {
  s = await accessWorld('promotion-notices')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  mia = await s.member('mia', 'editor')
  p = promotionsWorld(s, eddie)
  for (const [name, person] of Object.entries({ olivia, adam, eddie, mia, victor })) names.set(person.userId, name)
}, 180_000)
afterAll(async () => {
  closePackageReading()
  await s?.close()
}, 60_000)
beforeEach(async () => {
  // somebody may change only so much in a minute
  s.w.clock.now += 61_000
  await forget()
})

interface Notice { type: string; user_id: string; actor_id: string | null; is_archived: boolean; payload: Record<string, any> }
const notices = async () => (await s.w.t.admin`select type, user_id, actor_id, archived_at is not null as is_archived, payload from notifications where type like 'studio.promotion.%' order by created_at, id`) as Notice[]
const emails = async () => (await s.w.t.admin`select template, user_id, data, digest from email_outbox where template like 'studio.promotion.%' order by created_at, id`) as Array<{ template: string; user_id: string; data: Record<string, any>; digest: boolean }>
const forget = async () => {
  await s.w.t.admin`delete from email_outbox`
  await s.w.t.admin`delete from notifications`
}
/** Who heard what since the last look, such as `adam: waits`, in the app and by email. */
async function heard(): Promise<string[]> {
  const told = await notices()
  const inApp = told.map(({ type, user_id: id, payload }) => `${names.get(id)}: ${payload.what ?? type.split('.').at(-1)}`).sort()
  expect((await emails()).map(({ template, user_id: id, data }) => `${names.get(id)}: ${data.what ?? template.split('.').at(-1)}`).sort()).toEqual(inApp)
  // what a person wrote is read on the page only
  expect(JSON.stringify([told, await emails()])).not.toContain('SECRET-WORDS')
  await forget()
  return inApp
}

const doc = (name: string, text = 'Text.') => ({ path: `documents/${name}.md`, content: `---\nid: ${name}\ntitle: ${name}\n---\n${text}\n` })
/** A project with the protected branch `main`, and something new in the branch of the editor. */
async function start(title: string, isProtected = true): Promise<{ main: string; form: string }> {
  const main = await s.project(title, eddie, { files: [FILE] })
  if (isProtected) await p.protect(main, main, olivia)
  const form = await p.branch(main, 'new-form')
  await p.save(form, [doc('one')])
  return { main, form }
}
const answer = (one: StudioPromotion, said: 'yes' | 'no', who: Person, more: Body = {}) => p.step(one.source.id!, one.id, 'answer', who, { said, note: 'SECRET-WORDS', ...(said === 'yes' && { target: 1 }), ...more })

describe('one that waits', () => {
  test('everybody hears of it whose yes it needs, at once, and nobody else', async () => {
    const { main, form } = await start('Told')
    const asked = await p.bring(form, main, eddie, { message: 'SECRET-WORDS' })
    const about = { projectId: main, promotionId: asked.id, name: 'Told', from: 'new-form', into: 'main', actorName: asked.asked.by!.name }
    const told = await notices()
    expect(told.map(({ user_id: id }) => names.get(id)).sort()).toEqual(['adam', 'olivia'])
    for (const row of told) expect(row).toEqual({ type: 'studio.promotion.waits', user_id: row.user_id, actor_id: eddie.userId, is_archived: false, payload: about })
    expect((await emails()).map(({ template, digest, data }) => [template, digest, data])).toEqual([1, 2].map(() => ['studio.promotion.waits', false, about]))
    // the page of the inbox shows it
    const { items } = (await s.w.call(adam, 'GET', '/api/v1/me/notifications')).body as { items: Array<{ type: string; payload: unknown }> }
    expect(items).toMatchObject([{ type: 'studio.promotion.waits', payload: about }])
    expect(await heard()).toEqual(['adam: waits', 'olivia: waits'])
    // the same again is refused, and tells nobody
    refused(await p.ask(form, main), 409, 'conflict')
    expect(await heard()).toEqual([])
  })

  test('nobody hears of one that comes in at once, or that is refused', async () => {
    const free = await start('Free', false)
    await p.bring(free.form, free.main)
    const own = await start('Own yes')
    await p.bring(own.form, own.main, adam)
    refused(await p.ask(own.form, own.main, eddie), 409, 'conflict')
    refused(await p.ask(own.form, own.main, victor), 403, 'forbidden')
    expect(await heard()).toEqual([])
  })

  test('a newer version asks the same people again, and says all that the one before said', async () => {
    const { main, form } = await start('Again')
    const asked = await p.bring(form, main)
    await p.save(form, [doc('two')])
    expect((await p.step(form, asked.id, 'renew', mia, { version: 3, target: 1, decisions: [] })).status).toBe(200)
    // what they had not read is said by the newer one, which names whoever asked now
    expect((await notices()).map(({ user_id: id, actor_id, is_archived }) => [names.get(id), names.get(actor_id!), is_archived]).sort()).toEqual([
      ['adam', 'eddie', true], ['adam', 'mia', false], ['olivia', 'eddie', true], ['olivia', 'mia', false],
    ])
    await forget()
    expect((await p.step(form, asked.id, 'renew', eddie, { version: 2, target: 1, decisions: [] })).status).toBe(409)
    expect(await heard()).toEqual([])
  })
})

describe('what became of it', () => {
  test('a no and a yes: whoever asked, once for each', async () => {
    const { main, form } = await start('Answered')
    const asked = await p.bring(form, main)
    await forget()
    const no = await Promise.all([1, 2].map(() => answer(asked, 'no', adam)))
    expect(no.map(({ status }) => status)).toEqual([200, 200])
    const [row] = await notices()
    expect(row).toMatchObject({ type: 'studio.promotion.decided', user_id: eddie.userId, actor_id: adam.userId, payload: { projectId: main, promotionId: asked.id, from: 'new-form', into: 'main', what: 'no' } })
    // the email waits a little for what comes next
    expect((await emails()).map(({ digest }) => digest)).toEqual([true])
    expect(await heard()).toEqual(['eddie: no'])
    refused(await answer(asked, 'yes', mia), 403, 'forbidden')
    refused(await answer(asked, 'yes', adam, { target: 7 }), 409, 'conflict')
    expect(await heard()).toEqual([])
    // the yes brings it in, and that is one notice
    expect((await answer(asked, 'yes', olivia)).body).toMatchObject({ state: 'done' })
    expect(await heard()).toEqual(['eddie: came_in'])
  })

  test('somebody brings it back: whoever asked, and whoever had said yes', async () => {
    const { main, form } = await start('Back')
    const asked = await p.bring(form, main)
    expect((await answer(asked, 'yes', adam)).status).toBe(200)
    await forget()
    await p.undo((await p.get(main, asked.id)).promotion, olivia)
    expect(await heard()).toEqual(['adam: undone', 'eddie: undone'])
  })

  test('nobody hears of what they did themselves: a withdrawal, and the branch that somebody else deletes', async () => {
    const { main, form } = await start('Ended')
    const one = await p.bring(form, main)
    await forget()
    expect((await p.step(form, one.id, 'withdraw')).status).toBe(200)
    expect((await p.step(form, one.id, 'withdraw')).status).toBe(200)
    expect(await heard()).toEqual([])
    await p.bring(form, main)
    await forget()
    expect((await s.call(adam, 'DELETE', `/projects/${main}/branches/${form}?version=2`)).status).toBe(204)
    expect(await heard()).toEqual(['eddie: withdrawn'])
  })

  test('a project that is shut to somebody by now: they hear nothing more of it', async () => {
    const { main, form } = await start('Shut')
    const asked = await p.bring(form, main, mia)
    await forget()
    await s.shut(main, [[adam, 'release']])
    expect((await answer(asked, 'yes', adam)).status).toBe(200)
    expect(await heard()).toEqual([])
  })
})
