/**
 * LIV-1: what a step of an answer was about. The runner names a target as the agent named it (an id, a key, a file of a
 * repository); `lookUpTargets` finds it once, when the step starts, and only its id is kept. `targetReader` reads its title and
 * its link again for whoever looks at the step, with their rights at that moment:
 *
 * - a document: `documentAccess` (their role on its project, or the part of it they work on);
 * - a work item, a feedback item, a theme, a skill, a test case: a role on its project, for a test case the right to read tests;
 * - a knowledge file: `knowledge.read` on it (SAG-02's rules);
 * - a file of the code, or a repository: a role on the chat's project, and the repository still connected to it. When the
 *   organisation lets the agent read only what the person can open on the Git host (BRN-4), only the chat's owner sees them.
 *
 * Whatever is not found, or not theirs to open, is no target: the step then says "Read a document".
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatStepTarget } from '@nexgile/platform-client'
import type { SpecAgentChatStepTarget } from '@nexgile/shared/specs/agent-chat-steps'
import { readItem as readFeedbackItem, readTheme } from '../../feedback/store.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { orgGitSettings } from '../../modules/git/git-settings.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { documentAccess, effectiveRole, findLiveProject } from '../authz.ts'
import { fitText } from '../fit-text.ts'
import { findItem, keyOf, readItem } from '../work-items/records.ts'
import { citedRepository, codeUrl, projectRepositories, type ConnectedRepository } from './citations.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const STEP_PATH_MAX_CHARS = 1000

/** A step's target as it is kept: an id, and for a file of the code where it is in its repository. */
export interface StoredTarget {
  kind: AgentChatStepTarget['kind']
  id: string
  path: string | null
  line: number | null
}

type Repositories = ReadonlyMap<string, ConnectedRepository>

// ── when a step starts ──────────────────────────────────────────────────────

const only = (rows: ReadonlyArray<{ id: string }>): string | null => rows[0]?.id ?? null

/** The number of a key such as `FB-12`, or null. */
const numberOf = (ref: string, prefix: string): number | null => {
  const m = new RegExp(`^${prefix}-([1-9][0-9]{0,8})$`, 'i').exec(ref)
  return m ? Number(m[1]) : null
}

/** The project a call named (its key or id), or the chat's. */
async function projectOf(tx: OrgTx, target: SpecAgentChatStepTarget, chatProjectId: string): Promise<string | null> {
  if (!target.project || target.project === chatProjectId) return chatProjectId
  const byId = UUID.test(target.project)
  return only(await tx.named('specs.agent_chat.step_project')<{ id: string }>`
    select id from spec_projects where org_id = ${tx.orgId} and ${byId ? tx.fragment`id = ${target.project}` : tx.fragment`key = ${target.project}`}`)
}

/** RPO-10: a file of a release is named `owner/name@<release>/path`; it is shown as the file of its repository. */
function inRepository(repositories: Repositories, ref: string): { repository: ConnectedRepository; path: string; ofRelease: boolean } | null {
  const named = (place: string) => {
    const [owner = '', name = '', ...rest] = place.split('/')
    return citedRepository(repositories, { repository: `${owner}/${name}`, path: rest.join('/') })
  }
  const found = named(ref)
  if (found) return { ...found, ofRelease: false }
  const release = /^([^@]+)@[^/]+\/(.+)$/.exec(ref)
  const of = release && named(`${release[1]}/${release[2]}`)
  return of ? { ...of, ofRelease: true } : null
}

