/**
 * RPL-9: nothing changes in a project whose system was switched off. Every route that writes is called once, by the Owner of the organisation, with the request
 * of its isolation fixture (isolation-fixtures.ts) and every project of the organisation closed. Triggers write down which rows of these projects changed, also
 * the rows that only hang on one, such as a comment.
 *
 * **A new route needs nothing here when it asks for the person's role in the project**: everybody is a Viewer there (`specs/authz.ts`). One that asks for a right
 * in the organisation alone does not see it, and calls `refuseReadOnly`. A route that may change something there all the same is added to `MAY` with the reason.
 *
 * `READ_ONLY_ONLY='^specs\.trackers'` calls only the routes that fit.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { coworkThreadsEnvOf } from '../src/cowork/threads/env.ts'
import { configureCoworkThreads } from '../src/cowork/threads/service.ts'
import { FLAGS } from '../src/flags/registry.ts'
import { ISOLATION_FIXTURES, type FixtureSetup, type IsolationFixture } from './isolation-fixtures.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { requestFor } from './helpers/isolation.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from './helpers/two-orgs.ts'

/** The routes that change a row of a project that can only be read, and why they may. */
const MAY: Record<string, string> = {
  // who may read it, and who looks after what: the members of a project are managed there as before
  'specs.guests.invite': 'who may read', 'specs.guests.resend': 'who may read', 'specs.guests.revoke': 'who may read', 'specs.guests.updateGrant': 'who may read', 'specs.guests.endGrant': 'who may read', 'specs.guests.confirm': 'who may read', 'guests.end': 'who may read',
  'specs.members.remove': 'who may read', 'specs.shares.put': 'who may read', 'specs.shares.remove': 'who may read', 'specs.areas.put': 'who may read', 'specs.areas.remove': 'who may read',
  'specs.heldTexts.decide': 'who may see a text that was held back, which is a matter of somebody\'s privacy',
  'handover.org.passOn': 'somebody leaves', 'handover.project.passOn': 'somebody leaves', 'handover.requests.answer': 'somebody leaves',
  // it ends something, or takes something away
  'specs.agentJobs.cancel': 'ends a job', 'specs.cloudRuns.stop': 'ends a run', 'specs.automations.pauseAll': 'ends the runs of the whole organisation', 'specs.signing.cancel': 'ends a signature that somebody has begun',
  'specs.projects.delete': 'an Owner can still take the whole project away', 'specs.projects.restore': 'the same, taken back',
  'specs.figma.removeFile': 'ends the connection', 'specs.systems.set': 'its request switches one off; on is refused (connected-systems.integration.ts)', 'specs.publishTargets.delete': 'ends the connection',
  'specs.arrivals.stop': 'ends what somebody chose', 'specs.arrivals.disconnect': 'ends what somebody chose',
  'specs.trackers.remove': 'ends the connection', 'specs.knowledgeRemovals.create': 'takes a text out of everything, such as what somebody asks to have deleted',
  // one's own
  'specs.agentChats.create': 'asking is reading', 'specs.agentChats.update': 'asking is reading', 'specs.agentChats.read': 'asking is reading', 'specs.agentChats.delete': 'asking is reading', 'specs.agentChats.createAttachment': 'asking is reading', 'specs.agentChats.deleteAttachment': 'asking is reading',
  'specs.comments.markRead': 'what somebody has read', 'specs.alerts.answer': 'that somebody has seen a hint',
  'specs.views.myWorkCreate': 'how somebody looks at a list', 'specs.views.update': 'how somebody looks at a list', 'specs.views.delete': 'how somebody looks at a list',
  // reading and exporting
  'specs.collab.ticket': 'opens a document to read it',
  'specs.documentFiles.create': 'a download', 'specs.documentFiles.createForDocument': 'a download', 'specs.codeImports.compare': 'reads the code and changes nothing in it', 'specs.codeUses.start': 'starts the machine that reads the code for an answer',
  // what has to be done after the end
  'specs.closing.updateDate': 'the dates after the end', 'specs.closing.deleteDate': 'the dates after the end', 'specs.closing.doneDate': 'the dates after the end',
  // the organisation's own, which stands in a table of projects too
  'specs.orgTemplates.put': 'the organisation\'s', 'specs.orgTemplates.reset': 'the organisation\'s', 'specs.repositoryTemplates.delete': 'the organisation\'s',
  'specs.orgTerms.create': 'the organisation\'s', 'specs.orgTerms.update': 'the organisation\'s', 'specs.orgTerms.delete': 'the organisation\'s',
  'specs.orgRequirementCases.put': 'the organisation\'s', 'specs.orgRequirementCases.reset': 'the organisation\'s', 'specs.ownTopics.delete': 'the organisation\'s', 'specs.controlLists.delete': 'the organisation\'s',
  'specs.programmes.addProject': 'the programme\'s', 'specs.programmes.removeProject': 'the programme\'s',
  'specs.programmeReleases.create': 'the programme\'s', 'specs.programmeReleases.update': 'the programme\'s', 'specs.programmeReleases.delete': 'the programme\'s', 'specs.programmeReleases.leaveOut': 'the programme\'s',
  'specs.programmeWeeks.write': 'the programme\'s', 'specs.programmeWeeks.edit': 'the programme\'s', 'specs.programmeWeeks.send': 'the programme\'s', 'specs.programmeWeeks.delete': 'the programme\'s',
  'specs.standards.add': 'the organisation\'s', 'specs.standards.update': 'the organisation\'s', 'specs.standards.updateRule': 'the organisation\'s', 'specs.standards.remove': 'the organisation\'s',
  'specs.standards.decide': 'what the organisation says to somebody who asked for an exception', 'specs.standards.withdraw': 'whoever asked for the exception needs it no more',
  'specs.knowledge.org.upload': 'the organisation\'s', 'specs.knowledge.org.createNote': 'the organisation\'s', 'specs.knowledge.org.folders.create': 'the organisation\'s', 'specs.knowledge.org.sources.create': 'the organisation\'s',
  'specs.knowledgeShared.projects.change': 'the organisation\'s source, and who reads it',
  'specs.knowledgeConnections.delete': 'the organisation\'s connection', 'specs.knowledgeConnections.pause': 'the organisation\'s connection', 'specs.knowledgeConnections.discard': 'a count that nobody confirmed',
  'specs.knowledgeConnections.readers.set': 'who may read', 'specs.knowledgeConnections.validity.set': 'the organisation\'s source', 'specs.knowledgeConnections.owner.set': 'who looks after the source',
  'incidents.agents.remove': 'the organisation\'s: an incident only says to which project it belongs', 'incidents.look': 'the same', 'incidents.repair': 'the same', 'incidents.draft.save': 'the same',
}

