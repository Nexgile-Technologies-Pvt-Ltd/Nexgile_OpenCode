/**
 * Whatever a person changes in Studio leaves an entry in the audit log with their name, and the entry says what it is about (END-5, #2215; docs/cloud/audit-log.md, "What an entry
 * is about"). Every route that can change something is called here once, with the request of the isolation suite, as in every-change.integration.ts of the Runtime. For
 * those whose request here changes nothing, because there is nothing to change yet or it is so already, the entry stands beside them. What writes none has its reason at the route.
 *
 * A new route needs nothing here when its request in test/isolation-fixtures.ts does something: this test finds the entry, and that it names its thing.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AuditEventsPage, ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { requestFor } from '../../../test/helpers/isolation.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from '../../../test/isolation-fixtures.ts'
import { isAuditAction } from '../../audit/catalogue.ts'
import { STUDIO_ROUTE_IDS } from '../../flags/registry.ts'
import { createHandlers } from '../../handlers.ts'
import { accessWorld, type AccessWorld } from '../access/__tests__/access-world.ts'

setDefaultTimeout(900_000)

/** The request of the isolation suite meets something that is not there, or that is so already. This is the entry when there is something. */
const ENTRY_WHEN_THERE_IS_SOMETHING: Record<string, string> = {
  'studio.access.letIn': 'studio.access.let_in',
  'studio.assistant.send': 'studio.assistant.answered',
  'studio.assistant.start': 'studio.assistant.answered',
  'studio.assistant.stop': 'studio.assistant.answered',
  'studio.classes.measure': 'studio.classes.measured',
  'studio.classes.stop': 'studio.runtime.order_stopped',
  'studio.contentRules.approve': 'studio.rules.approved',
  'studio.contentRules.ask': 'studio.rules.asked',
  'studio.contentRules.compare': 'studio.runtime.ordered',
  'studio.contentRules.goBack': 'studio.rules.saved',
  'studio.contentRules.measure': 'studio.runtime.ordered',
  'studio.contentRules.sign': 'studio.rules.signed',
  'studio.contentRules.tryInRuntime': 'studio.runtime.ordered',
  'studio.decisionTables.create': 'studio.decision_table.written',
  'studio.decisionTables.decide': 'studio.decision_table.decided',
  'studio.decisionTables.take': 'studio.decision_table.taken',
  'studio.decisionTables.write': 'studio.decision_table.written',
  'studio.findings.lookAtMany': 'studio.finding.state_set',
  'studio.git.connect': 'studio.git.connected',
  'studio.git.make': 'studio.git.repository_made',
  'studio.given.report': 'studio.given.reported',
  'studio.giving.allow': 'studio.giving.allowed',
  'studio.giving.send': 'studio.given.sent',
  'studio.groups.remove': 'studio.group.person_removed',
  'studio.hosted.askHelp': 'studio.hosted.help_asked',
  'studio.hosted.askRestore': 'studio.hosted.restore_asked',
  'studio.hosted.disallow': 'studio.hosted.address_closed',
  'studio.hosted.setDomain': 'studio.hosted.domain_changed',
  'studio.hosted.setKey': 'studio.hosted.key_changed',
  'studio.hosted.useDomain': 'studio.hosted.domain_used',
  'studio.improve.look': 'studio.runtime.ordered',
  'studio.improve.start': 'studio.runtime.ordered',
  'studio.improve.stop': 'studio.runtime.order_stopped',
  'studio.judges.measure': 'studio.judge.measured',
  'studio.judges.propose': 'studio.runtime.ordered',
  'studio.judges.setSeverity': 'studio.judge.severity_set',
  'studio.judges.stop': 'studio.runtime.order_stopped',
  'studio.judges.stopTry': 'studio.runtime.order_stopped',
  'studio.judges.takeAll': 'studio.judge.taken',
  'studio.judges.try': 'studio.judge.tried',
  'studio.judges.use': 'studio.judge.taken',
  'studio.mailDesigns.removeFront': 'studio.mail_front.removed',
  'studio.mailDesigns.sign': 'studio.mail_design.signed',
  'studio.mailDesigns.use': 'studio.mail_design.taken',
  'studio.map.approve': 'studio.entry.approved',
  'studio.map.checks': 'studio.map.checks_put',
  'studio.map.decide': 'studio.entry.approved',
  'studio.modelChoice.ask': 'studio.model.asked',
  'studio.modelChoice.stop': 'studio.runtime.order_stopped',
  'studio.modelChoice.take': 'studio.model.taken',
  'studio.modelChoice.try': 'studio.model.tried',
  'studio.parts.ask': 'studio.part.asked',
  'studio.promotions.bring': 'studio.promotion.asked',
  'studio.promotions.merge': 'studio.promotion.merged',
  'studio.promotions.renew': 'studio.promotion.renewed',
  'studio.promotions.undo': 'studio.promotion.undone',
  'studio.registry.setValues': 'studio.registry.noted',
  'studio.registry.settings': 'studio.registry.settings_changed',
  'studio.registry.takeValuesFile': 'studio.registry.noted',
  'studio.releases.addReport': 'studio.test_report.added',
  'studio.releases.allow': 'studio.test_report.exception_given',
  'studio.releases.approve': 'studio.release.approved',
  'studio.releases.ask': 'studio.release.asked',
  'studio.releases.runTests': 'studio.runtime.ordered',
  'studio.releases.sign': 'studio.release.published',
  'studio.releases.signAgain': 'studio.release.asked',
  'studio.rounds.start': 'studio.runtime.ordered',
  'studio.rulePapers.addFile': 'studio.rules.paper_added',
  'studio.skills.create': 'studio.text.written',
  'studio.skills.decide': 'studio.skill.decided',
  'studio.skills.decideAll': 'studio.skill.decided',
  'studio.skills.take': 'studio.text.written',
  'studio.skills.takeNewer': 'studio.text.written',
  'studio.store.putIn': 'studio.store.put_in',
  'studio.store.take': 'studio.store.newer_taken',
  'studio.systems.ask': 'studio.runtime.ordered',
  'studio.tests.accept': 'studio.tests.set_accepted',
  'studio.tests.ask': 'studio.tests.set_asked',
  'studio.tests.createSet': 'studio.tests.set_created',
  'studio.tests.keepPast': 'studio.tests.cases_kept',
  'studio.tests.keepSaved': 'studio.tests.set_taken_in',
  'studio.tests.lock': 'studio.tests.locked',
  'studio.tests.make': 'studio.runtime.ordered',
  'studio.texts.take': 'studio.text.taken',
  'studio.toolTexts.start': 'studio.tool_texts.started',
  'studio.toolTexts.work': 'studio.tool_texts.opened',
  'studio.trial.create': 'studio.trial.asked',
  'studio.trial.send': 'studio.trial.release_sent',
  'studio.tries.start': 'studio.runtime.ordered',
  'studio.tryFiles.add': 'studio.try_file.added',
  'studio.watches.set': 'studio.watch.set',
  'studio.ways.addValue': 'studio.step_value.added',
}

