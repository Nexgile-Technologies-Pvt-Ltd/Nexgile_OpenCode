/**
 * An organisation in which every page has much on it, with names as people really give them: long ones, one long word, other letters, and signs that mean
 * something in HTML. For tests that ask whether a page holds, not what it does.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { A, B, build, environment } from '../../src/settings/__tests__/environments-fixtures'
import { GPU, id, key, machine, pool, withCards } from '../../src/settings/__tests__/machines-fixtures'
import { asking, entry, tellWork } from './all-work.ts'
import { seedPast, shopPast } from './benefit.ts'
import { seedPeople, seedSpend } from './budgets.ts'
import { connectRepositories, sarifOf, takeIn, type MadeUp } from './code-findings.ts'
import { answerWith as environmentsAre } from './environments-page.ts'
import type { TestOrg } from './fixtures.ts'
import { agentOf, type IncidentWorld, madeUpIncidents, reportOf } from './incidents.ts'
import { ago, answerWith as machinesAre } from './machines-page.ts'
import { madeUpWorkspaces } from './made-up-workspaces.ts'
import { platformClient } from './platform.ts'
import { pluginFiles, putPlugin } from './plugins.ts'
import { makeGroup, makeRole } from './roles.ts'
import { giveSet, madeUpTasks, makeSet } from './rule-sets.ts'
import { literal, systemSql } from '../specs/support/chat-turns.ts'

const NAMES = [
  'Abrechnungsschnittstelle für die Tochtergesellschaften in Österreich und der Schweiz, vierte Fassung',
  'Zahlungsabwicklungsschnittstellenprüfungseuropazentrale',
  'خدمة الدفع والفواتير للعملاء في الخارج',
  '海外のお客様向けの請求書照合サービスと支払い確認',
  '<b>Shop</b> & "Sons" {{name}} %s',
  'Ω',
] as const
/** The name with this number, of at most `most` characters. */
export const nameOf = (n: number, most = 100): string => `${NAMES[n % NAMES.length]!.slice(0, most - 4).trim()} ${n + 1}`
/** As names of repositories, secrets and plugins are written: one long word. */
export const slugOf = (n: number, most = 60): string => `${['payment-service-integration-tests-for-the-european-market', 'x', 'kasse', 'zahlungsabwicklung_schnittstelle.pruefung'][n % 4]!.slice(0, most - 4)}-${n + 1}`

const times = <T>(count: number, make: (n: number) => T): T[] => Array.from({ length: count }, (_, n) => make(n))

export interface FullOrg {
  /** What could not be put in, with the reason: nothing, or the test is about less than it says. */
  missing: string[]
}

