/**
 * The long walk (LST-3, #2403): a company forbids things, and eight people try them all the same, at the same time, through every door that needs a workspace that
 * runs. Each field of the table (`infra/tests/doors-and-rules/table.ts`) with `at: 'stack'` or `'both'` is tried here: the door opens, the rule is set and the door
 * says no for the reason of this rule, the rule is taken back and the door opens again. Once the rules are set as the pages do it, once with the API for settings.
 *
 * Six workspaces run at once. Whose rule it is, is whose name stands below; everybody else goes on working meanwhile.
 *
 * It starts more threads for one person than a person may start in an hour, so the stack needs `HND_CLOUD_RUNS_PER_PERSON_PER_HOUR=1000`,
 * `HND_CLOUD_RUNS_ACTIVE_PER_ORG=60` and `HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD=10000` in `infra/.env.local` before it starts.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext } from '@playwright/test'
import type { CoworkThreadDoor, Workspace } from '@nexgile/platform-client'
import { pageOf as pageOfTheWalk, type Phase, type Read, type Tried } from '../../../../infra/tests/doors-and-rules/page.ts'
import { FIELDS, DOOR_IDS, RULE_IDS, type DoorId, type RuleId } from '../../../../infra/tests/doors-and-rules/table.ts'
import { FORBIDDEN_WORDS, RULES_SET, WAYS, type Ground, type Way } from '../../../../infra/tests/doors-and-rules/rules.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { seedSpend } from '../support/budgets.ts'
import { doorOf, turnDoors } from '../support/door.ts'
import { askFrom } from '../support/elsewhere.ts'
import { expect, test } from '../support/fixtures.ts'
import { unlinkGithub } from '../support/git-accounts.ts'
import { REPO_ROOT } from '../support/people.ts'
import { linkMyGithub } from '../support/pull-requests.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { CONNECTION_LOST, en } from '../support/session-checks.ts'
import { allowFakeOAuth, FAKE_OAUTH_HOST } from '../support/sources.ts'
import { stack } from '../support/stack.ts'
import { TerminalComputer } from '../support/terminal-program.ts'
import { literal, systemSql } from '../specs/support/chat-turns.ts'
import { addDesk, chooseWhose, saysWho, turnOwnSignInsOn } from '../support/ticket-desk.ts'
import { asOwner, deleteWorkspaces, shareModel } from '../support/workspace.ts'
import { BY_HAND } from './by-hand.ts'
import { ELSEWHERE, ELSEWHERE_HOST, insideOf, letsIn, mergeFor, officeOf, openLine, personOf, plantPlugin, platformAway, signsComputerIn, told, tokenAsks, tokenOf, trust, walkingModel, type Knock, type Line, type Person, type Try } from './company.ts'

const THREADS_AN_HOUR = 1_000
/** So much of one person works in one workspace at once: each agent is a program of its own, a door from outside starts two, and the smallest machine has room for seven. */
const AGENTS_AT_ONCE = 3
/** The record says these once an hour for a person or a chat (docs/cloud/allowed-addresses.md, docs/cloud/repository-rights.md, docs/cloud/rule-sets.md). */
const ONCE_AN_HOUR = (row: string, door: DoorId): boolean => row === 'authz.denied address_refused' || row === 'authz.denied repository_rights' || ((door === 'schedule' || door === 'ssh') && row.startsWith('workspace.work_refused'))
const HOUR = 3_600_000
const mayStart = (): number => {
  try {
    return Number(/^HND_CLOUD_RUNS_PER_PERSON_PER_HOUR=(\d+)/m.exec(readFileSync(join(REPO_ROOT, 'infra', '.env.local'), 'utf8'))?.[1] ?? 20)
  } catch {
    return 20
  }
}
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.skip(mayStart() < THREADS_AN_HOUR, 'one person starts more threads here than the stack allows in an hour: see the top of this file')
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const OFFICE = '127.0.0.1'
const HOME = '127.0.0.80'
const SWITCHES = ['cloud.own_roles', 'cloud.ip_list', 'cloud.person_budgets', 'cloud.rule_sets', 'cloud.plugin_rules', 'cloud.settings_api', 'cloud.message_rules', 'cloud.previews', 'cloud.task_starts', 'cloud.person_commits', 'cloud.shared_chats', 'cloud.terminal_program', 'cloud.tunnels', 'cloud.repository_rights']
/** The doors through which a thread comes from outside, by the name that the table has for them. */
const OUTSIDE: Partial<Record<DoorId, CoworkThreadDoor>> = { api: 'api', mcp: 'mcp', slack: 'slack', teams: 'teams', comment: 'comment', ticket: 'ticket', finding: 'security', alert: 'alert', voice: 'voice' }
const APP = 'Basket of the shop'

/** One workspace of the walk, and what is inside it. */
interface Room { workspace: Workspace; engine: string; projectId: string; owner: Person; line: Line; watched?: Line; chat: string; app?: string; tasks: Record<string, string>; addresses: Record<string, string> }
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** Looks again and again until there is something, or the time is over. */
async function until<T>(look: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms: number): Promise<T | null> {
  for (const end = Date.now() + ms; ; await wait(500)) {
    const found = await look()
    if (found) return found
    if (Date.now() > end) return null
  }
}

/** A part of the walk, for whoever repairs something: `WALK_RULES=set,source WALK_DOORS=page,api WALK_WAYS=pages`. */
const part = <T extends string>(name: string, all: readonly T[]): readonly T[] => (process.env[name] ? all.filter((one) => process.env[name]!.split(',').includes(one)) : all)
// whoever leaves goes last
const RULES_TRIED = [...part('WALK_RULES', RULE_IDS)].sort((a, b) => Number(a === 'left') - Number(b === 'left'))

