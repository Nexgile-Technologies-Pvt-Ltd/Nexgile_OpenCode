/**
 * A project whose pages hang together, for the tests of what is connected (LNK-1): a meeting in which a criterion was decided, the
 * theme that asked for it, its feature, design and work, a pull request and a test that passed; and one source that only the owner
 * may open. Most of it is made through the API, as people make it.
 */
import type { ConnectionMeaning, ConnectionNode, Connections, OpenConnectionNode } from '@nexgile/platform-client'
import { Connections as ConnectionsSchema } from '@nexgile/platform-client'
import { expect } from 'bun:test'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import { transcriptMarkdown, type SpokenLine } from '@nexgile/file-readers/transcript-text'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { createLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab } from '../../collab/index.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { startDesignDocs } from '../../design-docs/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })

export type Who = 'owner' | 'editor' | 'commenter' | 'viewer' | 'guest' | 'stranger' | 'outsider'

export interface Project {
  id: string
  key: string
}
export interface Spec {
  id: string
  slug: string
  requirements: string
  design: string
  tasks: string
}
export interface Item {
  id: string
  number: number
  key: string
}

export const CRITERIA = {
  a: 'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the return.',
  b: 'WHEN the order is a gift THE SYSTEM SHALL ask for the giver.',
  c: 'WHEN a return is accepted THE SYSTEM SHALL pay the money back to the original card.',
}
export const requirements = (one: readonly string[] = [CRITERIA.a, CRITERIA.b], two: readonly string[] = [CRITERIA.c]) =>
  `# Requirements: Returns\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Ask for a return\n\n**User Story:** As a buyer, I want to send something back.\n\n#### Acceptance Criteria\n\n${one.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\n### Requirement 2: Pay it back\n\n#### Acceptance Criteria\n\n${two.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`

