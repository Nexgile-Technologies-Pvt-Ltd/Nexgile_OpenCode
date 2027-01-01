/**
 * CLI-2 (#2371, docs/terminal/cloud.md): threads in the cloud from the terminal program, in a real workspace container
 * (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise).
 *
 * 1. Somebody works in a clone with changes that are not pushed: `nexgile cloud run --here` sends them along, the thread asks for a yes and a
 *    question, which are answered where the program runs, and opens a pull request. `nexgile cloud apply` brings the work back into the folder,
 *    beside what the person changed meanwhile, and the tests run there. The record names who did what through which door.
 * 2. A build server with a service token: the numbers it ends with, a question that nobody can answer there, a colleague who may not see the thread,
 *    and a token that was taken back while the program watches.
 * 3. The roles: the administrator and the editors work in the thread of a colleague, a viewer follows it and can change nothing, somebody of another
 *    organisation finds nothing, and whoever is taken out of the workspace while the program watches hears nothing more.
 */
import { offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { bash, plays, report, turnDoors } from './support/door.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { landingPush, SHOW_BRANCH, threadBranchIn } from './support/scripted.ts'
import { stack } from './support/stack.ts'
import { TerminalComputer } from './support/terminal-program.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const LONG = 60_000
const FILES = {
  'src/export.sh': '# The export of the day\nzone=UTC\nTZ=$zone date -d @0 +%H:%M\n',
  'test/export.sh': '[ "$(sh src/export.sh)" = 01:00 ] && echo right || { echo wrong; exit 1; }\n',
  'README.md': '# Shop\n\nA shop.\n\nIt exports its orders.\n',
}

const ask = (body: unknown, text: string) => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'blocked', summary: 'Changed the export.', did: 'Changed the export.', waits_on: 'Whether old exports are made again.', question: { text, suggestions: ['Yes', 'No'] } } }] })

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.describe.configure({ timeout: 600_000 })
test.afterEach(async ({ org }) => {
  await setFlag('cloud.terminal_program', '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

async function serviceToken(org: TestOrg, workspaceId: string): Promise<{ token: string; id: string }> {
  return asOwner(org, async (client) => {
    const { token, apiToken } = await client.call('orgs.apiTokens.create', { params: { orgId: org.id }, body: { name: 'CI', role: 'editor', scopes: ['threads:read', 'threads:write'], expiresInDays: 1 } })
    await client.call('orgs.apiTokens.workspaces.set', { params: { orgId: org.id, tokenId: apiToken.id }, body: { workspaceIds: [workspaceId] } })
    return { token, id: apiToken.id }
  })
}

test('from a folder with unpushed work to a pull request, and home again @slow', async ({ page, org, fakeGithub, scriptedModel, signInAs }, testInfo) => {
  const computer = new TerminalComputer()
  const seen: string[] = []
  const model = await scriptedModel(plays((body, done) => {
    if (done === 0) return bash(body, 'cat src/export.sh notes/zone.md; git status --short')
    if (done === 1) {
      seen.push(toolResultTexts(body).at(-1)!)
      return bash(body, `sed -i 's/^zone=.*/zone=Europe\\/Berlin/' src/export.sh && git add -A && git commit -qm 'Export in the time zone of the shop' && ${SHOW_BRANCH}`)
    }
    if (done === 2) return ask(body, 'Should old exports be made again?')
    if (done === 3) return bash(body, landingPush(body))
    if (done === 4) return bash(body, `gh pr create --base main --head ${threadBranchIn(toolResultTexts(body))} --title 'Export in the time zone of the shop' --body 'Old exports stay.'`)
    if (done === 5) return report(body, 'The export has the time of the shop. Old exports stay as they are.')
    return undefined
  }))
  try {
    const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model }, { name: 'shop-demo', files: FILES })
    const repo = installed.repositories[0]!.fullName
    await setFlag('cloud.terminal_program', '--allow-org', org.slug)
    await turnDoors(org, true)
    await signInAs(page, org.owner.email, '/')
    await computer.signIn(page)

    const folder = await computer.clone(fakeGithub, repo, 'shop')
    computer.put('shop/src/export.sh', FILES['src/export.sh'].replace('# The export of the day', '# The export of the day, in the time of the shop'))
    computer.put('shop/notes/zone.md', 'The shop is in Berlin.\n')
    computer.put('shop/.env', 'MADE_UP_PASSWORD=not-for-others\n')

    // ── it starts, with a question about what is not pushed ──
    const started = computer.terminal(['cloud', 'run', '--here', 'Export in the time zone of the shop', '--mode', 'manual', '--max-cost', '5', '--watch'], { cwd: folder })
    await expect.poll(() => started.screen, { timeout: LONG }).toContain('2 changed files are not pushed. Send them along? [Y/n]')
    started.type('\r')
    await expect.poll(() => started.screen, { timeout: LONG }).toContain('✓ Thread started in shop-demo')
    expect(started.screen).toMatch(/\.env: .*(key|password)/)

    // ── the command that changes something waits for a yes, which is given here ──
    /** The program shows all of a command, and then asks; the answer is typed when the question stands there. */
    const allow = async (command: RegExp) => {
      await expect.poll(() => started.screen.split('It wants to run:').at(-1), { timeout: LONG }).toMatch(new RegExp(`${command.source}[\\s\\S]*Allow it\\? .*n no: $`))
      started.type('y\r')
    }
    await allow(/git commit -qm 'Export in the time zone/)
    await expect.poll(() => started.screen, { timeout: LONG }).toContain('Should old exports be made again?')
    started.type('n\r')
    // The push and the pull request ask too
    await allow(/git push -u origin/)
    await allow(/gh pr create/)
    expect(await started.code, started.screen).toBe(0)
    await testInfo.attach('run.txt', { body: started.screen, contentType: 'text/plain' })
    const [pullRequest] = await fakeGithub.pullRequests(repo)
    expect(started.screen).toContain('The export has the time of the shop. Old exports stay as they are.')
    expect(started.screen).toMatch(new RegExp(`✓ finished, pull request #${pullRequest!.number}`))

    // The thread had the work that was not pushed, and not the file with the password
    expect(seen[0]).toContain('# The export of the day, in the time of the shop')
    expect(seen[0]).toContain('The shop is in Berlin.')
    expect(JSON.stringify(model.requests)).not.toContain('not-for-others')
    expect(computer.git('shop', 'status', '--porcelain', '--untracked-files=all')).toBe(' M src/export.sh\n?? .env\n?? notes/zone.md')

    // ── the list, and the change comes home beside what the person did meanwhile ──
    const list = JSON.parse((await computer.run(['cloud', 'list', '--json', '--org', org.slug])).out) as Array<{ id: string; state: string; title: string; door: string; cost_usd: number }>
    expect(list).toEqual([expect.objectContaining({ state: 'finished', title: 'Export in the time zone of the shop', door: 'cli' })])
    const id = list[0]!.id.slice(0, 13)
    const diff = await computer.run(['cloud', 'diff', id])
    expect(diff.out).toContain('+zone=Europe/Berlin')
    expect(diff.out).not.toContain('The shop is in Berlin.')
    computer.put('shop/README.md', FILES['README.md'].replace('A shop.', 'A shop with a garden.'))
    const applied = await computer.run(['cloud', 'apply', id], { cwd: folder })
    expect([applied.code, applied.out]).toEqual([0, '✓ 1 file changed in your folder, nothing overwritten\n'])
    expect(computer.read('shop/src/export.sh')).toBe('# The export of the day, in the time of the shop\nzone=Europe/Berlin\nTZ=$zone date -d @0 +%H:%M\n')
    expect(computer.read('shop/README.md')).toContain('with a garden')
    expect(computer.git('shop', 'log', '--format=%s', '-1')).toBe('Files for this test')

    // ── it sleeps: the change is still to be had, from its branch at the host ──
    await asOwner(org, async (client) => {
      await client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } })
      await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state, { timeout: LONG }).toBe('stopped')
    })
    computer.git('shop', 'checkout', '-q', '--', 'src/export.sh')
    const again = await computer.run(['cloud', 'apply', id], { cwd: folder })
    expect([again.code, again.out]).toEqual([0, expect.stringContaining('changed in your folder, nothing overwritten')])
    expect(computer.read('shop/src/export.sh')).toContain('zone=Europe/Berlin')

    // ── the record: who, and through which door ──
    const record = await asOwner(org, (client) => client.call('audit.list', { params: { orgId: org.id }, query: { limit: 100 } }))
    const mine = record.items.filter((one) => one.action.startsWith('cowork_thread.')).map((one) => one.action.slice('cowork_thread.'.length))
    expect(mine.toReversed()).toEqual(['requested', 'started', 'approval_answered', 'message_sent', 'approval_answered', 'approval_answered', 'ended'])
    expect(record.items.filter((one) => JSON.stringify(one).includes('"cli"')).length).toBeGreaterThan(4)
  } finally {
    await computer.close()
  }
})

