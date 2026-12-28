/**
 * KNW-3: what somebody who left kept for themselves, for a colleague (docs/runbooks/privacy-requests.md#hand-over-of-private-pages). Only
 * support does it, on the written request of an owner of the organisation, as with the other requests about somebody's personal data:
 *
 *   bun run admin private-area list --org <slug> --user <email>
 *   bun run admin private-area hand-over --org <slug> --project <key> --from <email> --to <email> --reason "<ticket>" --operator <email>
 *
 * The area becomes a private project of its own, whose Owner is the colleague: with its pages, their versions and comments, its files and its
 * folders, all at their ids. So nothing is mixed with what that colleague keeps for themselves, and nobody else sees it until they say so.
 * It is refused while its person still has a role on the project: they can publish it. The audit log of the organisation has a row.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { orgIdForSlug } from '../../beta/allowlist.ts'
import { findLiveProject } from '../authz.ts'
import { addBuiltinSkills } from '../builtin-skills.ts'
import { DEFAULT_SPECS_LIMITS, SPECS_RETENTION_DAYS, type SpecsContext } from '../store.ts'
import { copyOrgTemplates } from '../templates.ts'
import { noteWhetherLeft } from './leaving.ts'

/** What the operator is told in place of a change. */
export class HandOverRefused extends Error {
  override readonly name = 'HandOverRefused'
}

interface AreaOfPerson {
  id: string
  projectId: string
  projectKey: string
  projectName: string
  /** The project is deleted and waits for its date: whether its people have a role is not known then. */
  waits: boolean
  files: number
  leftAt: Date | null
}

export interface ListedArea {
  projectKey: string
  /** The project is deleted; the area goes with it, or both are there again. */
  waits: boolean
  files: number
  /** Since when its person has had no role on the project, and when it is deleted; null while they have one. */
  leftAt: Date | null
  deletedAfter: Date | null
}

export interface HandOverDeps {
  db: Db
  auditSink: AuditSink
  now: () => number
}

const NAME_MAX = 120

async function requireOrg(db: Db, slug: string): Promise<string> {
  const orgId = await db.system('privacy.deletion', (tx) => orgIdForSlug(tx, slug), { name: 'privacy.private_area_org' })
  if (!orgId) throw new HandOverRefused('no organisation with that slug')
  return orgId
}

async function requirePerson(db: Db, email: string): Promise<string> {
  const rows = await db.system(
    'privacy.deletion',
    (tx: Tx) => tx.named('privacy.private_area_person')<{ id: string }>`select id from users where lower(primary_email::text) = lower(${email.trim()}) and deleted_at is null order by created_at limit 2`,
    { name: 'privacy.private_area_person' },
  )
  if (rows.length !== 1) throw new HandOverRefused(rows.length === 0 ? `no person with the email address ${email.trim()}` : `two accounts have the email address ${email.trim()}`)
  return rows[0]!.id
}

/** The person's areas in the organisation, after a look at whether they still have a role on each project. */
async function areasOf(deps: HandOverDeps, orgId: string, userId: string): Promise<AreaOfPerson[]> {
  const read = () =>
    deps.db.withOrg(
      orgId,
      (tx) => tx.named('privacy.private_areas')<AreaOfPerson>`
        select a.id, a.private_of as "projectId", p.key as "projectKey", p.name as "projectName", p.archived_at is not null as waits, a.private_left_at as "leftAt",
          (select count(*)::int from knowledge_files f where f.org_id = a.org_id and f.project_id = a.id and f.status <> 'deleted') as files
        from spec_projects a join spec_projects p on p.org_id = a.org_id and p.id = a.private_of
        where a.org_id = ${orgId} and a.kind = 'private' and a.private_to = ${userId} order by p.key`,
      { name: 'privacy.private_areas', privateAreas: 'platform' },
    )
  for (const { id, projectId } of await read()) await noteWhetherLeft(deps.db, { orgId, id, projectId, userId }, new Date(deps.now()))
  return read()
}

export async function listPrivateAreas(deps: HandOverDeps, of: { org: string; user: string }): Promise<ListedArea[]> {
  const orgId = await requireOrg(deps.db, of.org)
  const areas = await areasOf(deps, orgId, await requirePerson(deps.db, of.user))
  return areas.map(({ projectKey, waits, files, leftAt }) => ({ projectKey, waits, files, leftAt, deletedAfter: leftAt && new Date(leftAt.getTime() + SPECS_RETENTION_DAYS * 86_400_000) }))
}

/** The colleague is a member who may do more than look, so that they can work with what they get. */
async function requireReceiver(tx: OrgTx, userId: string): Promise<void> {
  const [member] = await tx.named('privacy.private_area_receiver')<{ role: string }>`select role from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
  if (!member) throw new HandOverRefused('the person to give it to is not a member of the organisation')
  if (member.role === 'viewer') throw new HandOverRefused('the person to give it to may only look at things in the organisation; name somebody else')
}

/** Makes the area a private project whose Owner is the colleague. */
export async function handOverPrivateArea(deps: HandOverDeps, ask: { org: string; project: string; from: string; to: string; reason: string; operator: string }): Promise<{ projectId: string; key: string; files: number }> {
  const orgId = await requireOrg(deps.db, ask.org)
  const [from, to] = [await requirePerson(deps.db, ask.from), await requirePerson(deps.db, ask.to)]
  if (from === to) throw new HandOverRefused('--from and --to are the same person')
  const area = (await areasOf(deps, orgId, from)).find((a) => a.projectKey === ask.project.trim().toUpperCase())
  if (!area) throw new HandOverRefused('they keep nothing for themselves in a project with that key')
  if (area.waits) throw new HandOverRefused('the project waits to be deleted: restore it first')
  if (!area.leftAt) throw new HandOverRefused('they still have a role on the project: ask them to publish what the others need')
  const at = new Date(deps.now())
  const sctx: SpecsContext = { audit: deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: deps.now }
  return deps.db.withOrg(
    orgId,
    async (tx) => {
      if (!(await findLiveProject(tx, area.projectId))) throw new HandOverRefused('the project was deleted in the last moment')
      await requireReceiver(tx, to)
      const [made] = await tx.named('privacy.private_area_hand_over')<{ key: string }>`
        update spec_projects set kind = 'project', private_of = null, private_to = null, private_left_at = null, name = ${`Private pages from ${area.projectName}`.slice(0, NAME_MAX)}, updated_at = ${at}
        where org_id = ${orgId} and id = ${area.id} and kind = 'private' and private_to = ${from} and private_left_at is not null returning key`
      if (!made) throw new HandOverRefused('it changed in the last moment; look at the list again')
      await tx.named('privacy.private_area_owner')`
        insert into spec_project_members (org_id, project_id, user_id, role, added_by, created_at, updated_at) values (${orgId}, ${area.id}, ${to}, 'owner', ${to}, ${at}, ${at})`
      // what every new project has
      await copyOrgTemplates(tx, sctx, { userId: to, source: 'person' }, area.id, at)
      await addBuiltinSkills(tx, sctx, area.id)
      await deps.auditSink.record(
        {
          action: 'specs.private_area.handed_over',
          orgId,
          actor: { type: 'operator', id: ask.operator },
          target: { type: 'spec_project', id: area.id },
          outcome: 'success',
          details: { project_id: area.projectId, from_user_id: from, to_user_id: to, files: area.files, reason: ask.reason.slice(0, 200) },
        },
        tx,
      )
      return { projectId: area.id, key: made.key, files: area.files }
    },
    { name: 'privacy.private_area_hand_over', privateAreas: 'platform' },
  )
}