export async function connectionsWorld(name: string, options: Parameters<typeof orgsWorld>[0] = {}) {
  const w: OrgsWorld = await orgsWorld(options)
  const c: TwoOrgContext = await twoOrgs(w, name)
  const A = c.orgA.id
  const P = { owner: c.members.A.owner, outsider: c.members.B.owner } as Record<Who, Person>
  for (const who of ['editor', 'commenter', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(uniqueEmail(`${name}-${who}`, 'a.test'))
    // the right on the project alone lets them in, and the organisation's viewer is the lowest there
    await addMember(w, A, P[who], who === 'viewer' ? 'viewer' : 'editor')
  }
  P.guest = await w.signIn(uniqueEmail(`${name}-guest`, 'client.test'))
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const stopLinks = startDesignDocs({ db: w.t.db, logger: quiet })
  // a source is named at a place of the live document
  const webSockets = new WebSocketRouteRegistry()
  const collab = await startCollab({
    db: w.t.db,
    config: { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100 },
    logger: quiet,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets,
    flags: w.deps.flags,
  })
  const org = `/api/v1/orgs/${A}`
  let made = 0

  /** A call that must work; its body. */
  const ok = async (who: Person, method: string, path: string, body?: unknown): Promise<any> => {
    const res = await w.call(who, method, `${org}${path}`, body)
    expect({ path, status: Math.floor(res.status / 100), body: res.status < 300 ? null : res.body }).toEqual({ path, status: 2, body: null })
    return res.body
  }

  const x = {
    w, c, A, P, org, ok,
    /** For a server that people open pages on (`startServers`). */
    webSockets,

    async project(o: { guest?: boolean } = {}): Promise<Project> {
      const key = `CO${(++made).toString(36).toUpperCase().padStart(2, '0')}`
      const by = { userId: P.owner.userId, source: 'person' as const }
      const id = await w.t.db.withOrg(
        A,
        async (tx) => {
          const project = await createProject(tx, sctx, by, { name: `Shop ${key}`, key, description: 'LNK-1', visibility: 'private' })
          for (const who of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, by, project.id, P[who].userId, who)
          return project.id
        },
        { userId: P.owner.userId },
      )
      if (o.guest) await guestRows(w.t.admin, { orgId: A, projectId: id, by: P.owner.userId, userId: P.guest.userId, email: P.guest.email, role: 'viewer', now: w.clock.now })
      return { id, key }
    },

    async spec(p: Project, title: string, o: { requirements?: string; design?: string; features?: string[] } = {}): Promise<Spec> {
      const out = await w.t.db.withOrg(
        A,
        (tx) => createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { name: title, type: 'feature', markdown: { requirements: o.requirements ?? requirements(), ...(o.design === undefined ? {} : { design: o.design }) } }),
        { userId: P.owner.userId },
      )
      for (const feature of o.features ?? []) await w.t.admin`insert into spec_feature_links (org_id, project_id, spec_id, document_id) values (${A}, ${p.id}, ${out.spec.id}, ${feature})`
      const of = (kind: string) => out.documents.find((d) => d.kind === kind)!.id
      return { id: out.spec.id, slug: out.spec.slug, requirements: of('requirements'), design: of('design'), tasks: of('tasks') }
    },

    document: async (p: Project, body: Record<string, unknown>): Promise<{ id: string; name: string }> => ok(P.editor, 'POST', `/spec-projects/${p.id}/documents`, body),

    /** Writes a document as the co-editing service does, with what follows from it (its links and mentions). */
    async write(documentId: string, markdown: string): Promise<void> {
      const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.editor.userId })
      if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
      await runMaterializedHandlers(out.event, quiet)
    },

    async rule(p: Project, featureId: string, ref: string, text: string, position = 0): Promise<string> {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into feature_rules (id, org_id, project_id, document_id, ref, section, text, position) values (${id}, ${A}, ${p.id}, ${featureId}, ${ref}, 'requirements', ${text}, ${position})`
      return id
    },

    /** The criterion of the spec changes the rule. */
    async changes(p: Project, spec: Pick<Spec, 'id'>, criterion: string, ruleId: string, status = 'active'): Promise<void> {
      await w.t.admin`insert into spec_rule_changes (id, org_id, project_id, spec_id, criterion_id, rule_id, action, status) values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${spec.id}, ${criterion}, ${ruleId}, 'change', ${status})`
    },

    /** Lines of code that a rule rests on; `wording`: the key of the words that they were named for. */
    async evidence(p: Project, documentId: string, anchor: string, e: { path: string; from: number; to: number; state: string; wording?: string }): Promise<void> {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, wording_key, source, activated_at) values (${id}, ${A}, ${p.id}, ${documentId}, ${anchor}, 'code', ${e.wording ?? null}, 'agent', now())`
      await w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
        values (${id}, ${A}, ${p.id}, 'octo/shop', ${e.path}, ${e.from}, ${e.to}, ${'a'.repeat(40)}, 'x', 'checked', now())`
      if (e.state === 'changed') await w.t.admin`update requirement_source_code set state = 'changed', now_path = path, now_commit_sha = ${'b'.repeat(40)}, now_line_from = line_from, now_line_to = line_to, now_lines = 'y' where source_id = ${id}`
      else await w.t.admin`update requirement_source_code set state = ${e.state} where source_id = ${id}`
    },

    /** A knowledge file of the project (null: of the organisation) with one passage; `only`: the people who may open it. */
    async file(projectId: string | null, fileName: string, text: string, o: { path?: string[]; only?: Person[] } = {}): Promise<string> {
      const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: fileName, createdBy: P.owner.userId, chunks: [{ path: o.path ?? [], text }] })
      if (o.only) await readByOnly(w.t.admin, { orgId: A, projectId, fileId: id, people: o.only.map((who) => who.userId) })
      return id
    },

    /** The transcript of a meeting, as its `.vtt` file becomes text. */
    meeting: (projectId: string, fileName: string, lines: readonly SpokenLine[], contentType = 'text/vtt'): Promise<string> =>
      addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: fileName, createdBy: P.owner.userId, contentType, chunks: chunkMarkdown(transcriptMarkdown(lines)).map((c) => ({ path: c.headingPath, text: c.text })) }),

    source: async (documentId: string, anchor: string, target: Record<string, unknown>, by = P.editor): Promise<{ id: string }> => ok(by, 'POST', `/documents/${documentId}/sources`, { anchor, target }),

    item: async (p: Project, title: string, body: Record<string, unknown> = {}): Promise<Item> => {
      const item = await ok(P.editor, 'POST', `/spec-projects/${p.id}/work-items`, { title, status: 'backlog', ...body })
      return { ...item, key: `${p.key}-${item.number}` }
    },

    async pullRequest(p: Project, item: Item, number: number, more: Record<string, unknown> = {}): Promise<void> {
      const ref = { repo: 'Octo/Shop', number, title: `Accept returns #${number}`, state: 'merged', url: `https://github.com/Octo/Shop/pull/${number}`, ...more }
      await w.t.admin`insert into work_item_links (id, org_id, project_id, item_id, kind, ref, origin) values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, ${item.id}, 'pull_request', ${ref}::jsonb, 'thread')`
    },

    async test(p: Project, title: string, criteria: string[], status = 'active'): Promise<{ id: string; number: number }> {
      const { testCase } = await ok(P.editor, 'POST', `/spec-projects/${p.id}/test-cases`, { title, steps: [{ action: 'Ask for a return', expected: 'It is accepted' }], criteria })
      if (status !== 'draft') await ok(P.editor, 'PATCH', `/test-cases/${testCase.id}`, { version: testCase.version, status })
      return testCase
    },
    /** A result of the case as it is now, at `at`. */
    async result(p: Project, caseId: string, result: string, at = w.clock.now, system: string | null = null): Promise<void> {
      const run = Bun.randomUUIDv7()
      await w.t.admin`insert into test_runs (id, org_id, project_id, name, status, started_at, system) values (${run}, ${A}, ${p.id}, 'Run', 'in_progress', now(), ${system})`
      await w.t.admin`insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_preconditions, case_steps, result, finished_at)
        select ${Bun.randomUUIDv7()}, org_id, project_id, ${run}, id, number, version, title, preconditions, steps, ${result}, ${new Date(at)} from test_cases where id = ${caseId}`
    },

    async feedback(p: Project, title: string, o: { theme?: string; from?: string } = {}): Promise<string> {
      const id = Bun.randomUUIDv7()
      const submitter = { kind: 'external', name: o.from ?? 'Ann', email: `${(o.from ?? 'ann').toLowerCase()}@people.test` }
      await w.t.admin`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, status, theme_id)
        values (${id}, ${A}, ${p.id}, (select coalesce(max(number), 0) + 1 from feedback_items where org_id = ${A} and project_id = ${p.id}), ${title}, 'Please', 'web_form', ${submitter}::jsonb, 'triaged', ${o.theme ?? null})`
      return id
    },
    theme: async (p: Project, title: string): Promise<{ id: string; number: number }> => (await ok(P.editor, 'POST', `/spec-projects/${p.id}/themes`, { title })).theme,

    async flag(key: string, on: boolean): Promise<void> {
      await changeFlag(w.t.db, key, () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `LNK-1 test: ${key} ${on ? 'on' : 'off'}` })
      await w.deps.flags.refresh()
    },

    path: (p: Pick<Project, 'id'>, of: string, depth?: number, more = '') => `${org}/spec-projects/${p.id}/connections?of=${encodeURIComponent(of)}${depth === undefined ? '' : `&depth=${depth}`}${more}`,
    async connections(p: Project, of: string, depth = 1, who: Person = P.viewer, more = ''): Promise<Connections> {
      const res = await w.call(who, 'GET', x.path(p, of, depth, more))
      expect({ of, status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ of, status: 200, body: null })
      return ConnectionsSchema.parse(res.body)
    },

    async close(): Promise<void> {
      stopLinks()
      await collab.close()
      await w.close()
    },
  }
  return x
}
export type ConnectionsWorld = Awaited<ReturnType<typeof connectionsWorld>>

