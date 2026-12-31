/**
 * "Where to begin" on a project's home (SHL-4, QAL): somebody who has opened next to nothing here, such as a new colleague of a project
 * that runs for a year, is told what the project is about, what changed last, which work nobody has, and whom they can ask.
 *
 * - The browser remembers what a person opened, so the question of it (`opened.ts`) says who that is: with fewer than
 *   `PROJECT_HOME_LIMITS.beginsBelow` things in it, the answer has this beside them.
 * - Read with the person's own rights, like the rest of the home: somebody with a part of the project gets what is in it. A guest is not
 *   told who the people are and is given no work item, and nobody is offered work that they may not take.
 * - Nothing written and no work: null. An empty project has its own first words.
 */
import type { OrgTx } from '@nexgile/db'
import { PROJECT_HOME_LIMITS, UNTAKEN_ITEM_STATUSES, type ProjectBegin } from '@nexgile/platform-client'
import { STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import { hasOwnText, starterLines } from '@nexgile/spec-model/starter-text'
import { memberMay } from '../authz/own-roles.ts'
import { ownsProjectRow, runsProjectRow, type SpecsAction } from './authz.ts'
import { ofToday } from './past-work/today.ts'

/** The lines of the starter product and steering documents: none of them is a team's own text. */
export const PRODUCT_STARTER_LINES = starterLines(STARTER_PROJECT_DOCS.map((d) => d.markdown))

/** Which of them says best what the project is; the others by their last change. */
const SAYS_WHAT_IT_IS = ['product', 'problem', 'users']
/** Read at most, for those that hold nothing but the starter text. */
const ABOUT_READ = SAYS_WHAT_IT_IS.length * 2 + PROJECT_HOME_LIMITS.begin

async function aboutTheProject(tx: OrgTx, projectId: string): Promise<ProjectBegin['about']> {
  const rows = await tx.named('specs.begin.about')<ProjectBegin['about'][number] & { markdown: string }>`
    select d.id as "documentId", d.kind, d.name, left(d.title, 200) as title, left(d.markdown, 65536) as markdown from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.deleted_at is null
      and (d.kind = 'product' or (d.kind = 'steering' and d.name = 'product'))
    order by array_position(${`{${SAYS_WHAT_IT_IS.join(',')}}`}::text[], d.name) nulls last, d.kind, d.updated_at desc, d.id limit ${ABOUT_READ}`
  return rows
    .filter((d) => hasOwnText(d.markdown, PRODUCT_STARTER_LINES))
    .slice(0, PROJECT_HOME_LIMITS.begin)
    .map(({ documentId, kind, name, title }) => ({ documentId, kind, name, title }))
}

/** The specs that somebody wrote in, in the order of the list of requirements. */
async function changedLast(tx: OrgTx, projectId: string): Promise<ProjectBegin['changed']> {
  const rows = await tx.named('specs.begin.changed')<Omit<ProjectBegin['changed'][number], 'at'> & { at: Date }>`
    select d.id as "documentId", s.slug as "specSlug", d.kind, left(s.title, 200) as title, s.updated_at as at from specs s
    join spec_documents d on d.org_id = s.org_id and d.project_id = s.project_id and d.spec_id = s.id and d.kind = case s.type when 'bugfix' then 'bugfix' else 'requirements' end and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null and (d.is_written or s.workflow -> 'approvals' -> d.kind is not null)
    order by s.updated_at desc, s.id limit ${PROJECT_HOME_LIMITS.begin}`
  return rows.map((r) => ({ ...r, at: r.at.toISOString() }))
}

/** As many as the list of work items shows for the address that the page gives them. */
async function untaken(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('specs.begin.untaken')<{ n: number }>`
    select count(*)::int as n from work_items w left join specs s on s.org_id = w.org_id and s.id = w.spec_id
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.assignee_user_id is null and w.status = any(${`{${UNTAKEN_ITEM_STATUSES.join(',')}}`}::text[]) and ${ofToday(tx)} and s.deleted_at is null`
  return row!.n
}

/** The Owners that the project has itself, else its Admins, without the one who asks: an Owner of the organisation may never have been in it. */
async function whoRunsIt(tx: OrgTx, projectId: string, userId: string): Promise<string[]> {
  const rows = await tx.named('specs.begin.people')<{ name: string; role: string }>`
    select btrim(left(u.display_name, 200)) as name, pm.role from spec_project_members pm
    join memberships m on m.org_id = pm.org_id and m.user_id = pm.user_id and ${memberMay(tx, 'specs.work')} join users u on u.id = pm.user_id and u.deleted_at is null
    where pm.org_id = ${tx.orgId} and pm.project_id = ${projectId} and ${runsProjectRow(tx)} and pm.user_id <> ${userId}::uuid and btrim(u.display_name) <> ''
    order by ${ownsProjectRow(tx)} desc, pm.created_at, pm.user_id limit ${PROJECT_HOME_LIMITS.beginPeople}`
  return rows.filter((p) => p.role === rows[0]!.role).map((p) => p.name)
}

export async function whereToBegin(tx: OrgTx, projectId: string, who: { userId: string; allowed: readonly SpecsAction[]; isGuest: boolean }): Promise<ProjectBegin | null> {
  const about = await aboutTheProject(tx, projectId)
  const changed = await changedLast(tx, projectId)
  const free = !who.isGuest && who.allowed.includes('workItem.write') ? await untaken(tx, projectId) : 0
  if (about.length === 0 && changed.length === 0 && free === 0) return null
  return { about, changed, free, people: who.isGuest ? [] : await whoRunsIt(tx, projectId, who.userId) }
}
