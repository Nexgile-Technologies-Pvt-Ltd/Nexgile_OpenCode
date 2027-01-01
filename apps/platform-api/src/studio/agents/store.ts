/** The files of agents over all projects of an organisation, and the releases in which they stand (#1770). Rules are in service.ts. */
import type { OrgTx } from '@nexgile/db'
import { textList } from '../lists.ts'

/** One content of a file (`studio_files`). */
export interface OneFile {
  projectId: string
  path: string
  fromVersion: number
  sha256: string
  sizeBytes: number
}
/** That of an agent. */
export interface AgentFile extends OneFile {
  /** The project of the main branch: a release can come from another one (BLD-8). */
  mainId: string
}

const FILES = 'agents/%.yaml'

export interface ProjectOfAgents {
  id: string
  title: string
  description: string
  version: number
  updatedAt: Date
}

/** The projects that are not deleted. The one that changed last comes first. */
export function listOfProjects(tx: OrgTx): Promise<ProjectOfAgents[]> {
  return tx.named('studio.agents.projects')<ProjectOfAgents>`
    select id, title, description, version, updated_at as "updatedAt" from studio_projects where org_id = ${tx.orgId} and branch_of is null and deleted_at is null order by updated_at desc, id`
}

/** The agents in the newest version of each project. The projects come first and each one looks up its files (`offset 0`), whatever the database guesses about how many there are. */
export function newestAgents(tx: OrgTx, limit: number): Promise<AgentFile[]> {
  return tx.named('studio.agents.newest')<AgentFile>`
    select f.project_id as "projectId", p.id as "mainId", f.path, f.from_version as "fromVersion", f.sha256, f.size_bytes as "sizeBytes"
    from studio_projects p cross join lateral (select n.* from studio_files n
      where n.org_id = p.org_id and n.project_id = p.id and n.to_version is null and n.path >= 'agents/' and n.path < 'agents0' and n.path like ${FILES} offset 0) f
    where p.org_id = ${tx.orgId} and p.branch_of is null and p.deleted_at is null order by p.updated_at desc, p.id, f.path limit ${limit}`
}

export interface ReleaseOfAgents {
  projectId: string
  mainId: string
  projectVersion: number
  version: string
  digest: string
  publishedAt: Date
  /** The last one of its project for the real work that nobody took back. */
  isLast: boolean
}

/** The last release of each project, and each one with one of these digests: they are active somewhere. */
export function releasesOf(tx: OrgTx, digests: readonly string[]): Promise<ReleaseOfAgents[]> {
  return tx.named('studio.agents.releases')<ReleaseOfAgents>`
    select project_id as "projectId", main_id as "mainId", project_version as "projectVersion", version, digest, published_at as "publishedAt", nth = 1 and state = 'published' and not for_tests as "isLast"
    from (select r.*, coalesce(p.branch_of, p.id) as main_id, row_number() over (partition by coalesce(p.branch_of, p.id), r.state, r.for_tests order by r.published_at desc, r.id desc) as nth
      from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
      where r.org_id = ${tx.orgId} and r.state in ('published', 'taken_back')) as one
    where (nth = 1 and state = 'published' and not for_tests) or digest = any(${textList(tx, digests)})`
}

export interface AgentInVersion extends AgentFile {
  version: number
}

/** The agents in these versions. */
export function agentsIn(tx: OrgTx, versions: ReadonlyArray<{ projectId: string; mainId: string; version: number }>): Promise<AgentInVersion[]> {
  if (versions.length === 0) return Promise.resolve([])
  return tx.named('studio.agents.in_versions')<AgentInVersion>`
    select w.version, f.project_id as "projectId", w."mainId", f.path, f.from_version as "fromVersion", f.sha256, f.size_bytes as "sizeBytes"
    from jsonb_to_recordset((${{ versions }}::jsonb)->'versions') as w("projectId" uuid, "mainId" uuid, version int)
    join studio_files f on f.org_id = ${tx.orgId} and f.project_id = w."projectId" and f.path like ${FILES} and f.from_version <= w.version and (f.to_version is null or f.to_version > w.version)`
}

export interface PartInVersion extends OneFile {
  version: number
  /** Of an agent: when a file with this name came first, into the main branch when it was there, and when this content came. */
  madeAt: Date | null
  changedAt: Date | null
}

/** The agents, workflows, reads and actions in these versions (BLD-3). */
export function partsIn(tx: OrgTx, versions: ReadonlyArray<{ projectId: string; mainId: string; version: number }>): Promise<PartInVersion[]> {
  const wanted = versions.map(({ projectId, mainId, version }) => ({ projectId, mainId, version }))
  return tx.named('studio.agents.parts')<PartInVersion>`
    select w.version, f.project_id as "projectId", f.path, f.from_version as "fromVersion", f.sha256, f.size_bytes as "sizeBytes", c.created_at as "changedAt", m.created_at as "madeAt"
    from jsonb_to_recordset((${{ wanted }}::jsonb)->'wanted') as w("projectId" uuid, "mainId" uuid, version int)
    cross join (values ('agents/', 'agents0'), ('ontology/actions/', 'ontology/actions0'), ('ontology/reads/', 'ontology/reads0'), ('workflows/', 'workflows0')) as d(first, last)
    cross join lateral (select n.* from studio_files n where n.org_id = ${tx.orgId} and n.project_id = w."projectId" and n.path >= d.first and n.path < d.last and n.path like '%.yaml'
      and n.from_version <= w.version and (n.to_version is null or n.to_version > w.version) offset 0) f
    left join studio_versions c on d.first = 'agents/' and c.org_id = ${tx.orgId} and c.project_id = f.project_id and c.version = f.from_version
    left join lateral (select v.created_at from (values (0, w."mainId"), (1, w."projectId")) as p(nth, id)
      join studio_files o on o.org_id = ${tx.orgId} and o.project_id = p.id and o.path = f.path join studio_versions v on v.org_id = o.org_id and v.project_id = o.project_id and v.version = o.from_version
      order by p.nth, o.from_version limit 1) m on d.first = 'agents/'`
}

/** What these files say, in no order. */
export function contentsOf(tx: OrgTx, files: ReadonlyArray<Pick<OneFile, 'projectId' | 'path' | 'fromVersion'>>): Promise<Array<{ sha256: string; path: string; content: string }>> {
  const wanted = files.map(({ projectId, path, fromVersion }) => ({ projectId, path, fromVersion }))
  return tx.named('studio.agents.contents')<{ sha256: string; path: string; content: string }>`
    select f.sha256, f.path, f.content from jsonb_to_recordset((${{ wanted }}::jsonb)->'wanted') as w("projectId" uuid, path text, "fromVersion" int)
    join studio_files f on f.org_id = ${tx.orgId} and f.project_id = w."projectId" and f.path = w.path and f.from_version = w."fromVersion"`
}