test('a build server: its numbers, a question without a person, and a token that is taken back @slow', async ({ page, org, fakeGithub, scriptedModel, addMember }) => {
  const computer = new TerminalComputer()
  const model = await scriptedModel(plays((body, done, text) => {
    if (text.includes('Ask me')) return done === 0 ? ask(body, 'Which zone?') : report(body, 'Berlin it is.')
    if (text.includes('Take your time')) return { ...bash(body, 'sleep 600'), ...(done > 3 ? report(body, 'Too late.') : {}) }
    return done === 0 ? bash(body, 'sh test/export.sh; true') : report(body, 'The test says what is wrong.')
  }))
  try {
    const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model }, { name: 'shop-demo', files: FILES })
    const repo = installed.repositories[0]!.fullName
    await turnDoors(org, true)
    const { token, id: tokenId } = await serviceToken(org, workspace.id)
    const env = { NEXGILE_API: stack.web, NEXGILE_TOKEN: token }

    const done = await computer.run(['cloud', 'run', 'Look at the test', '--repo', repo, '--watch'], { env })
    expect([done.code, done.out]).toEqual([0, 'The test says what is wrong.\n'])

    // Nobody is here: it ends with a number of its own, and somebody answers with the same token from elsewhere
    const asks = await computer.run(['cloud', 'run', 'Ask me', '--repo', repo, '--watch', '--json', '--key', 'night-1'], { env })
    const lines = asks.out.trim().split('\n').map((line) => JSON.parse(line) as { type: string; id?: string; code?: number; outcome?: string; text?: string })
    expect([asks.code, lines.at(-1)]).toEqual([4, expect.objectContaining({ type: 'end', outcome: 'needs_you', code: 4 })])
    expect(lines).toContainEqual(expect.objectContaining({ type: 'question', text: 'Which zone?' }))
    const id = lines.find((one) => one.type === 'thread')!.id!
    expect((await computer.run(['cloud', 'send', id, 'Berlin'], { env })).code).toBe(0)
    const rest = await computer.run(['cloud', 'run', 'Ask me', '--repo', repo, '--watch', '--key', 'night-1'], { env })
    expect([rest.code, rest.out]).toEqual([0, 'Berlin it is.\n'])

    // A colleague who is not in the workspace: no thread, and nothing that says that there is one
    await addMember(org, 'viewer@acme.test', 'viewer')
    const { request } = await signedInRequestContext('viewer@acme.test')
    const { token: eyes } = await platformClient(request).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'eyes', scopes: ['threads:read'], expiresInDays: 1 } })
    await request.dispose()
    const theirs = { NEXGILE_API: stack.web, NEXGILE_TOKEN: eyes }
    expect(await computer.run(['cloud', 'watch', id], { env: theirs })).toMatchObject({ code: 1, out: '', said: expect.stringContaining('that you may see') })
    expect(await computer.run(['cloud', 'run', 'x', '--repo', repo], { env: theirs })).toMatchObject({ code: 1, out: '', said: expect.stringContaining('you may not start threads there') })

    // A token that may only read, of somebody who may start threads: it names the right that is missing
    const { request: owner } = await signedInRequestContext(org.owner.email)
    const { token: reads } = await platformClient(owner).call('me.apiTokens.create', { params: { orgId: org.id }, body: { name: 'reads', scopes: ['threads:read'], expiresInDays: 1 } })
    await owner.dispose()
    const reading = { NEXGILE_API: stack.web, NEXGILE_TOKEN: reads }
    expect(await computer.run(['cloud', 'logs', id], { env: reading })).toMatchObject({ code: 0, out: expect.stringContaining('> Berlin') })
    for (const args of [['run', 'x', '--repo', repo], ['send', id, 'More'], ['stop', id]]) {
      expect(await computer.run(['cloud', ...args], { env: reading }), args[0]).toMatchObject({ code: 1, out: '', said: expect.stringContaining('threads:write') })
    }

    // Ctrl+C leaves the thread at work; a token that is taken back ends the watching at once, with words
    const long = computer.start(['cloud', 'run', 'Take your time', '--repo', repo, '--watch', '--json'], { env })
    await expect.poll(() => long.out, { timeout: LONG }).toContain('"state":"working"')
    const at = (JSON.parse(long.out.split('\n')[0]!) as { id: string }).id
    long.kill('SIGINT')
    expect(await long.code).toBe(130)
    const watching = computer.start(['cloud', 'watch', at], { env })
    await expect.poll(async () => (JSON.parse((await computer.run(['cloud', 'list', '--json', '--state', 'working', '--org', org.slug], { env })).out) as unknown[]).length, { timeout: LONG }).toBe(1)
    await asOwner(org, (client) => client.call('orgs.apiTokens.revoke', { params: { orgId: org.id, tokenId } }))
    expect(await watching.code).toBe(1)
    expect(watching.said).toContain('does not know the token in NEXGILE_TOKEN')
    expect(`${watching.said}${watching.out}${long.said}${done.said}`).not.toContain(token)
  } finally {
    await computer.close()
  }
})

