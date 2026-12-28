/**
 * ORG-4 with STU-3: Studio's assistant while the project, or a file of it, is locked. It reads and explains, but no draft and no version
 * comes from it, also from an answer that had begun before the lock; and the reason of the lock, which people wrote for people, is never
 * given to the model.
 *
 * Run by `bun run test:platform studio/locks` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { StudioLocks } from '@nexgile/platform-client'
import { ACTION, assistantWorld, edited, WORKFLOW, type AssistantWorld, type ToolSaid } from '../../assistant/__tests__/assistant-world.ts'

setDefaultTimeout(120_000)
const REASON = 'Zebra audit of the ledger'
let world: AssistantWorld
beforeAll(async () => {
  world = await assistantWorld('locked-ai', { withoutLimits: true })
}, 180_000)
afterAll(() => world?.close(), 60_000)
beforeEach(() => {
  world.w.clock.now += 61_000
})

const url = (id: string, rest = '') => `/api/v1/orgs/${world.A}/studio/projects/${id}/locks${rest}`
async function lock(id: string, path = ''): Promise<string> {
  const answer = await world.app.call(world.c.members.A.owner, 'POST', url(id), { reason: REASON, path })
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioLocks.parse(answer.body).open.find((one) => one.path === path)!.id
}
const unlock = async (id: string, lockId: string) => expect((await world.app.call(world.c.members.A.owner, 'POST', url(id, `/${lockId}/unlock`))).status).toBe(200)
const NEW_STEP = () => edited(WORKFLOW, /title: .*/, 'title: A clearer title')
const NEW_ACTION = () => edited(ACTION, /title: .*/, 'title: Another title')

test('no message while the project is locked, and after that the chat goes on', async () => {
  const { editor } = world.c.members.A
  const id = await world.project()
  const { chatId } = await world.ask(editor, id, 'What does it do?', (turn) => turn.done('It books a refund.'))
  const lockId = await lock(id)
  for (const rest of ['/chats', `/chats/${chatId}/messages`]) {
    const answer = await world.call(editor, 'POST', id, rest, { text: 'Make it better' })
    expect([answer.status, answer.body.error.details]).toMatchObject([409, { reason: 'locked', lock: { id: lockId } }])
  }
  expect(await world.messages(editor, id, chatId)).toHaveLength(2)
  await unlock(id, lockId)
  expect((await world.ask(editor, id, 'And now?', (turn) => turn.done('Yes.'), chatId)).answer.text).toBe('Yes.')
})

test('the lock comes while the model works: it still reads, its change is refused, and the reason is not told to it', async () => {
  const { editor } = world.c.members.A
  const id = await world.project()
  const said: ToolSaid[] = []
  const { chatId } = await world.ask(editor, id, 'Make it better', async (turn) => {
    await lock(id)
    said.push(await turn.call('read_package'), await turn.call('propose_package_change', { summary: 'Better.', files: [NEW_STEP()] }))
    turn.done('It is locked.')
  })
  expect([said[0]!.isError, said[1]!.isError, said[1]!.result.code]).toEqual([false, true, 'forbidden'])
  expect(said[1]!.text).toContain('locked')
  expect(JSON.stringify([said, world.requests.at(-1)])).not.toContain('Zebra')
  expect(await world.draft(editor, id, chatId)).toBeNull()
})

test('a draft from before the lock waits: it cannot be taken while the lock holds, and is there after it', async () => {
  const { editor } = world.c.members.A
  const id = await world.project()
  const { chatId } = await world.ask(editor, id, 'Make it better', async (turn) => {
    await turn.call('propose_package_change', { summary: 'Better.', files: [NEW_STEP()] })
    turn.done()
  })
  const draft = (await world.draft(editor, id, chatId))!
  const take = () => world.call(editor, 'POST', id, `/chats/${chatId}/draft/accept`, { revision: draft.revision })
  const lockId = await lock(id, WORKFLOW)
  expect((await take()).body.error).toMatchObject({ code: 'conflict', details: { reason: 'locked', files: [WORKFLOW], total: 1 } })
  expect([(await world.draft(editor, id, chatId))?.revision, (await world.versions(id)).length]).toEqual([draft.revision, 1])
  await unlock(id, lockId)
  expect((await take()).status).toBe(200)
  expect((await world.files(id)).get(WORKFLOW)).toContain('A clearer title')
})

test('one file is locked: the change of another one becomes a draft, and the model reads which file stays as it is', async () => {
  const { editor } = world.c.members.A
  const id = await world.project()
  await lock(id, ACTION)
  let said: ToolSaid | undefined
  const { chatId } = await world.ask(editor, id, 'Change both', async (turn) => {
    said = await turn.call('propose_package_change', { summary: 'Both.', files: [NEW_STEP(), NEW_ACTION()] })
    turn.done()
  })
  expect(said).toMatchObject({ isError: false, result: { taken: [WORKFLOW], refused: [{ file: ACTION, message: expect.stringContaining('locked') }], ok: false } })
  expect(JSON.stringify(said)).not.toContain('Zebra')
  expect((await world.draft(editor, id, chatId))!.files.map(({ path }) => path)).toEqual([WORKFLOW])
})
