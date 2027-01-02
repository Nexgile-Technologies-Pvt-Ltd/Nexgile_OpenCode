/**
 * MCH-11 (#2336): a person works on a page in a workspace on a machine of the organisation: the program itself, a container of the real runner image, and the way of
 * the web app to it. What ./native.integration.ts does on a Windows and a Mac, here on Linux, where everybody can run it.
 * Skipped with a printed reason without Docker or without the image.
 */
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { machinesWorld, until, type MachinesWorld } from './machines-world.ts'
import { pageOf } from './page-of-a-person.ts'
import { docker, heard, Program, REAL_IMAGE, withoutDocker } from './real-program.ts'

setDefaultTimeout(300_000)

let m: MachinesWorld | null = null
let program: Program | null = null
let tick: ReturnType<typeof setInterval> | undefined

afterAll(async () => {
  clearInterval(tick)
  await program?.stop()
  await program?.run('remove', '--yes')
  if (program) await removeFolder(program.folder, 20_000)
  await m?.close()
})

test('a person opens the page, and what they type in its terminal runs on the disk there; nobody else gets in', async () => {
  const skip = await withoutDocker()
  if (skip) return console.warn(`[page] skipped: ${skip}`)
  m = await machinesWorld('page', { hasPages: true, runners: { startTimeoutSeconds: 120, stopGraceSeconds: 5 } })
  const { w, ctx, copies, network } = m
  w.clock.now = Date.now()
  tick = setInterval(() => void (w.clock.now = Date.now()), 50)
  program = new Program(network.url, { image: REAL_IMAGE })
  await program.join(m)
  await heard(program, until(async () => (await m!.shown(program!.machineId)).isReady, 60_000, 'the machine is ready', 250))

  const [org, editor] = [ctx.orgA.id, ctx.members.A.editor]
  const [installation, repository, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date()]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${org}, 'github', '4711', 'page', 'organization', 'selected', ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${org}, ${installation}, 'github', '4712', 'page/app', 'main', true, 'https://github.com/page/app', 'https://github.com/page/app.git', ${at})`
  const { app, runners } = copies[0]!
  const made = await app.call(editor, 'POST', `/api/v1/orgs/${org}/workspaces`, { name: 'Shop', repositoryIds: [repository], runsOn: 'own_machines' })
  expect([made.status, made.text]).toEqual([201, expect.any(String)])
  const id = made.body.workspace.id as string
  const state = async () => ((await w.t.admin`select state from workspaces where id = ${id}`) as Array<{ state: string }>)[0]!.state
  await heard(program, until(async () => (await runners.reconciler!.reconcileOne(org, id), (await state()) === 'running'), 120_000, 'it is running', 250))

  const { page, session } = await pageOf(m, editor, id, '/data/workspace')
  await page.invoke('terminal:write', session, 'echo "$((40 + 2)) written" > page.txt\r')
  const inThere = async () => (await docker('exec', `nexgile-runner-${((await w.t.admin`select id from runner_instances where workspace_id = ${id}`) as Array<{ id: string }>)[0]!.id}`, 'cat', '/data/workspace/page.txt')).stdout.trim()
  await until(async () => (await inThere()) === '42 written', 30_000, 'the command ran there', 250)
  await page.close()

  // somebody of another organisation, and a colleague to whom nobody gave it
  for (const who of [ctx.members.B.owner, ctx.members.A.viewer]) await expect(pageOf(m, who, id, '/data/workspace')).rejects.toThrow('handshake refused')
})