/** Studio and the company map have projects and entries of their own, which no parity plan closes. */
const ELSEWHERE = /^(studio|companyMap)/
/** What the platform writes down about a call, and the work it leaves for later. */
const NOT_OF_A_PROJECT = new Set(['audit_events', 'jobs', 'notifications', 'email_outbox', 'parity_plans', 'parity_closings'])

/** What waits for a workspace has the project that it is for, and none when it is somebody's own work in Cowork. */
const NONE_IS_NONE = new Set(['workspace_line'])

let w: OrgsWorld
let ctx: TwoOrgContext
let worlds = 0
const another = async () => { ctx = await twoOrgs(w, `rd${++worlds}`) }
/** An earlier route may have deleted the organisation, given it away or taken the Specs from it. Every later call would be refused for that, and say nothing. */
const isWhole = async () => {
  const { A } = ctx.members
  const answer = await w.call(A.owner, 'GET', `/api/v1/orgs/${ctx.orgA.id}`)
  return answer.status === 200 && answer.body.myRole === 'owner' && (await w.call(A.owner, 'GET', `/api/v1/orgs/${ctx.orgA.id}/spec-projects`)).status === 200
}

beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig() } })
  for (const flag of FLAGS.filter((f) => !f.killSwitch && f.key !== 'cloud.beta_allowlist')) await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${flag.key}, ${{ enabled: true, percent: 100 }}, now(), 'test') on conflict do nothing`
  await w.deps.flags.refresh()
  configureCoworkThreads(coworkThreadsEnvOf(w.deps))
  await w.t.admin.unsafe(`
    create table test_changed (at_table text not null, project_id uuid);
    create function test_change() returns trigger language plpgsql security definer as $$ declare of_it text := case tg_table_name when 'spec_projects' then 'id' else 'project_id' end; begin
      if tg_op <> 'INSERT' then insert into test_changed values (tg_table_name, (to_jsonb(old) ->> of_it)::uuid); end if;
      if tg_op <> 'DELETE' then insert into test_changed values (tg_table_name, (to_jsonb(new) ->> of_it)::uuid); end if;
      return null;
    end $$;
    do $$ declare t regclass; begin
      for t in
        with recursive of_a_project (oid) as (
          select 'spec_projects'::regclass::oid
          union
          select k.conrelid from pg_constraint k join of_a_project p on k.confrelid = p.oid
          where k.contype = 'f' and not exists (select 1 from pg_attribute a where a.attrelid = k.conrelid and a.attnum = any (k.conkey) and a.attname <> 'project_id' and not a.attnotnull)
        )
        select p.oid from of_a_project p join pg_class c on c.oid = p.oid and c.relkind = 'r' and not c.relispartition
      loop execute format('create trigger test_change after insert or update or delete on %s for each row execute function test_change()', t); end loop;
    end $$`)
  await another()
}, 120_000)
afterAll(async () => {
  configureCoworkThreads(null)
  await w?.close()
})

/** Switches the systems of all projects off that the organisation has now, in one call (`helpers/switched-off.ts` does it for one), and says which these are. */
async function switchOff(): Promise<ReadonlySet<string>> {
  const closed = (await w.t.admin`
    with plans as (
      insert into parity_plans (id, org_id, project_id, name, old_project_name)
      select gen_random_uuid(), p.org_id, p.id, 'Switched off for this test', 'Old' from spec_projects p where p.org_id = ${ctx.orgA.id} and p.kind = 'project' returning id, project_id
    )
    insert into parity_closings (id, org_id, project_id, plan_id, read_only_project_id, switched_off_on, closed_at)
    select gen_random_uuid(), ${ctx.orgA.id}, project_id, id, project_id, '2026-10-01', now() from plans returning project_id as id`) as Array<{ id: string }>
  await w.t.admin`truncate test_changed`
  return new Set(closed.map((p) => p.id))
}
const switchOn = () => w.t.admin`delete from parity_plans where org_id = ${ctx.orgA.id} and name = 'Switched off for this test'`

/** What an earlier route deleted, such as the project that many fixtures share, is there again in another organisation. */
async function setUp(fixture: IsolationFixture): Promise<FixtureSetup> {
  try {
    return await fixture.setup!(ctx)
  } catch {
    await another()
    return fixture.setup!(ctx)
  }
}

test('no route changes a project whose system was switched off, but the ones named here', async () => {
  const only = process.env.READ_ONLY_ONLY ? new RegExp(process.env.READ_ONLY_ONLY) : null
  const changed: string[] = []
  const reached = new Set<string>()
  for (const [id, route] of Object.entries(ROUTES) as Array<[string, AnyRouteDef]>) {
    const fixture = (ISOLATION_FIXTURES as Record<string, IsolationFixture | undefined>)[id]
    if (route.scope !== 'org' || route.method === 'GET' || ELSEWHERE.test(id) || typeof fixture?.setup !== 'function' || (only && !only.test(id))) continue
    if (!(await isWhole())) {
      await another()
      expect(await isWhole()).toBe(true)
    }
    const s = await setUp(fixture)
    const closed = await switchOff()
    const { method, path, body } = requestFor(route, s.input)
    const answer = await w.call(ctx.members.A.owner, method, path, body)
    const rows = (await w.t.admin`select distinct at_table as "table", project_id as "projectId" from test_changed`) as Array<{ table: string; projectId: string | null }>
    await switchOn()
    const tables = [...new Set(rows.filter((r) => !NOT_OF_A_PROJECT.has(r.table) && (r.projectId === null ? !NONE_IS_NONE.has(r.table) : closed.has(r.projectId))).map((r) => r.table))].sort()
    if (tables.length === 0) continue
    reached.add(id)
    if (!(id in MAY)) changed.push(`${id} answered ${answer.status} and changed ${tables.join(', ')}`)
  }
  expect(changed).toEqual([])
  // a reason that is needed no more is taken out of the list
  if (!only) expect(Object.keys(MAY).filter((id) => !reached.has(id))).toEqual([])
}, Math.max(300_000, Object.keys(ROUTES).length * 1_000))