export async function fillOrg(page: Page, org: TestOrg): Promise<FullOrg> {
  const client = platformClient(page.request), params = { orgId: org.id }
  const owner = org.owner.userId
  const missing: string[] = []
  const put = async (what: string, run: () => Promise<unknown>): Promise<void> => {
    try { await run() } catch (error) { missing.push(`${what}: ${String(error).split('\n').slice(0, 3).join(' ').slice(0, 400)}`) }
  }
  let repositories: string[] = []
  let world: Pick<IncidentWorld, 'org' | 'project' | 'repositories' | 'workspace'> | null = null
  let people: string[] = []
  let groups: string[] = []
  let workspaces: Array<{ id: string; name: string }> = []

  await put('people', async () => {
    await seedPeople(org, 40, 5, 'editor')
    const [rows] = JSON.parse(await systemSql([`select user_id from memberships where org_id = '${org.id}' and user_id <> '${owner}' order by user_id`])) as Array<Array<{ user_id: string }>>
    people = rows!.map((row) => row.user_id)
    if (people.length !== 40) throw new Error(`${people.length} people, not 40`)
    await systemSql(people.slice(0, 12).map((one, n) => `update users set display_name = ${literal(nameOf(n, 60))} where id = '${one}'`))
  })
  await put('invitations', async () => { for (const n of [0, 1, 2]) await client.call('orgs.invitations.create', { params, body: { email: `very.long.address.of.somebody.who.was.invited.${n}.${randomUUID().slice(0, 6)}@subsidiary-of-the-company.example.test`, role: 'editor' } }) })
  await put('groups', async () => { for (const n of [0, 1, 2, 3, 4]) groups.push(await makeGroup(client, org, nameOf(n, 60), people.slice(n, n + 5))) })
  await put('repositories', async () => { repositories = (await connectRepositories(page.request, org, times(6, (n) => slugOf(n).toLowerCase()))).ids })
  await put('workspaces', async () => {
    workspaces = await madeUpWorkspaces(org, owner, times(18, (n) => nameOf(n, 80)), people.slice(0, 3))
    await systemSql(repositories.flatMap((one, n) => workspaces.slice(n, n + 2).map(({ id: workspace }, at) => `insert into workspace_repositories (workspace_id, org_id, repository_id, position) values ('${workspace}', '${org.id}', '${one}', ${at}) on conflict do nothing`)))
  })
  await put('all work', () => tellWork(org, workspaces[0]!.id, times(40, (n) => (n % 4 === 0
    ? asking(`w-${n}`, nameOf(n), `${nameOf(n + 1)}? ${nameOf(n + 2)}`, [nameOf(n + 3, 60), nameOf(n + 4, 60)])
    : entry(`w-${n}`, nameOf(n), { result: n % 3 ? nameOf(n + 1) : null, costUsd: n * 1.37, project: n % 2 ? { id: 'p', name: nameOf(n + 2, 60) } as never : null })))))
  await put('tasks', () => madeUpTasks(org, workspaces[1]!.id, times(12, (n) => nameOf(n, 80))))
  await put('spend', () => seedSpend(org, [...people.slice(0, 15).map((userId, n) => ({ userId, usd: 1234.5 / (n + 1), work: (['chat', 'thread', 'automation'] as const)[n % 3] })), { userId: null, usd: 98_765.43, work: 'automation' as const }, { userId: owner, usd: 33.33, model: 'a-model-with-a-very-long-name-of-a-maker-2027-01-01-preview' }] as never))
  await put('budgets', async () => {
    const budget = { work: 'all', period: 'month', warnPercent: 80 } as const
    await client.call('budgets.create', { params, body: { ...budget, scope: 'organization', amountUsd: 100_000 } })
    await client.call('budgets.create', { params, body: { ...budget, scope: 'each_person', amountUsd: 25 } })
    for (const groupId of groups.slice(0, 3)) await client.call('budgets.groups.create', { params, body: { ...budget, groupId, share: 'shared', amountUsd: 12_345.67, ownerId: null } })
  })
  await put('roles', async () => { for (const n of times(6, (one) => one)) await makeRole(client, org, { name: nameOf(n, 40), rights: n % 2 ? ['cowork.comment', 'cowork.approve'] : ['cowork.comment'] }) })
  await put('rule sets', async () => {
    for (const n of times(7, (one) => one)) {
      const set = await makeSet(client, org, { name: nameOf(n, 60), rules: n % 2 ? { mode: 'ask', mergeWhenReady: false } : { mergeWhenReady: false } })
      if (n < 4) await giveSet(client, org, set.id, [...groups.slice(0, 3).map((one) => ({ kind: 'group' as const, id: one })), { kind: 'workspace' as const, id: workspaces[n]!.id }] as never)
    }
  })
  await put('rules for messages', async () => {
    for (const n of times(6, (one) => one)) {
      const { rule } = await client.call('messageRules.create', { params, body: { name: nameOf(n, 60), what: { kind: 'personal', kinds: ['iban'] }, then: 'hide', on: true, setId: null } })
      await systemSql([`insert into message_rule_hits (org_id, id, at, rule_id, rule_name, kind, count, outcome, place, user_id) select '${org.id}', gen_random_uuid(), now() - n * interval '1 minute', '${rule.id}', ${literal(rule.name)}, 'iban', 1, 'hidden', 'message', '${people[0] ?? owner}' from generate_series(1, 4) n`])
    }
  })
  await put('plugins', async () => { for (const n of [0, 1, 2]) { const name = slugOf(n, 50).replace(/[_.]/g, '-'); await putPlugin(client, org, name, n ? 'recommended' : 'everybody', pluginFiles(name, '1.0.0', {}, nameOf(n))) } })
  await put('secrets', async () => { for (const n of times(8, (one) => one)) await client.call('secrets.org.put', { params: { ...params, name: `${['A', 'DATABASE_PASSWORD_OF_THE_REPORTING_SERVER_OF_THE_EUROPEAN_SUBSIDIARY', 'TOKEN'][n % 3]}_${n}` }, body: { value: 'made-up-for-this-test', kind: 'env' } }) })
  await put('tokens', async () => { for (const n of times(7, (one) => one)) await client.call('orgs.apiTokens.create', { params, body: { name: nameOf(n, 60), role: 'editor', scopes: ['workspaces:write'], expiresInDays: 30 } as never }) })
  await put('own tokens', async () => { for (const n of times(4, (one) => one)) await client.call('me.apiTokens.create', { params, body: { name: nameOf(n, 60), scopes: ['workspaces:write'], expiresInDays: 30 } }) })
  await put('sign-ins at clouds', async () => { for (const n of times(4, (one) => one)) await client.call('cloudSignIns.create', { params, body: { name: `sign-in-with-a-long-name-${n}`, settings: { cloud: 'aws', role: `arn:aws:iam::123456789012:role/a-very-long-path/of-a-role/for-the-agents-of-the-company-${n}`, region: 'eu-central-1' }, repositoryIds: repositories.slice(0, 3) } }) })
  await put('findings', async () => {
    const found: MadeUp[] = times(60, (n) => ({ rule: `rule-${n % 9}`, title: nameOf(n), severity: [9.5, 8, 5, 2][n % 4]!, cwe: 79, path: `src/a/very/long/way/to/the/file/of/the/billing/${slugOf(n)}.ts`, line: n + 1, code: `const ${'x'.repeat(40)} = query("${nameOf(n + 1)}")`, why: nameOf(n + 2) }))
    await takeIn(page.request, org, repositories[0]!, sarifOf(found, 'A scanner with a long name of a maker'))
    await takeIn(page.request, org, repositories[1]!, sarifOf(found.slice(0, 7)))
  })
  await put('incidents', async () => {
    const project = await client.call('specs.projects.create', { params, body: { name: nameOf(0, 80), key: 'SHOP', visibility: 'organisation' } }, { idempotencyKey: randomUUID() })
    world = { org, project: { id: project.id, key: project.key, name: project.name }, repositories: repositories.map((one) => ({ id: one, fullName: `shop/${slugOf(0)}` })), workspace: workspaces[2]! }
    await systemSql([`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values ('${workspaces[2]!.id}', '${org.id}', '${repositories[0]}', 9) on conflict do nothing`])
    const agent = await agentOf(page.request, world as IncidentWorld, { name: nameOf(0, 60) })
    await madeUpIncidents(world, agent.id, times(25, (n) => ({
      title: nameOf(n), service: slugOf(n, 40), environment: 'a-long-name-of-an-environment', ago: n * 50 + 10, isStorm: n % 7 === 0, state: ['reported', 'looking', 'needs_you'][n % 3]!, isOver: n % 3 === 2, times: n * 100,
      ...(n % 3 !== 1 && { report: reportOf(world as IncidentWorld, { title: nameOf(n), summary: times(3, (m) => nameOf(n + m)).join('. ') }) }),
    })))
  })
  await put('the past', async () => {
    const past = shopPast()
    await seedPast(org, { ...past, groups: past.groups!.map((_, n) => `${nameOf(n, 50)} x`) })
  })
  await put('environments', async () => {
    const used = build({ number: 8 }), failed = build({ number: 9, state: 'failed', usable: false, failure: 'step_failed', bytes: null, progress: { step: 1, of: 2 } })
    await environmentsAre(page, org, { items: [environment({ id: A }), environment({ id: B, repositories: times(4, (n) => ({ id: id(600 + n), fullName: `a-long-name-of-an-owner/${slugOf(n)}`, removed: n === 3 })), used, latest: failed })], versions: [failed, used] })
  })
  await put('machines', () => machinesAre(page, org, {
    items: [machine({ name: slugOf(0), lastSeenAt: ago(0), poolId: id(70), labels: times(6, (n) => slugOf(n, 30)) }), withCards([GPU], { id: id(2), name: 'gpu', lastSeenAt: ago(0) }), machine({ id: id(3), name: slugOf(3), state: 'away', awaySince: ago(12), lastSeenAt: ago(12) }), machine({ id: id(6), name: 'crowded', notice: { kind: 'full', at: ago(1) } })],
    pools: [pool({ id: id(70), name: nameOf(0, 60) }), pool({ id: id(71), name: nameOf(1, 60) })], keys: [key()],
  }))
  return { missing }
}