test('each person does with the program what their role allows, and nothing once they are taken out @slow', async ({ page, org, fakeGithub, scriptedModel, addMember }) => {
  const computer = new TerminalComputer()
  const model = await scriptedModel(plays((body, done) => (done < 3 ? bash(body, 'sleep 600') : report(body, 'Too late.'))))
  const made: Array<() => Promise<unknown>> = []
  const tokenOf = async (email: string, orgId?: string) => {
    const { request } = await signedInRequestContext(email)
    const client = platformClient(request)
    const own = orgId ?? (await client.call('orgs.list', {})).items[0]!.id
    const { token, apiToken } = await client.call('me.apiTokens.create', { params: { orgId: own }, body: { name: `terminal ${org.slug}`, scopes: ['threads:read', 'threads:write'], expiresInDays: 1 } })
    made.push(async () => {
      if (orgId === undefined) await client.call('me.apiTokens.revoke', { params: { orgId: own, tokenId: apiToken.id } })
      await request.dispose()
    })
    return { NEXGILE_API: stack.web, NEXGILE_TOKEN: token }
  }
  try {
    const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model }, { name: 'shop-demo', files: FILES })
    const repo = installed.repositories[0]!.fullName
    await turnDoors(org, true)
    const people = [['admin@acme.test', 'admin', 'editor'], ['editor@acme.test', 'editor', 'editor'], ['member@acme.test', 'editor', 'editor'], ['viewer@acme.test', 'viewer', 'viewer']] as const
    const ids = new Map<string, string>()
    for (const [email, role] of people) ids.set(email, await addMember(org, email, role))
    await asOwner(org, async (client) => {
      for (const [email, , role] of people) await client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: ids.get(email)! }, body: { role } })
    })

    const owner = await tokenOf(org.owner.email, org.id)
    const began = await computer.run(['cloud', 'run', 'Take your time', '--repo', repo, '--json'], { env: owner })
    const { id } = JSON.parse(began.out) as { id: string }
    const state = async () => (JSON.parse((await computer.run(['cloud', 'list', '--json'], { env: owner })).out) as Array<{ id: string; state: string }>).find((one) => one.id === id)!.state
    await expect.poll(state, { timeout: LONG }).toBe('working')

    // Those who may work there start a thread of their own, write into the one of a colleague, and stop theirs
    const tokens: Array<Awaited<ReturnType<typeof tokenOf>>> = []
    for (const email of ['admin@acme.test', 'editor@acme.test', 'member@acme.test']) {
      const env = await tokenOf(email, org.id)
      tokens.push(env)
      const own = await computer.run(['cloud', 'run', `For ${email}`, '--repo', repo, '--json'], { env })
      expect([email, own.code, own.said]).toEqual([email, 0, ''])
      expect([email, (await computer.run(['cloud', 'send', id, `Hello from ${email}`], { env })).code]).toEqual([email, 0])
      expect([email, (await computer.run(['cloud', 'stop', (JSON.parse(own.out) as { id: string }).id], { env })).code]).toEqual([email, 0])
    }

    // A viewer follows it, and each of the words that would change something is refused, in words
    const eyes = await tokenOf('viewer@acme.test', org.id)
    expect((await computer.run(['cloud', 'list', '--json'], { env: eyes })).out).toBe('[]\n')
    expect((await computer.run(['cloud', 'list', '--json', '--everyone'], { env: eyes })).out).toContain(id)
    expect(await computer.run(['cloud', 'logs', id], { env: eyes })).toMatchObject({ code: 0, out: expect.stringContaining('> Take your time') })
    for (const args of [['run', 'x', '--repo', repo], ['send', id, 'x'], ['stop', id]]) {
      const refused = await computer.run(['cloud', ...args], { env: eyes })
      expect([args[0], refused.code, refused.out]).toEqual([args[0], 1, ''])
      expect(refused.said).toMatch(args[0] === 'run' ? 'you may not start threads there' : 'You do not have permission to do this.')
    }

    // Somebody of another organisation: nothing of this one, not even that it exists
    const grace = await tokenOf('owner@globex.test')
    for (const args of [['list', '--everyone'], ['logs', id], ['send', id, 'x'], ['stop', id], ['diff', id], ['list', '--org', org.slug]]) {
      const answer = await computer.run(['cloud', ...args], { env: grace })
      expect(`${answer.out}${answer.said}`).not.toMatch(/Take your time|shop-demo|E2E/)
      if (args[1] !== '--everyone') expect([args.join(' '), answer.code === 0]).toEqual([args.join(' '), false])
    }
    expect(await state()).toBe('working')

    // Taken out of the workspace while the program watches, and out of the organisation: it ends with words, and the thread goes on
    const [eddie, mia] = tokens.slice(1) as [typeof owner, typeof owner]
    const watching = [eddie, mia].map((env) => computer.start(['cloud', 'watch', id, '--json'], { env }))
    for (const one of watching) await expect.poll(() => one.out, { timeout: LONG }).toContain('"state":"working"')
    await asOwner(org, async (client) => {
      await client.call('workspaces.access.remove', { params: { orgId: org.id, workspaceId: workspace.id, userId: ids.get('editor@acme.test')! } })
      await client.call('orgs.members.remove', { params: { orgId: org.id, userId: ids.get('member@acme.test')! } })
    })
    expect(await Promise.all(watching.map((one) => one.code))).toEqual([1, 1])
    expect(watching.map((one) => one.said)).toEqual(['This thread was not found.\n', expect.stringContaining('does not know the token in NEXGILE_TOKEN')])
    expect(await computer.run(['cloud', 'send', id, 'Still here'], { env: eddie })).toMatchObject({ code: 1, said: expect.stringContaining('that you may see') })
    expect((await computer.run(['cloud', 'send', id, 'Still here'], { env: mia })).code).toBe(1)
    expect(await state()).toBe('working')
  } finally {
    for (const end of made) await end()
    await computer.close()
  }
})