// ── reading an answer ───────────────────────────────────────────────────────

export const isOpen = (n: ConnectionNode): n is OpenConnectionNode => !('hidden' in n)
export const nodeOf = (a: Connections, ref: string): OpenConnectionNode => {
  const node = a.nodes.find((n) => n.ref === ref)
  if (!node || !isOpen(node)) throw new Error(`no open node ${ref}`)
  return node
}
/** The refs of the things of an answer, without the thing itself. */
export const refsOf = (a: Connections): string[] => a.nodes.filter((n) => n.ref !== a.of).map((n) => n.ref)
/** The edges as `<from> <meaning> <to>`, with the names that `names` has for refs. */
export function edgesOf(a: Connections, names: Record<string, string> = {}): string[] {
  const name = new Map(Object.entries(names).map(([k, v]) => [v, k]))
  return a.edges.map((e) => `${name.get(e.from) ?? e.from} ${e.meaning} ${name.get(e.to) ?? e.to}`).sort()
}
export const edge = (a: Connections, from: string, meaning: ConnectionMeaning, to: string) => a.edges.find((e) => e.from === from && e.meaning === meaning && e.to === to)

/** What every answer keeps to: each thing once, the thing itself first, no edge without its ends, and groups that count what is there. */
export function expectSound(a: Connections): void {
  expect(a.nodes[0]!.ref).toBe(a.of)
  const refs = a.nodes.map((n) => n.ref)
  expect(new Set(refs).size).toBe(refs.length)
  const known = new Set(refs)
  expect(a.edges.filter((e) => !known.has(e.from) || !known.has(e.to) || e.from === e.to)).toEqual([])
  const edges = a.edges.map((e) => `${e.from} ${e.meaning} ${e.to}`)
  expect(new Set(edges).size).toBe(edges.length)
  // nothing stands alone: from each thing a way leads to the one asked about
  const near = new Set([a.of])
  for (let grew = true; grew; ) {
    grew = false
    for (const e of a.edges) if (near.has(e.from) !== near.has(e.to)) (near.add(e.from), near.add(e.to), (grew = true))
  }
  expect(refs.filter((r) => !near.has(r))).toEqual([])
  for (const g of a.groups) expect(g.shown).toBeLessThanOrEqual(g.count)
}
