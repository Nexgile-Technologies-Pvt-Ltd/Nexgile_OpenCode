/**
 * Somebody changes a message that they sent, or begins another chat at an earlier reply. The chat goes on from there: the model reads what stands before that
 * place as it was, with what its tools said, and nothing of what stood after it. Each engine keeps the history of a chat in a file of its own and is told where
 * to cut it (`NEXGILE_E2E_ENGINE=claude`).
 */
import { randomBytes } from 'node:crypto'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { hasTools } from './support/scripted.ts'
import { engineWorkspace, openRpc } from './support/sources.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ org }) => deleteWorkspaces(org))

interface Said { id: string; role: string; content: string }

test('a message that is changed, twice and ever earlier, and a chat that begins at a reply: the model reads what stood before it and nothing else', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(300_000)
  const hex = randomBytes(3).toString('hex')
  const [look, plan, write] = [`Look at the prices ${hex}`, `Plan the change ${hex}`, `Write it down ${hex}`]
  const heard = (text: string) => `Heard: ${text}`
  /** What the person wrote, without what the app says around it. */
  const wordsOf = (body: unknown) => lastUserText(body).match(new RegExp(`[A-Z][a-z ]+ ${hex}`, 'g'))?.at(-1) ?? ''
  const model = await scriptedModel((body) => {
    if (!hasTools(body)) return undefined
    const words = wordsOf(body)
    if (words === look && lastMessageRole(body) === 'user') return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command: `echo "a price of $((40 + 2)) for ${hex}"` } }] }
    return { content: heard(words) }
  })
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  const talks = await page.context().newPage()
  await talks.goto('/account/profile')
  const rpc = await openRpc(talks, { orgId: org.id, workspaceId: workspace.id })
  const room = await engineWorkspace(rpc)
  const { id: chat } = await rpc.call<{ id: string }>('sessions:create', room, { permissionMode: 'allow-all', workingDirectory: 'none' })
  const said = async (of: string) => (await rpc.call<{ messages: Said[] }>('sessions:getMessages', of)).messages.filter(({ role }) => role === 'user' || role === 'assistant')
  const answered = (of: string, text: string) => expect.poll(async () => (await said(of)).slice(-2).map(({ content }) => content), { timeout: 60_000 }).toEqual([text, heard(text)])
  const say = async (of: string, text: string) => {
    await rpc.call('sessions:sendMessage', of, text)
    await answered(of, text)
  }
  /** What the model was given with the words. */
  const given = (text: string) => allMessagesText(model.requests.findLast(({ body }) => hasTools(body) && wordsOf(body) === text)!.body)
  const change = async (from: string, to: string) => {
    const { id } = (await said(chat)).findLast(({ content }) => content === from)!
    await rpc.call('sessions:command', chat, { type: 'editCheckpointMessage', messageId: id, text: to })
    await answered(chat, to)
    return given(to)
  }
  await rpc.call('sessions:sendMessage', chat, look)
  await expect.poll(async () => (await said(chat)).at(-1)?.content, { timeout: 60_000 }).toBe(heard(look))
  await say(chat, plan)
  await say(chat, write)

  const second = await change(write, `Write a test first ${hex}`)
  for (const words of [look, `a price of 42 for ${hex}`, plan, heard(plan)]) expect(second).toContain(words)
  expect(second).not.toContain(write)

  // earlier than the place at which the chat was cut a moment ago
  const third = await change(plan, `Plan it for two shops ${hex}`)
  for (const words of [look, `a price of 42 for ${hex}`, heard(look)]) expect(third).toContain(words)
  for (const words of [plan, `Write a test first ${hex}`]) expect(third).not.toContain(words)

  const reply = (await said(chat)).find(({ content }) => content === heard(look))!
  const { id: branch } = await rpc.call<{ id: string }>('sessions:create', room, { permissionMode: 'allow-all', workingDirectory: 'none', branchFromSessionId: chat, branchFromMessageId: reply.id })
  await say(branch, `Another way ${hex}`)
  const apart = given(`Another way ${hex}`)
  for (const words of [look, `a price of 42 for ${hex}`, heard(look)]) expect(apart).toContain(words)
  expect(apart).not.toContain(`Plan it for two shops ${hex}`)

  const fourth = await change(look, `Look at the names ${hex}`)
  for (const words of [look, `a price of 42 for ${hex}`]) expect(fourth).not.toContain(words)
})