test('what a company forbids is refused at every door for the reason of its rule, and works again when it is allowed', async ({ page, org, addMember, signInAs, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(5_400_000)
  page.setDefaultTimeout(60_000)
  consoleGuard.allow(CONNECTION_LOST)
  const model = walkingModel((label) => (label.startsWith('max') ? ['merge'] : label.startsWith('nora') ? ['reach', 'web', 'desk', 'plugin'] : label.startsWith('olivia') ? ['reach', 'web'] : []) satisfies Try[])

  // ── the company ──────────────────────────────────────────────────────────
  await platformScript(['scripts/plans.ts', 'upsert', '--file', 'test/fixtures/plans/dev-plans.json'])
  await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'sso-test', '--override', 'workspaces.max=20', '--override', 'runners.running.max=20', '--override', 'members.max=50', '--operator', 'e2e'])
  for (const flag of SWITCHES) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
  await turnOwnSignInsOn(org)
  await turnDoors(org, true)
  await shareModel(org, await scriptedModel(model.respond))
  await allowFakeOAuth(org)
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const repository = installed.repositories[0]!

  const tag = org.slug.replaceAll(/[^a-z0-9]/g, '')
  const joins = async (name: string, from = OFFICE, domain = `strict-${tag}.test`): Promise<Person> => {
    const email = `${name.toLowerCase()}@${domain}`
    await addMember(org, email, 'editor')
    return personOf(name, email, from)
  }
  const olivia = await personOf('Olivia', org.owner.email, OFFICE)
  const domain = `sso-${tag}.test`
  const [rita, max, hanna, ben, pia, leo, sami, nora, quinn] = [await joins('Rita'), await joins('Max'), await joins('Hanna', HOME), await joins('Ben'), await joins('Pia'), await joins('Leo'), await joins('Sami', OFFICE, domain), await joins('Nora'), await joins('Quinn')]
  const WHO: Readonly<Record<RuleId, Person>> = { right: rita, merge: max, address: hanna, budget: ben, place: pia, left: leo, 'sign-in': sami, set: nora, message: nora, source: nora, plugin: nora, repository: quinn }

  // at the Git host everybody has an account that reads the repository, and Quinn has linked none
  if (RULES_TRIED.includes('repository')) {
    const known = [olivia, rita, max, hanna, ben, pia, leo, sami, nora]
    for (const { name } of known) await fakeGithub.setCollaboratorRole(repository.fullName, `${name.toLowerCase()}-${tag}`, 'read')
    await systemSql([`insert into user_git_identities (user_id, provider, host_user_id, login) values ${known.map(({ userId, name }, i) => `('${userId}', 'github', ${Date.now() * 100 + i}, ${literal(`${name.toLowerCase()}-${tag}`)})`).join(', ')}
      on conflict (user_id, provider) do update set host_user_id = excluded.host_user_id, login = excluded.login`])
  }

  // the company's own sign-in is connected, and nobody has to use it yet
  await signInAs(page, org.owner.email, `/o/${org.slug}/settings/sso`, { fresh: true })
  await page.getByLabel(en('web.sso.domains.addLabel'), { exact: true }).fill(domain)
  await page.locator('[data-sso-domain-add]').click()
  await page.locator(`[data-sso-domain="${domain}"]`).getByRole('button', { name: en('web.sso.domains.verify') }).click()
  await expect(page.locator(`[data-sso-domain="${domain}"]`)).toHaveAttribute('data-state', 'verified')
  await page.locator('[data-sso-provider-new]').click()
  for (const [field, value] of [['displayName', 'Development sign-in'], ['issuer', stack.oidc], ['clientId', 'nexgile-web-dev'], ['clientSecret', 'dev-only']] as const) await page.getByLabel(en(`web.sso.providers.form.${field}`), { exact: true }).fill(value)
  await page.locator('[data-sso-provider-create]').click()
  const provider = page.locator('[data-sso-provider]')
  await provider.getByRole('button', { name: en('web.sso.providers.action.test') }).click()
  await expect(provider).toHaveAttribute('data-state', 'tested', { timeout: 20_000 })
  await provider.getByRole('button', { name: en('web.sso.providers.action.activate') }).click()
  await expect(provider).toHaveAttribute('data-state', 'active')

  // ── their workspaces ─────────────────────────────────────────────────────
  const at = `/api/v1/orgs/${org.id}`
  const makes = async (owner: Person): Promise<Workspace> => {
    const made = await owner.ask('POST', `${at}/workspaces`, { name: `${owner.name}'s work`, repositoryIds: [repository.id], resourceClass: 'small' })
    if (made.status !== 201) throw new Error(`${owner.name} got no workspace: ${told(made)}`)
    return made.body.workspace
  }
  const runs = async (owner: Person, workspace: Workspace): Promise<Room> => {
    await expect.poll(async () => (await owner.ask('GET', `${at}/workspaces/${workspace.id}`)).body.workspace.state, { timeout: 240_000, intervals: [1_000], message: `the workspace of ${owner.name} runs` }).toBe('running')
    // a page tries again by itself while a workspace that has just begun does not answer yet
    const line = await until(() => openLine(owner, org.id, workspace.id).catch(() => null), 60_000)
    if (!line) throw new Error(`the workspace of ${owner.name} does not answer`)
    await expect.poll(async () => (await line.call('cloud-workspace:get-status')).repositories.length, { timeout: 120_000 }).toBeGreaterThan(0)
    const { engine, projectId } = await insideOf(line)
    await trust(line)
    return { workspace, engine, projectId, owner, line, chat: '', tasks: {}, addresses: {} }
  }
  const owners = { olivia, rita, max, ben, nora, leo, quinn }
  const rooms = {} as Record<keyof typeof owners, Room>
  const isTried = (name: keyof typeof owners) => name === 'olivia' || RULES_TRIED.some((rule) => WHO[rule] === owners[name])
  // one after the other: what a workspace needs at its start is what this machine has least of
  for (const [name, owner] of Object.entries(owners) as Array<[keyof typeof owners, Person]>) if (isTried(name)) rooms[name] = await runs(owner, await makes(owner))
  if (rooms.quinn) expect(told(await quinn.ask('PUT', `${at}/workspaces/${rooms.quinn.workspace.id}/access/${olivia.userId}`, { role: 'editor' }))).toMatch(/^20/)
  for (const guest of [hanna, pia, sami, leo, quinn]) expect(told(await olivia.ask('PUT', `${at}/workspaces/${rooms.olivia.workspace.id}/access/${guest.userId}`, { role: 'editor' }))).toMatch(/^20/)
  // two whose rule goes with them into the workspace of somebody else; Ben has no place where he writes in a shared chat
  const hosts = { max: rooms.olivia, ben: rooms.max ?? rooms.rita ?? rooms.nora }
  for (const [guest, host] of [[max, hosts.max], [ben, hosts.ben]] as const) if (host) expect(told(await host.owner.ask('PUT', `${at}/workspaces/${host.workspace.id}/access/${guest.userId}`, { role: 'editor' }))).toMatch(/^20/)
  // whoever says how a source is used works where it is
  if (isTried('nora')) expect(told(await nora.ask('PUT', `${at}/workspaces/${rooms.nora.workspace.id}/access/${olivia.userId}`, { role: 'editor' }))).toMatch(/^20/)

  /** An app runs in the workspace, and its owner has an address for it. */
  const shows = async (room: Room, audience: 'workspace' | 'org'): Promise<{ status: number; body: any; text: string }> => {
    const { id } = await room.line.call<{ id: string }>('sessions:create', room.engine, { permissionMode: 'allow-all', projectId: room.projectId })
    await room.line.call('terminal:open', id, { cols: 200, rows: 40 })
    await room.line.call('terminal:write', id, `bun -e 'Bun.serve({ port: 5173, fetch: () => new Response("${APP}") })' &\r`)
    const answer = await until(async () => {
      const made = await room.owner.ask('POST', `${at}/workspaces/${room.workspace.id}/previews`, { port: 5173, sessionId: id, audience })
      return made.status < 300 ? made : null
    }, 60_000)
    if (!answer) throw new Error(`no address for the app of ${room.owner.name}`)
    return answer
  }
  for (const name of ['olivia', 'rita', 'nora'] as const) if (isTried(name)) rooms[name].app = (await shows(rooms[name], name === 'nora' ? 'org' : 'workspace')).body.preview.name

  // tasks that begin by themselves each minute, and tasks with an address
  const task = async (room: Room, label: string, more: string, cron: string) => {
    const { id } = await room.line.call<{ id: string }>('automations:createSchedule', { workspaceId: room.engine, name: label, prompt: `Do the walk ${label}${more}.`, cron, permissionMode: 'guarded' })
    room.tasks[label] = id
    // the usual limits would answer for the rule: an address starts six runs an hour, and a task that is refused twenty times in a row switches itself off
    const { limits } = await room.line.call<{ limits: Record<string, unknown> }>('automations:getLimits', room.engine, id)
    await room.line.call('automations:setLimits', room.engine, id, { ...limits, perHour: 1_000, perDay: 1_000, offAfter: 1_000 }, limits)
  }
  const EACH_MINUTE = '* * * * *'
  const NEVER = '0 0 1 1 *'
  for (const [name, label, more, cron] of [
    ['rita', 'rita-schedule', '', EACH_MINUTE], ['max', 'max-schedule', '', EACH_MINUTE], ['ben', 'ben-schedule', '', EACH_MINUTE], ['leo', 'leo-schedule', '', EACH_MINUTE], ['quinn', 'quinn-schedule', '', EACH_MINUTE],
    ['nora', 'nora-schedule', '', EACH_MINUTE], ['nora', 'words-schedule', ` for ${FORBIDDEN_WORDS}`, EACH_MINUTE], ['max', 'max-address', '', NEVER], ['nora', 'nora-address', '', NEVER], ['nora', 'words-address', '', NEVER],
  ] as const) if (isTried(name)) await task(rooms[name], label, more, cron)
  for (const [name, label] of [['max', 'max-address'], ['nora', 'nora-address'], ['nora', 'words-address']] as const) {
    if (!isTried(name)) continue
    const { workspace, tasks, owner } = rooms[name]
    const made = await until(async () => {
      const answer = await owner.ask('POST', `${at}/workspaces/${workspace.id}/tasks/${tasks[label]}/address`, { madeAt: null })
      return answer.status < 300 ? answer : null
    }, 60_000)
    rooms[name].addresses[label] = made!.body.url
  }

  // the ticket desk is a source that takes each person with their own account
  const desk = !isTried('nora') ? '' : await addDesk({ call: (channel, ...args) => rooms.nora.line.call(channel, ...args), events: async () => [] }, rooms.nora.engine)
  const deskId = !isTried('nora') ? '' : await chooseWhose(org, rooms.nora.workspace, desk, 'own', true)
  const signsIn = async () => {
    const begun = await nora.ask('POST', `/api/v1/me/source-sign-ins/${org.id}/${deskId}`, {})
    if (begun.status >= 300) throw new Error(told(begun))
    const context = await page.context().browser()!.newContext()
    const window = await context.newPage()
    window.setDefaultTimeout(60 * SECOND)
    await signInAs(window, nora.email, '/')
    await window.goto(begun.body.url)
    await saysWho(window, 'mia@tickets.test')
    await window.waitForURL((url) => url.origin === new URL(stack.web).origin)
    await context.close()
  }

  // ── the doors ────────────────────────────────────────────────────────────
  const roomOf = (who: Person): Room => Object.values(rooms).find((room) => room.owner === who && who !== olivia) ?? rooms.olivia
  /** Leo, Quinn and the guests work in Olivia's workspace; what begins by itself is in their own. */
  const worksIn = (who: Person): Room => (who === leo || who === quinn ? rooms.olivia : roomOf(who))
  /** The pages that somebody left open. */
  const open = new Map<string, Line>()
  const passes = new Map<Person, string>()
  const SECOND = 1_000

  async function chat(who: Person, label: string, more = '', room = worksIn(who)): Promise<Knock> {
    const { workspace, engine, projectId } = room
    const page = `${who.userId} ${workspace.id}`
    const since = Date.now()
    const said: string[] = []
    let through = false
    const tries = async (line: Line): Promise<void> => {
      const { id } = await line.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', projectId })
      await line.call('sessions:sendMessage', id, `Do the walk ${label}${more}.`)
      const came = await until(async () => {
        if (model.round(label, since)?.done) return 'round'
        const wrong = line.events.find(({ args }) => JSON.stringify(args).includes(id) && /"type":"(?:typed_)?error"|"budgetEnd":/.test(JSON.stringify(args)))
        return wrong ? JSON.stringify(wrong.args) : null
      }, 120 * SECOND)
      if (came === 'round') through = true
      else said.push(came ?? 'nothing for two minutes')
    }
    // the page that was open before, then a new one
    const before = open.get(page)
    if (before) await tries(before).catch((error) => said.push(words(error)))
    if (!through) {
      try {
        const line = await openLine(who, org.id, workspace.id)
        await line.call('window:switchWorkspace', engine)
        open.set(page, line)
        await tries(line)
      } catch (error) {
        said.push(words(error))
      }
    }
    return { through, says: said.join(' | ') }
  }

  /** The page of the owner of a workspace: opened again when a rule ended it. */
  const pageOf = async (room: Room): Promise<Line> => {
    if (room.line.closed === null) return room.line
    room.line = await openLine(room.owner, org.id, room.workspace.id)
    await room.line.call('window:switchWorkspace', room.engine)
    return room.line
  }

  /** In a chat that its owner began, so that nothing but the terminal is asked for. */
  async function types(who: Person, command: string, done: RegExp, room = worksIn(who)): Promise<Knock> {
    const { workspace, engine } = room
    let line: Line | undefined
    try {
      const id = await (await pageOf(room)).call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', projectId: room.projectId }).then((chat) => chat.id, () => room.chat)
      room.chat = id
      line = await openLine(who, org.id, workspace.id)
      await line.call('window:switchWorkspace', engine)
      await line.call('terminal:open', id, { cols: 220, rows: 50 })
      await line.call('terminal:write', id, `${command}; echo end-$((40+2))\r`)
      const text = await until(async () => {
        const { text } = await line!.call<{ text: string }>('terminal:getOutput', id)
        return /end-42/.test(text) ? text : null
      }, 60 * SECOND)
      // a workspace keeps so many terminals open at once, and each try opens one
      await line.call('terminal:close', id)
      return { through: done.test(text ?? ''), says: text ?? 'the terminal said nothing' }
    } catch (error) {
      return { through: false, says: words(error) }
    } finally {
      line?.close()
    }
  }

  /** With `ssh` on their own computer, which is signed in since the first time. */
  const computers = new Map<Person, Promise<TerminalComputer>>()
  async function typesAfar(who: Person, command: string, done: RegExp, room = worksIn(who)): Promise<Knock> {
    if (!computers.has(who)) computers.set(who, letsIn(new TerminalComputer(), who))
    const { out, said } = await (await computers.get(who)!).run(['cloud', 'ssh', room.workspace.id, '--', command])
    return { through: done.test(out), says: `${out} ${said}` }
  }

  async function opensApp(who: Person): Promise<Knock> {
    const room = worksIn(who)
    const said: string[] = []
    if (room.owner === who) {
      // whoever loses the right to share loses their addresses too, and makes a new one once they have it again
      const made = await who.ask('POST', `${at}/workspaces/${room.workspace.id}/previews`, { port: 5173, audience: who === nora ? 'org' : 'workspace' })
      if (made.status < 300) room.app = made.body.preview.name
      else said.push(told(made))
    }
    // the address that they had is asked as well, whatever the answer to a new one is
    const name = room.app!
    const host = `${name}.previews.localhost:${new URL(stack.api).port}`
    const visits = async (path: string, cookie?: string) => {
      const { status, headers, body } = await askFrom(who.from, path, { headers: { host, accept: 'text/html', ...(cookie ? { cookie } : {}) } })
      return { status, text: body.toString('utf8'), cookie: [headers['set-cookie'] ?? []].flat().map((one) => one.split(';')[0]).join('; ') }
    }
    // the page that was open before
    const pass = passes.get(who)
    if (pass) {
      const { status, text } = await visits('/', pass)
      if (text.includes(APP)) return { through: true, says: '' }
      said.push(`${status} ${/<h1[^>]*>([^<]*)/.exec(text)?.[1] ?? text.slice(0, 120)}`)
    }
    const answer = await who.ask('POST', '/api/v1/me/previews/open', { name, seen: true })
    if (answer.body?.state !== 'open') return { through: false, says: [...said, told(answer)].join(' | ') }
    const url = new URL(answer.body.url)
    const { cookie } = await visits(`${url.pathname}${url.search}`)
    const { status, text } = await visits('/', cookie)
    passes.set(who, cookie)
    return { through: text.includes(APP), says: [...said, `${status} ${/<h1[^>]*>([^<]*)/.exec(text)?.[1] ?? text.slice(0, 200)}`].join(' | ') }
  }

  /** A small workspace has memory for a few agents at once. */
  const AT_ONCE = 3
  const busy = new Map<Room, { now: number; next: Array<() => void> }>()
  async function inTurn(room: Room, knock: () => Promise<Knock>): Promise<Knock> {
    const line = busy.get(room) ?? { now: 0, next: [] }
    busy.set(room, line)
    if (line.now >= AT_ONCE) await new Promise<void>((go) => line.next.push(go))
    else line.now++
    try {
      return await knock()
    } finally {
      const next = line.next.shift()
      if (next) next()
      else line.now--
    }
  }
  /** Whoever works in the workspace says yes to everything that a thread asks there: a yes gives nobody a right. */
  async function saysYes(room: Room): Promise<void> {
    const line = await pageOf(room)
    const chats = await line.call<Array<{ id: string; pendingPermissions?: Array<{ requestId: string }> }>>('sessions:get')
    for (const { id, pendingPermissions = [] } of chats) for (const { requestId } of pendingPermissions) await line.call('sessions:respondToPermission', id, requestId, true, false)
  }

  let keys = 0
  async function fromOutside(who: Person, id: DoorId, label: string, more = ''): Promise<Knock> {
    const room = roomOf(who)
    const { workspace } = room
    const since = Date.now()
    const door = doorOf({ orgId: org.id, userId: who.userId, door: OUTSIDE[id]!, fromName: 'walk' })
    try {
      const { thread } = await door.start({ key: `walk-${++keys}`, task: `Do the walk ${label}${more}.`, title: label, workspaceId: workspace.id, repository: repository.id })
      const ended = await until(async () => {
        if (model.round(label, since)?.done) return 'round'
        const now = await door.read(thread.id)
        if (now.state === 'needs_you' && now.question?.needs === 'approval') return void (await saysYes(room).catch(() => undefined))
        return ['failed', 'stopped', 'needs_you'].includes(now.state) ? `${now.state} ${now.error?.code ?? ''} ${now.error?.message ?? ''} ${JSON.stringify(now.question ?? '')} ${now.report ?? ''}` : null
      }, 300 * SECOND)
      return { through: ended === 'round', says: ended ?? 'nothing for five minutes' }
    } catch (error) {
      return { through: false, says: words(error) }
    }
  }

  /** The door for programs itself, over the network, from where the person is: with a token that they made, or from their computer, which signed in once. */
  const tokens = new Map<string, Promise<() => Promise<string>>>()
  async function withToken(who: Person, by: 'token' | 'computer', label: string, { more = '', from = who.from, room = roomOf(who) }: { more?: string; from?: string; room?: Room } = {}): Promise<Knock> {
    const key = `${by} ${who.userId}`
    if (!tokens.has(key)) tokens.set(key, by === 'computer' ? signsComputerIn(who) : tokenOf(who, org.id, ['threads:read', 'threads:write'], 'Threads of the long walk').then((token) => async () => token))
    const signedIn = await tokens.get(key)!
    const asks = async (method: string, path: string, body?: unknown) => tokenAsks(await signedIn(), method, `${at}/threads${path}`, body, from)
    const since = Date.now()
    try {
      const made = await asks('POST', '', { workspaceId: room.workspace.id, repository: repository.fullName, task: `Do the walk ${label}${more}.`, title: label })
      if (made.status >= 300) return { through: false, says: told(made) }
      const ended = await until(async () => {
        if (model.round(label, since)?.done) return 'round'
        const { body } = await asks('GET', `/${made.body.id}`)
        if (body?.state === 'needs_you' && body.question?.needs === 'approval') return void (await saysYes(room).catch(() => undefined))
        return ['failed', 'stopped', 'needs_you'].includes(body?.state) ? JSON.stringify(body).slice(0, 700) : null
      }, 300 * SECOND)
      return { through: ended === 'round', says: ended ?? 'nothing for five minutes' }
    } catch (error) {
      return { through: false, says: words(error) }
    }
  }

  /** Each person writes in one chat of Olivia's workspace, in which most of them have no place: she shares it with them, and again when it is not shared any more. */
  const given = new Map<Person, string>()
  async function writesInShared(who: Person, label: string, more = ''): Promise<Knock> {
    const { line, engine, projectId, workspace } = rooms.olivia
    if (!given.has(who)) {
      const { id: chatId } = await line.call<{ id: string }>('sessions:create', engine, { permissionMode: 'allow-all', projectId })
      const made = await olivia.ask('PUT', `${at}/workspaces/${workspace.id}/shared-chats/${chatId}/people`, { to: { userId: who.userId }, can: 'write', until: null, was: null })
      if (made.status !== 200) return { through: false, says: `not shared: ${told(made)}` }
      given.set(who, made.body.id)
    }
    const [since, path] = [Date.now(), `${at}/shared-chats/${given.get(who)}`]
    const sent = await who.ask('POST', `${path}/messages`, { id: crypto.randomUUID(), text: `Do the walk ${label}${more}.` })
    if (sent.status >= 300) return { through: false, says: told(sent) }
    // whoever writes there sees only the copy of the chat
    const came = await until(async () => {
      if (model.round(label, since)?.done) return 'round'
      const { body } = await who.ask('GET', `${path}/entries`)
      const wrong = (body?.entries ?? []).filter(({ entry }: { entry: { type: string; at: number } }) => entry.type === 'error' && entry.at >= since)
      return wrong.length > 0 ? JSON.stringify(wrong) : null
    }, 120 * SECOND)
    return { through: came === 'round', says: came ?? `nothing for two minutes: ${told(await who.ask('GET', `${path}/entries`))}` }
  }

  /** The list of a task, also of somebody whose own workspace is closed for them: Olivia has a place there. */
  const lists = async (room: Room): Promise<Line> => {
    const own = await pageOf(room).catch((error: unknown) => {
      if (room.owner !== quinn) throw error
      return null
    })
    if (own) return own
    if (!room.watched || room.watched.closed !== null) {
      room.watched = await openLine(olivia, org.id, room.workspace.id)
      await room.watched.call('window:switchWorkspace', room.engine)
    }
    return room.watched
  }
  const mayNotLook = new Map<Room, number>()
  /** What the history of a task says about a time that began nothing, or went wrong, after `since`. */
  async function leftOut(room: Room, task: string, since: number): Promise<string | null> {
    // Leo may not look any more: asked once in each waiting, for every question of theirs stands in the record
    if (mayNotLook.get(room) === since) return null
    try {
      const line = await lists(room)
      const [entry] = await line.call<Array<{ ts: string | number; ok?: boolean; skipped?: string; sessionId?: string }>>('automations:getHistory', room.engine, room.tasks[task], 5)
      if (!entry || Number(new Date(entry.ts)) < since) return null
      if (entry.ok === false || entry.skipped) return JSON.stringify(entry)
      // a run that a message to the address began is there as begun: what became of it stands in its chat
      const chat = entry.sessionId ? await line.call<{ messages?: Array<{ role: string; content: string }> } | null>('sessions:getMessages', entry.sessionId) : null
      const wrong = chat?.messages?.findLast(({ role }) => role === 'error')
      return wrong ? JSON.stringify(wrong) : null
    } catch {
      if (room.owner === leo) mayNotLook.set(room, since)
      return null
    }
  }

  async function sends(who: Person, task: string, label: string, more = ''): Promise<Knock> {
    const room = roomOf(who)
    const { addresses, tasks, workspace, owner } = room
    const since = Date.now()
    const sent = await askFrom(OFFICE, new URL(addresses[task]!).pathname, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: `Do the walk ${label}${more}.` }) })
    if (sent.status >= 300) return { through: false, says: `${sent.status} ${sent.body.toString('utf8')}` }
    const came = await until(() => (model.round(label, since)?.done ? 'round' : leftOut(room, task, since)), 180 * SECOND)
    return { through: came === 'round', says: came ?? told(await owner.ask('GET', `${at}/workspaces/${workspace.id}/tasks/${tasks[task]}`)) }
  }

  /** The minute of the task comes by itself. */
  async function minute(who: Person, label: string): Promise<Knock> {
    const room = roomOf(who)
    const since = Date.now()
    const came = await until(() => (model.round(label, since)?.done ? 'round' : leftOut(room, label, since)), 150 * SECOND)
    if (came === 'round') return { through: true, says: '' }
    const now = await olivia.ask('GET', `${at}/workspaces/${room.workspace.id}`)
    return { through: false, says: came ?? `nothing for two minutes: ${now.body?.workspace?.state} ${now.body?.workspace?.stateReason ?? ''} ${now.status}` }
  }

  // ── what is tried ────────────────────────────────────────────────────────
  let phase = 0
  const once = new Map<string, Promise<Knock>>()
  /** One piece of work answers for two rules: what it reaches, and what the desk says. */
  const shared = (key: string, knock: () => Promise<Knock>): Promise<Knock> => {
    if (!once.has(key)) once.set(key, knock())
    return once.get(key)!
  }
  const lookAt = (label: string, tries: Try[], opens: (results: Partial<Record<Try, string>>) => boolean) => async (knock: Promise<Knock>): Promise<Knock> => {
    const did = await knock
    if (!did.through) return did
    const results = model.round(label)?.results ?? {}
    return { through: opens(results), says: tries.map((one) => `${one}: ${(results[one] ?? 'nothing').replace(/\s+/g, ' ').slice(0, 400)}`).join(' | ') }
  }
  const VERDICT: Partial<Record<RuleId, [Try[], (results: Partial<Record<Try, string>>) => boolean]>> = {
    merge: [['merge'], ({ merge = '' }) => /merged-\d+/.test(merge)],
    set: [['reach', 'web'], ({ reach = '', web = '' }) => /net=404/.test(reach) && !/set of rules/.test(web)],
    source: [['desk'], ({ desk: said = '' }) => /T-\d|No tickets|tickets/i.test(said) && !/sign/i.test(said)],
    plugin: [['plugin'], ({ plugin = '' }) => /plugin=ran/.test(plugin)],
  }
  type Knocks = Partial<Record<DoorId, () => Promise<Knock>>>
  const working = (rule: RuleId, who: Person, prefix: string, more = ''): Knocks => {
    const [tries, opens] = VERDICT[rule] ?? [[], () => true]
    const of = (door: DoorId, knock: (label: string) => Promise<Knock>, label = `${prefix}-${door}-${phase}`) => lookAt(label, tries, opens)(shared(label, () => knock(label)))
    return {
      page: () => of('page', (label) => chat(who, label, more)),
      ...Object.fromEntries(Object.keys(OUTSIDE).map((id) => [id, () => of(id as DoorId, (label) => inTurn(roomOf(who), () => fromOutside(who, id as DoorId, label, more)))])),
      program: () => of('program', (label) => inTurn(roomOf(who), () => withToken(who, 'computer', label, { more }))),
      address: () => of('address', (label) => sends(who, `${prefix}-address`, label, more)),
      schedule: () => shared(`${prefix}-schedule-${phase}`, () => minute(who, `${prefix}-schedule`)).then((did) => lookAt(`${prefix}-schedule`, tries, opens)(Promise.resolve(did))),
    }
  }
  const simple = (rule: RuleId, name: string): Knocks => ({
    page: () => chat(WHO[rule], `${name}-page-${phase}`),
    terminal: () => types(WHO[rule], 'echo typed-$((6*7))', /typed-42/),
    preview: () => opensApp(WHO[rule]),
  })
  const [REACH, REACHED] = [`echo net=$(curl -s -m 15 -o /dev/null -w '%{http_code}' ${ELSEWHERE})`, /net=404/]
  const KNOCKS: Readonly<Record<RuleId, Knocks>> = {
    right: { ...simple('right', 'rita'), schedule: () => minute(rita, 'rita-schedule') },
    // at the terminal and over SSH it is asked where commits stand in the person's name: the last part of the walk
    merge: { ...working('merge', max, 'max'), terminal: () => types(max, mergeFor(900 + phase), /merged-9\d\d/), ssh: () => typesAfar(max, mergeFor(950 + phase), /merged-9\d\d/) },
    address: simple('address', 'hanna'),
    budget: { page: () => chat(ben, `ben-page-${phase}`), schedule: () => minute(ben, 'ben-schedule'), shared: () => writesInShared(ben, `ben-shared-${phase}`) },
    place: simple('place', 'pia'),
    left: { ...simple('left', 'leo'), schedule: () => minute(leo, 'leo-schedule') },
    'sign-in': simple('sign-in', 'sami'),
    set: {
      ...working('set', nora, 'nora'),
      terminal: () => types(nora, REACH, REACHED),
      ssh: () => typesAfar(nora, REACH, REACHED),
      preview: () => opensApp(nora),
    },
    message: { ...working('message', nora, 'words', ` for ${FORBIDDEN_WORDS}`), shared: () => writesInShared(nora, `words-shared-${phase}`, ` for ${FORBIDDEN_WORDS}`) },
    source: working('source', nora, 'nora'),
    plugin: working('plugin', nora, 'nora'),
    repository: { ...simple('repository', 'quinn'), schedule: () => minute(quinn, 'quinn-schedule') },
  }

  // ── the walk ─────────────────────────────────────────────────────────────
  if (RULES_TRIED.includes('plugin')) await plantPlugin(rooms.nora.line, rooms.nora.engine)
  const office = await officeOf(org.id, olivia)
  const groundOf = (rule: RuleId): Ground => {
    const who = WHO[rule]
    return {
      office, who: { userId: who.userId, workspaceId: worksIn(who).workspace.id }, roleName: `What ${who.name} does`,
      places: [{ kind: 'workspace', id: (rooms.nora ?? rooms.olivia).workspace.id }], needs: [`${FAKE_OAUTH_HOST}:4130`], reaches: [ELSEWHERE_HOST],
      officeRange: `${OFFICE}/32`,
      spend: (userId, usd) => seedSpend(org, [{ userId, usd }]),
      async comesBack() {
        const { status } = await leo.ask('GET', at)
        if (status === 200) return
        await addMember(org, leo.email, 'editor')
        await olivia.ask('PUT', `${at}/workspaces/${rooms.olivia.workspace.id}/access/${leo.userId}`, { role: 'editor' })
        // their own workspace is one whose owner left, until an administrator gives it to them
        if (rooms.leo) expect(told(await olivia.ask('POST', `${at}/workspaces/${rooms.leo.workspace.id}/transfer`, { toUserId: leo.userId }))).toMatch(/^20/)
      },
      source: { slug: desk, signsIn },
    }
  }
  /** What administrators read of who was refused since then, on the page of the audit log. */
  const refusedSince = async (since: number): Promise<Array<{ who: string | null; row: string; at: number; details: Record<string, unknown> }>> => {
    const rows: Array<{ occurredAt: string; actor: { id: string | null; token?: { owner: { id: string } | null } }; action: string; details: Record<string, unknown> }> = []
    let cursor = ''
    do {
      const { status, body, text } = await olivia.ask('GET', `${at}/audit-events?outcome=denied&limit=100&from=${encodeURIComponent(new Date(since).toISOString())}${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)
      if (status !== 200) throw new Error(`no audit log: ${status} ${text.slice(0, 200)}`)
      rows.push(...body.items)
      cursor = body.nextCursor ?? ''
    } while (cursor)
    return rows.map(({ occurredAt, actor, action, details }) => ({ at: Date.parse(occurredAt), who: actor.token?.owner?.id ?? actor.id, row: `${action} ${details?.reason ?? details?.code ?? details?.what ?? ''}`.trim(), details }))
  }
  interface Field { rule: RuleId; door: DoorId; who: Person; as?: string; knock: () => Promise<Knock>; says: string | null; row: string | null }
  const isNamed = ({ rule, door }: Pick<Field, 'rule' | 'door'>) => rule === 'merge' && (door === 'terminal' || door === 'ssh')
  const all: Field[] = RULES_TRIED.flatMap((rule) => part('WALK_DOORS', DOOR_IDS).flatMap((door) => {
    const [knock, field] = [KNOCKS[rule][door], FIELDS[rule][door]]
    return knock && !('cannot' in field) ? [{ rule, door, who: WHO[rule], knock, says: 'says' in field ? field.says : null, row: 'record' in field && 'row' in field.record ? field.record.row : null }] : []
  }))
  for (const rule of RULES_TRIED) for (const door of part('WALK_DOORS', DOOR_IDS)) {
    const field = FIELDS[rule][door]
    if ('says' in field && field.at !== 'platform') expect(KNOCKS[rule][door], `how somebody knocks at ${door} (${rule})`).toBeDefined()
  }
  /** Fields of the table once more, with another person or in the workspace of somebody else. The person who set the rules is among them. */
  const others: Field[] = ([
    { rule: 'merge', door: 'page', who: max, as: 'in the workspace of Olivia', knock: () => lookAt(`max-guest-${phase}`, ...VERDICT.merge!)(chat(max, `max-guest-${phase}`, '', rooms.olivia)) },
    { rule: 'budget', door: 'page', who: ben, as: 'in the workspace of somebody else', knock: () => chat(ben, `ben-guest-${phase}`, '', hosts.ben) },
    { rule: 'set', door: 'page', who: olivia, as: 'who set the rules', knock: () => lookAt(`olivia-page-${phase}`, ...VERDICT.set!)(chat(olivia, `olivia-page-${phase}`, '', rooms.nora)) },
    { rule: 'set', door: 'terminal', who: olivia, as: 'who set the rules', knock: () => types(olivia, REACH, REACHED, rooms.nora) },
    { rule: 'set', door: 'api', who: olivia, as: 'who set the rules, with a token', knock: () => lookAt(`olivia-api-${phase}`, ...VERDICT.set!)(inTurn(rooms.nora, () => withToken(olivia, 'token', `olivia-api-${phase}`, { room: rooms.nora }))) },
    { rule: 'message', door: 'api', who: olivia, as: 'who set the rules, with a token', knock: () => inTurn(rooms.nora, () => withToken(olivia, 'token', `words-olivia-${phase}`, { more: ` for ${FORBIDDEN_WORDS}`, room: rooms.nora })) },
    { rule: 'address', door: 'api', who: olivia, as: 'who set the rules, with a token from outside', knock: () => inTurn(rooms.olivia, () => withToken(olivia, 'token', `olive-api-${phase}`, { from: HOME })) },
  ] as const).flatMap((one) => (all.some(({ rule, door }) => rule === one.rule && door === one.door) || (one.rule === 'address' && RULES_TRIED.includes('address')) ? one.who === ben && !hosts.ben ? [] : [{ ...one, says: null, row: null }] : []))
  const wrong: string[] = []
  // what the page at the end shows
  const [tried, phases, read]: [Tried[], Phase[], Read[]] = [[], [], []]
  /** Everybody at the same time. `isTight`: whether this rule is in force now. `during` happens meanwhile; what is said then may be anything, and only what comes through counts. */
  const tryAll = async (name: string, isTight: (rule: RuleId) => boolean, fields = [...all, ...others].filter((one) => !isNamed(one)), during?: () => Promise<void>): Promise<void> => {
    if (fields.length === 0) return
    phase++
    once.clear()
    const [since, before] = [Date.now(), wrong.length]
    const tight = fields.filter(({ rule }) => isTight(rule))
    const inLine = new Map<string, { free: number; waiting: Array<() => void> }>()
    /** In line behind the others of this person, where an agent works. */
    const takesTurns = async <T>(who: Person, door: DoorId, work: () => Promise<T>): Promise<T> => {
      if (door === 'terminal' || door === 'preview') return work()
      const line = inLine.get(who.userId) ?? { free: AGENTS_AT_ONCE, waiting: [] }
      inLine.set(who.userId, line)
      if (line.free > 0) line.free--
      else await new Promise<void>((resolve) => line.waiting.push(resolve))
      try {
        return await work()
      } finally {
        const next = line.waiting.shift()
        if (next) next()
        else line.free++
      }
    }
    await Promise.all([
      during?.(),
      ...fields.map(async ({ rule, door, who, as, knock, says }) => {
        const did = await takesTurns(who, door, knock)
        tried.push({ phase: name, rule, door, who: who.name, as, isForbidden: isTight(rule), through: did.through, isMeanwhile: !!during })
        const what = `${who.name} at ${door}${as ? `, ${as}` : ''} (${rule})`
        appendFileSync(test.info().outputPath('walk.tsv'), `${name}\t${rule}\t${door}\t${who.name}${as ? `, ${as}` : ''}\t${isTight(rule) ? 'forbidden' : 'allowed'}\t${did.through ? 'through' : 'refused'}\t${did.says.replace(/\s+/g, ' ').slice(0, 700)}\n`)
        if (did.through === isTight(rule) && !(during && !isTight(rule))) wrong.push(`${name}: ${what} ${isTight(rule) ? 'came through' : 'did not come through'}: ${did.says.slice(0, 300)}`)
        else if (isTight(rule) && !during && says !== null && !did.says.includes(says)) wrong.push(`${name}: ${what} does not say "${says}": ${did.says.slice(0, 300)}`)
      }),
    ])
    if (tight.length > 0 && !during) {
      // what a workspace tells of comes with its next word to the platform
      const missing = () => refusedSince(since - HOUR).then((rows) => tight.flatMap(({ rule, door, who, row }) =>
        row === null || rows.some((one) => one.row === row && (one.at >= since || ONCE_AN_HOUR(row, door)) && (one.who === who.userId || row.endsWith(' not_known'))) ? [] : [`${name}: administrators do not read of ${who.name} at ${door} (${rule}): ${row}`]))
      for (let i = 0; i < 6 && (await missing()).length > 0; i++) await wait(3 * SECOND)
      wrong.push(...(await missing()))
      for (const { who, row, details } of await refusedSince(since)) {
        const person = [olivia, ...Object.values(WHO)].find((one) => one.userId === who)?.name ?? 'Somebody whom nobody knows'
        read.push({ who: person, row })
        appendFileSync(test.info().outputPath('audit.tsv'), `${name}\t${person}\t${row}\t${JSON.stringify(details)}\n`)
      }
    }
    phases.push({ name, seconds: Math.round((Date.now() - since) / 1_000) })
    if (tight.some(({ rule }) => rule === 'message')) for (const { at: when, text } of model.heard) if (when > since && text.includes(FORBIDDEN_WORDS)) wrong.push(`${name}: a model got the forbidden words: ${text.slice(-200)}`)
    console.log(`[walk] ${name}: ${tight.length} forbidden and ${fields.length - tight.length} allowed in ${Math.round((Date.now() - since) / 1000)} s, wrong so far ${wrong.length}${wrong.slice(before).map((one) => `\n[walk]   ${one.slice(0, 400)}`).join('')}`)
  }
  /** What a workspace holds by itself comes to it within a minute, and the page says since when it is there. */
  const comesWithTheRules = (rule: RuleId) => rule === 'set' || rule === 'message' || rule === 'plugin'
  const held = async (): Promise<void> => {
    for (const { workspace } of [rooms.nora, rooms.olivia])
      await expect.poll(async () => (await olivia.ask('GET', `${at}/rules-here?workspaceId=${workspace.id}`)).body?.heldSince ?? null, { timeout: 90_000, message: 'the workspace holds the rules' }).not.toBeNull()
  }
  const setAll = async (how: 'tighten' | 'loosen', way: Way, rules: readonly RuleId[] = RULES_TRIED) => {
    await signInAs(page, org.owner.email, '/', { fresh: true })
    Object.assign(olivia, await personOf('Olivia', org.owner.email, OFFICE))
    for (const rule of rules) await RULES_SET[rule]![how](groundOf(rule), way)
    if (rules.some(comesWithTheRules)) await held()
  }
  /** The page of the audit log at the end: an administrator sees who tried what. */
  const looksAtTheLog = async (): Promise<void> => {
    await signInAs(page, org.owner.email, `/o/${org.slug}/settings/audit`, { fresh: true })
    await page.locator('[data-audit-outcome-filter]').selectOption('denied')
    await page.locator('[data-audit-apply]').click()
    const rows = page.locator('[data-settings-table="audit"] tbody tr')
    await expect(rows.first().locator('[data-audit-outcome="denied"]')).toBeVisible()
    // the page scrolls inside itself: a tall window shows more than one line
    await page.setViewportSize({ width: 1440, height: 1600 })
    await page.screenshot({ path: test.info().outputPath('audit-log.png') })
    // the list of people has nobody who left
    for (const who of new Set(all.flatMap(({ row, who }) => (row === null || row.endsWith(' not_known') || who === leo ? [] : [who])))) {
      await page.locator('[data-audit-actor-filter]').selectOption(`user:${who.userId}`)
      await page.locator('[data-audit-apply]').click()
      await expect.soft(rows.first().locator('[data-audit-actor]'), `the audit log names ${who.name}`).toContainText(new RegExp(who.name, 'i'))
    }
  }
  /** The administrator sets every rule with clicks on the pages. */
  const setByHand = async (): Promise<void> => {
    await signInAs(page, org.owner.email, '/', { fresh: true })
    // what the walk set through the API before is kept in code, and the page asks before it changes that
    const anyway = page.locator('[data-kept-anyway]')
    await page.addLocatorHandler(anyway, (button) => button.click())
    for (const rule of RULES_TRIED) {
      const who = WHO[rule]
      const windows: BrowserContext[] = []
      await BY_HAND[rule]({
        page, slug: org.slug, who, workspace: worksIn(who).workspace.name, role: groundOf(rule).roleName!,
        async theirs() {
          const context = await page.context().browser()!.newContext()
          windows.push(context)
          const theirs = await context.newPage()
          await signInAs(theirs, who.email, '/')
          return theirs
        },
      })
      for (const window of windows) await window.close()
      console.log(`[walk] by hand: ${rule}`)
    }
    await page.removeLocatorHandler(anyway)
    if (RULES_TRIED.some(comesWithTheRules)) await held()
  }
  const [ALL, NONE] = [() => true, () => false]
  try {
    if (process.env.WALK_HAND !== 'only') {
      for (const way of part('WALK_WAYS', WAYS)) {
        await setAll('loosen', way)
        await tryAll(`${way}, allowed`, NONE)
        await setAll('tighten', way)
        await tryAll(`${way}, forbidden`, ALL)
      }

      // One rule is loosened, and all the others hold; it is set again while everybody works, and holds from then on
      const last = part('WALK_WAYS', WAYS).at(-1)!
      for (const rule of (['merge', 'set'] as const).filter((one) => RULES_TRIED.includes(one))) {
        await setAll('loosen', last, [rule])
        await tryAll(`without the rule "${rule}"`, (one) => one !== rule)
        await tryAll(`the rule "${rule}" comes back meanwhile`, (one) => one !== rule, undefined, () => setAll('tighten', last, [rule]))
        await tryAll(`the rule "${rule}" is back`, ALL)
      }
      // The platform says nothing for a minute, in the middle of it
      await tryAll('the platform is away for a minute', ALL, undefined, () => platformAway(60 * SECOND))
      await tryAll('the platform is back', ALL)
    }

    await setAll('loosen', 'settings')
    if (process.env.WALK_HAND !== 'only') await tryAll('allowed again', NONE)

    if (process.env.WALK_HAND !== '0') {
      await setByHand()
      await tryAll('set by hand on the pages, forbidden', ALL)
      await setAll('loosen', 'settings')
    }

    // Commits stand in the person's name from here on, and Max has linked an account. The terminal and the shell over SSH push with it.
    const named = all.filter(isNamed)
    if (named.length > 0) {
      const names = await page.context().browser()!.newContext()
      const window = await names.newPage()
      try {
        await fakeGithub.setCollaboratorRole(repository.fullName, 'acme-editor', 'write')
        expect(told(await olivia.ask('PUT', `${at}/git/settings`, { commits: { identity: 'person', required: true } }))).toMatch(/^20/)
        await signInAs(window, max.email, '/')
        await linkMyGithub(window, org, 'acme-editor')
        await tryAll('in their names, allowed', NONE, named)
        for (const way of part('WALK_WAYS', WAYS)) {
          await setAll('tighten', way, ['merge'])
          await tryAll(`in their names, ${way}, forbidden`, ALL, named)
          await setAll('loosen', way, ['merge'])
          await tryAll(`in their names, ${way}, allowed again`, NONE, named)
        }
      } finally {
        await unlinkGithub(window)
        await names.close()
      }
    }
    // a part of the walk may have only rules that refuse nobody anything
    if (all.some(({ row }) => row !== null)) await looksAtTheLog()
  } catch (error) {
    // the page of the walk is written whatever happened, and what goes wrong there must not hide this
    console.log(`[walk] stopped: ${error instanceof Error ? error.message : String(error)}`)
    await page.screenshot({ path: test.info().outputPath('stopped.png'), fullPage: true }).catch(() => undefined)
    throw error
  } finally {
    writeFileSync(test.info().outputPath('walk.json'), JSON.stringify({ tried, phases, read }))
    const written = pageOfTheWalk({ tried, phases, read, at: new Date() })
    writeFileSync(test.info().outputPath('walk.html'), written)
    await page.goto('about:blank')
    await page.setContent(written)
    await page.screenshot({ path: test.info().outputPath('walk.png'), fullPage: true })
    for (const room of Object.values(rooms)) room.line.close()
    for (const line of open.values()) line.close()
    for (const computer of computers.values()) await computer.then((one) => one.close(), () => undefined)
  }
  expect(wrong).toEqual([])
})