/** What changes something for the person alone, or keeps what nobody decided: the reason at the route says it. */
const WITHOUT_AN_ENTRY = new Set([
  'studio.answers.done', 'studio.assistant.refuse', 'studio.assistant.removeDocument', 'studio.companyMap.effect', 'studio.companyMap.given', 'studio.findings.tryChat', 'studio.git.look', 'studio.hosted.lookAtDomain',
  'studio.map.compare', 'studio.registry.keepView', 'studio.rounds.judge', 'studio.tours.keep', 'studio.tries.say', 'studio.tryPins.delete',
])

/** What an entry can be about that has a name of its own. */
const NAMED = new Set(['org_group', 'org_unit', 'studio_project', 'studio_runtime', 'studio_text', 'studio_store_entry', 'studio_judge', 'studio_decision_table', 'studio_mail_design', 'studio_finding_chat', 'studio_given_project', 'user'])

/** What somebody took back before anybody approved it was never there for others: the log says that it happened, and not what it was called (#2522). */
const NO_NAME = ['studio.given.taken_back', 'studio.store.taken_back']

const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!
const CHANGING = STUDIO_ROUTE_IDS.filter((id) => routeOf(id).method !== 'GET')
/** The reason of a route that it writes an entry by itself: that it does is what this test looks at. Without an action and without a reason it owes one. */
const claimsAnEntry = (audit: unknown): boolean => typeof audit === 'string' || /^(?:the (?:answer|handler) )?writes (?!nothing)/.test((audit as { none: string } | null)?.none ?? 'writes one')
/** A judge that comes with the product is called by its word, as `tone`, and not by a number. */
const UUID = /^[0-9a-f-]{36}$/

interface Entry { id: string; action: string; actor: string; type: string | null; target: string | null }
interface Called { id: string; status: number; changed: string[]; entries: Entry[] }

let s: AccessWorld
let handlers: Record<string, { audit: unknown }>
const called: Called[] = []

/** What stands in the tables of the organisation that hold a decision of somebody. Jobs, notices and counts follow from one. */
let sumsOf = ''
async function sums(): Promise<Record<string, string>> {
  if (sumsOf === '') {
    const tables = (await s.w.t.admin`
      select c.table_name as name from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public' and c.column_name = 'org_id' and (starts_with(c.table_name, 'studio_') or starts_with(c.table_name, 'org_')) order by 1`) as Array<{ name: string }>
    sumsOf = tables.map(({ name }) => `select '${name}' as name, count(*) || ':' || coalesce(bit_xor(hashtextextended(row_to_json(t)::text, 0)), 0) as sum from ${name} t`).join(' union all ')
  }
  return Object.fromEntries(((await s.w.t.admin.unsafe(sumsOf)) as Array<{ name: string; sum: string }>).map(({ name, sum }) => [name, sum]))
}