async function lookUp(tx: OrgTx, target: SpecAgentChatStepTarget, { projectId: chatProjectId, userId }: { projectId: string; userId: string }, repositories: () => Promise<Repositories>): Promise<StoredTarget | null> {
  const { ref } = target
  const found = (id: string | null): StoredTarget | null => (id ? { kind: target.kind, id, path: null, line: null } : null)
  const isId = UUID.test(ref)
  switch (target.kind) {
    case 'document': {
      if (!target.part) return isId ? found(only(await tx.named('specs.agent_chat.step_document')<{ id: string }>`select id from spec_documents where org_id = ${tx.orgId} and id = ${ref}`)) : null
      const projectId = await projectOf(tx, target, chatProjectId)
      if (!projectId) return null
      return found(only(await tx.named('specs.agent_chat.step_spec_document')<{ id: string }>`
        select d.id from specs s join spec_documents d on d.org_id = s.org_id and d.spec_id = s.id
        where s.org_id = ${tx.orgId} and ${isId ? tx.fragment`s.id = ${ref}` : tx.fragment`s.project_id = ${projectId} and s.slug = ${ref}`}
          and s.deleted_at is null and d.kind = ${target.part} and d.deleted_at is null
        limit 1`))
    }
    case 'workItem':
      return found((await findItem(tx, ref))?.id ?? null)
    case 'knowledgeFile':
      return isId ? found((await readableKnowledgeFiles(tx, userId, [ref])).has(ref.toLowerCase()) ? ref : null) : null
    case 'skill': {
      const projectId = await projectOf(tx, target, chatProjectId)
      return projectId
        ? found(only(await tx.named('specs.agent_chat.step_skill')<{ id: string }>`
            select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'skill' and deleted_at is null
              and ${isId ? tx.fragment`id = ${ref}` : tx.fragment`name = ${ref}`} limit 1`))
        : null
    }
    case 'feedbackItem':
    case 'theme': {
      const number = numberOf(ref, target.kind === 'theme' ? 'THM' : 'FB')
      const projectId = number === null ? null : await projectOf(tx, target, chatProjectId)
      if (!projectId) return null
      return found(only(
        target.kind === 'theme'
          ? await tx.named('specs.agent_chat.step_theme')<{ id: string }>`select id from feedback_themes where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${number}`
          : await tx.named('specs.agent_chat.step_feedback')<{ id: string }>`select id from feedback_items where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${number}`,
      ))
    }
    case 'testCase': {
      const number = numberOf(ref, 'TC')
      if (!isId && number === null) return null
      const projectId = isId ? null : await projectOf(tx, target, chatProjectId)
      if (!isId && !projectId) return null
      return found(only(await tx.named('specs.agent_chat.step_case')<{ id: string }>`
        select id from test_cases where org_id = ${tx.orgId} and ${isId ? tx.fragment`id = ${ref}` : tx.fragment`project_id = ${projectId} and number = ${number}`}`))
    }
    case 'repository': {
      const all = await repositories()
      const one = isId ? [...all.values()].find((r) => r.id === ref.toLowerCase()) : all.get(ref.toLowerCase())
      return found(one?.id ?? null)
    }
    case 'code': {
      const at = inRepository(await repositories(), ref)
      if (!at || !at.path || at.path.length > STEP_PATH_MAX_CHARS || at.path.split('/').includes('..')) return null
      return { kind: 'code', id: at.repository.id, path: at.path, line: at.ofRelease ? null : (target.line ?? null) }
    }
  }
}

/** The targets of steps that start in `turn`, in their order; null for one that is not there. */
export async function lookUpTargets(tx: OrgTx, turn: { projectId: string; userId: string }, targets: ReadonlyArray<SpecAgentChatStepTarget | undefined>): Promise<Array<StoredTarget | null>> {
  let connected: Promise<Repositories> | null = null
  const repositories = () => (connected ??= projectRepositories(tx, turn.projectId))
  const out: Array<StoredTarget | null> = []
  for (const target of targets) out.push(target ? await lookUp(tx, target, turn, repositories) : null)
  return out
}

// ── when somebody looks at it ───────────────────────────────────────────────

export interface StepReader {
  userId: string
  /** The project of the chat. */
  projectId: string
  /** The chat is the reader's own: its agent read the code for them. */
  owner: boolean
}

export interface ShownTarget {
  target: AgentChatStepTarget
  /** What stands in the step's name. */
  title: string
}

export interface TargetToShow extends StoredTarget {
  commit: string | null
}

