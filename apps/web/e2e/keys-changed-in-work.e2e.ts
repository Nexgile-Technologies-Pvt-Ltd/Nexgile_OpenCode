/**
 * A secret of the workspace changes while two agents work with it, one on each engine, in a real runner container (LST, #2305;
 * docs/cloud/organisation-settings.md#when-a-workspace-gets-a-change).
 *
 * - In one turn that goes on: it is added, replaced and deleted, and the next commands have what is there now within a minute.
 * - Between two messages: the chat's program, which is still open, begins anew with what is there then.
 * - No model and no reader ever gets a value, the old one neither.
 *
 * Skipped without runner containers.
 */
import { createHash, randomBytes } from 'node:crypto'
import { allMessagesText, autoModeVerdict, offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { claudeEngine, claudeTurn, MADE_UP_CLAUDE } from './support/claude-engine.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { engineWorkspace, openRpc } from './support/sources.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ org }) => deleteWorkspaces(org))

/** A minute for what changed, and the time of the command that looks. */
const SOON = { timeout: 75_000, intervals: [1_000] }
const ENGINES = { 'the engine of all models': 'pi-api-key', 'the Claude engine': MADE_UP_CLAUDE }
/** What a result hides, its hash says. */
const hashOf = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 16)
const LOOK = 'if [ -n "${PAY_KEY+x}" ]; then echo "PAY_KEY=$(printf %s "$PAY_KEY" | sha256sum | cut -c1-16)"; else echo "PAY_KEY is not there"; fi; echo "It says $PAY_KEY."'

test('a secret is added, replaced and deleted while an agent works: its next commands follow, its next message too, and no value is ever shown', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  /** What the commands of each piece of work said, in order. */
  const said = new Map<string, string[]>()
  let isGoingOn = true
  const workIn = (text: string) => [...text.matchAll(/Watch-\d+/g)].at(-1)?.[0]
  const next = (work: string, results: readonly string[]) => {
    const all = results.filter((text) => text.includes(`end of ${work}`))
    said.set(work, all)
    return all.length === 0 || (isGoingOn && work.endsWith('0')) ? `${LOOK}; sleep 2; echo "end of ${work}, look ${all.length}"` : undefined
  }
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    const work = workIn(allMessagesText(body))
    const command = work && hasTools(body) ? next(work, toolResultTexts(body)) : undefined
    return command ? { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command } }] } : { text: 'I have looked.' }
  })
  const claude = await claudeEngine((body: Parameters<typeof claudeTurn>[0] & { tools?: Array<{ name: string }> }) => {
    const turn = claudeTurn(body)
    const work = body.tools?.some(({ name }) => name === 'Bash') ? workIn(turn.said) : undefined
    const command = work ? next(work, turn.had) : undefined
    return command ? { name: 'Bash', input: { command, description: 'Looks' } } : undefined
  })
  try {
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
    await claude.connect(page)
    const params = { orgId: org.id, workspaceId: workspace.id, name: 'PAY_KEY' }
    const values: string[] = []
    const put = async () => {
      const value = `made-up-key-${randomBytes(9).toString('hex')}`
      values.push(value)
      await asOwner(org, (c) => c.call('secrets.workspace.put', { params, body: { kind: 'env', value } }))
      return `PAY_KEY=${hashOf(value)}`
    }
    const remove = async () => {
      await asOwner(org, (c) => c.call('secrets.workspace.delete', { params }))
      return 'PAY_KEY is not there'
    }

    const rpc = await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    const engine = await engineWorkspace(rpc)
    const chats = await Promise.all(Object.values(ENGINES).map(async (llmConnection, at) => {
      const { id } = await rpc.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', workingDirectory: 'none', llmConnection })
      await rpc.call('sessions:sendMessage', id, `Watch-${at + 1}0`)
      return { id, at, messages: 0 }
    }))
    const inTheTurn = () => Object.fromEntries(Object.keys(ENGINES).map((name, at) => [name, said.get(`Watch-${at + 1}0`)?.at(-1)?.split('\n')[0]]))
    const both = (line: string) => Object.fromEntries(Object.keys(ENGINES).map((name) => [name, line]))

    await expect.poll(inTheTurn, SOON).toEqual(both('PAY_KEY is not there'))
    for (const change of [put, put, remove, put]) await expect.poll(inTheTurn, SOON).toEqual(both(await change()))

    // the turns end, and it changes before the next message of each chat
    isGoingOn = false
    for (const { id } of chats) await expect.poll(async () => (await rpc.call<{ isProcessing?: boolean }>('sessions:getMessages', id)).isProcessing ?? false, SOON).toBe(false)
    const atNextMessage = async (chat: (typeof chats)[number]) => {
      const work = `Watch-${chat.at + 1}${(chat.messages += 1)}`
      await rpc.call('sessions:sendMessage', chat.id, work)
      await expect.poll(() => said.get(work)?.length ?? 0, { timeout: 60_000 }).toBe(1)
      return said.get(work)![0]!.split('\n')[0]
    }
    for (const change of [put, remove]) {
      const line = await change()
      for (const chat of chats) await expect.poll(() => atNextMessage(chat), SOON).toBe(line)
    }

    const everything = JSON.stringify([claude.server.requests, model.requests, await Promise.all(chats.map(({ id }) => rpc.call('sessions:getMessages', id)))])
    expect(everything).toContain('It says [secret PAY_KEY].')
    expect(values.filter((value) => everything.includes(value))).toEqual([])
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(`allSessions/session/${chats[1]!.id}`)}`)
    await expect(page.getByText('I have looked.').first()).toBeVisible({ timeout: 60_000 })
    const shown = await page.locator('body').innerText()
    expect(values.filter((value) => shown.includes(value))).toEqual([])
  } finally {
    await claude.close()
  }
})