beforeAll(async () => {
  s = await accessWorld('every-change')
  handlers = createHandlers(s.w.deps) as unknown as typeof handlers
  for (const id of CHANGING) {
    // A request may turn a part of Studio off, and the ones after it would meet a closed door
    if (!id.startsWith('studio.parts.') && ((await s.w.t.admin`delete from org_studio_parts where org_id = ${s.A} returning part`) as unknown[]).length > 0) await s.w.deps.flags.refresh()
    const { input } = await (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]!.setup!(s.c)
    const { owner, editor } = s.c.members.A
    // the owner looks after the project too: the second person whom an approval needs
    await s.w.t.admin`
      insert into studio_project_people (id, org_id, project_id, user_id, may, how) select gen_random_uuid(), p.org_id, p.id, ${owner.userId}, 'manage', 'added' from studio_projects p
      where p.org_id = ${s.A} and p.branch_of is null and not exists (select 1 from studio_project_people x where x.project_id = p.id and x.user_id = ${owner.userId})`
    for (const who of [owner, editor]) {
      const before = await sums()
      const [{ last }] = (await s.w.t.admin`select coalesce(max(occurred_at), 'epoch')::text as last from audit_events`) as [{ last: string }]
      const { method, path, body } = requestFor(routeOf(id), input)
      s.w.clock.now += 1_000
      const { status } = await s.w.call(who, method, path, body)
      if (status >= 300 && who === owner) continue
      const after = await sums()
      const entries = (await s.w.t.admin`
        select id, action, actor_id as actor, target_type as type, target_id as target from audit_events where org_id = ${s.A} and occurred_at > ${last}::timestamptz and outcome = 'success' order by occurred_at, id`) as Entry[]
      called.push({ id, status, changed: Object.keys(after).filter((name) => after[name] !== before[name]), entries: entries.filter(({ actor }) => actor === who.userId) })
      break
    }
  }
})
afterAll(() => s?.close())

describe('whatever a person changes in Studio', () => {
  test('each route was called, and most of them did something', () => {
    expect(called.map(({ id }) => id)).toEqual(CHANGING)
    expect(called.filter(({ entries }) => entries.length > 0).length).toBeGreaterThan(150)
  })

  test('leaves an entry with their name; what leaves none has its reason, and what could do nothing here has its entry named', () => {
    const wrong = called.flatMap(({ id, status, changed, entries }): unknown[] => {
      if (entries.length > 0) return []
      const { audit } = handlers[id]!
      if (changed.length > 0) return WITHOUT_AN_ENTRY.has(id) && !claimsAnEntry(audit) ? [] : [{ id, status, changed, audit }]
      return !claimsAnEntry(audit) || id in ENTRY_WHEN_THERE_IS_SOMETHING ? [] : [{ id, status, audit, needs: 'a request in test/isolation-fixtures.ts that does something, or its entry in this test' }]
    })
    expect(wrong).toEqual([])
  })

  test('the entries that are named here are real ones: known to the catalogue, and written somewhere in the source', () => {
    const source = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((one) => (one.name === '__tests__' ? [] : one.isDirectory() ? source(join(dir, one.name)) : one.name.endsWith('.ts') && one.name !== 'catalogue.ts' ? [readFileSync(join(dir, one.name), 'utf8')] : []))
    const written = source(join(import.meta.dir, '../..')).join('\n')
    const wrong = Object.entries(ENTRY_WHEN_THERE_IS_SOMETHING).filter(([id, action]) => !CHANGING.includes(id as never) || !isAuditAction(action) || !written.includes(`'${action}'`))
    expect(wrong).toEqual([])
  })

  test('each entry says what it is about: the thing has its name in the list, also when this request deleted it', async () => {
    const { owner } = s.c.members.A
    // Every project was made by somebody else, and some are shut: whoever asks here may open each of them
    await s.w.t.admin`update studio_projects set access = 'everyone', unit_id = null where org_id = ${s.A}`
    const names = new Map<string, unknown>()
    for (let cursor: string | null = null; ; ) {
      const answer = await s.w.call(owner, 'GET', `/api/v1/orgs/${s.A}/audit-events?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      const page = AuditEventsPage.parse(answer.body)
      for (const { id, target, names: named, means } of page.items) names.set(id, means && target && named?.[target.id])
      cursor = page.nextCursor
      if (cursor === null) break
    }
    const about = called.flatMap(({ id, entries }) => entries.filter(({ type, target }) => NAMED.has(type ?? '') && UUID.test(target ?? '')).map((entry) => ({ route: id, ...entry, name: names.get(entry.id) })))
    expect(about.length).toBeGreaterThan(120)
    expect([...new Set(about.filter(({ name }) => !name).map(({ action }) => action))].toSorted()).toEqual(NO_NAME)
  })
})