/** The targets as `reader` may see them now. Each is read once, however many steps name it. */
export function targetReader(tx: OrgTx, reader: StepReader): (target: TargetToShow) => Promise<ShownTarget | null> {
  const seen = new Map<string, Promise<ShownTarget | null>>()
  const roles = new Map<string, Promise<boolean>>()
  const hasRole = (projectId: string): Promise<boolean> => {
    let known = roles.get(projectId)
    if (!known) {
      known = findLiveProject(tx, projectId).then(async (project) => project !== null && (await effectiveRole(tx, { userId: reader.userId }, project)) !== null)
      roles.set(projectId, known)
    }
    return known
  }
  let connected: Promise<Map<string, ConnectedRepository>> | null = null
  const repository = async (id: string): Promise<ConnectedRepository | null> => {
    connected ??= (async () => {
      if (!(await hasRole(reader.projectId))) return new Map<string, ConnectedRepository>()
      if (!reader.owner && (await orgGitSettings(tx)).agentReadsPersonAccess) return new Map<string, ConnectedRepository>()
      return new Map([...(await projectRepositories(tx, reader.projectId)).values()].map((r) => [r.id, r]))
    })()
    return (await connected).get(id) ?? null
  }

  const show = async (t: TargetToShow): Promise<ShownTarget | null> => {
    switch (t.kind) {
      case 'document': {
        if ((await documentAccess(tx, { userId: reader.userId }, t.id)) === 'none') return null
        const [d] = await tx.named('specs.agent_chat.step_document_title')<{ kind: string; title: string; name: string | null; specSlug: string | null; specName: string | null; projectKey: string }>`
          select d.kind, d.title, d.name, s.slug as "specSlug", s.title as "specName", p.key as "projectKey"
          from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
          left join specs s on s.org_id = d.org_id and s.id = d.spec_id
          where d.org_id = ${tx.orgId} and d.id = ${t.id} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
        if (!d) return null
        const target = { kind: 'document' as const, id: t.id, title: fitText(d.title, 300), documentKind: fitText(d.kind, 40), projectKey: d.projectKey, specSlug: d.specSlug, specName: d.specName === null ? null : fitText(d.specName, 200), documentName: d.name }
        return { target, title: target.specName ? `${target.specName} › ${target.title}` : target.title }
      }
      case 'workItem': {
        const item = await readItem(tx, t.id)
        if (!item || !(await hasRole(item.projectId))) return null
        const target = { kind: 'workItem' as const, id: item.id, key: keyOf(item), title: fitText(item.title, 300) }
        return { target, title: `${target.key} ${target.title}` }
      }
      case 'feedbackItem':
      case 'theme': {
        const row = t.kind === 'theme' ? await readTheme(tx, t.id) : await readFeedbackItem(tx, t.id)
        if (!row || !(await hasRole(row.projectId))) return null
        const target = { kind: t.kind, id: row.id, number: row.number, title: fitText(row.title, 300) }
        return { target, title: `${t.kind === 'theme' ? 'THM' : 'FB'}-${row.number} ${target.title}` }
      }
      case 'knowledgeFile': {
        const file = (await readableKnowledgeFiles(tx, reader.userId, [t.id])).get(t.id)
        return file ? { target: { kind: 'knowledgeFile', id: t.id, name: fitText(file.name, 300) }, title: fitText(file.name, 300) } : null
      }
      case 'skill': {
        const [s] = await tx.named('specs.agent_chat.step_skill_title')<{ projectId: string; name: string | null; title: string }>`
          select project_id as "projectId", name, title from spec_documents where org_id = ${tx.orgId} and id = ${t.id} and kind = 'skill' and deleted_at is null`
        if (!s || !(await hasRole(s.projectId))) return null
        return { target: { kind: 'skill', id: t.id, name: fitText(s.name ?? '', 200), title: fitText(s.title, 300) }, title: fitText(s.title, 300) }
      }
      case 'testCase': {
        const [c] = await tx.named('specs.agent_chat.step_case_title')<{ projectId: string; number: number; title: string }>`
          select project_id as "projectId", number, title from test_cases where org_id = ${tx.orgId} and id = ${t.id} and deleted_at is null`
        if (!c || !(await hasRole(c.projectId)) || !(await mayOnTests(tx, reader.userId, c.projectId, 'tests.read'))) return null
        const target = { kind: 'testCase' as const, id: t.id, key: `TC-${c.number}`, title: fitText(c.title, 300) }
        return { target, title: `${target.key} ${target.title}` }
      }
      case 'repository': {
        const repo = await repository(t.id)
        if (!repo) return null
        const url = /^https?:\/\//.test(repo.htmlUrl) && repo.htmlUrl.length <= 2048 ? repo.htmlUrl : null
        return { target: { kind: 'repository', repository: fitText(repo.fullName, 200), url }, title: fitText(repo.fullName, 200) }
      }
      case 'code': {
        const repo = await repository(t.id)
        if (!repo || t.path === null) return null
        const target = { kind: 'code' as const, repository: fitText(repo.fullName, 200), path: t.path, line: t.line, url: codeUrl(repo, t.path, t.line, t.commit) }
        return { target, title: t.path }
      }
    }
  }
  return (target) => {
    const key = JSON.stringify([target.kind, target.id, target.path, target.line, target.commit])
    let shown = seen.get(key)
    if (!shown) {
      shown = show(target)
      seen.set(key, shown)
    }
    return shown
  }
}
