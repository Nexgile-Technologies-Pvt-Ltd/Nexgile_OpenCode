/**
 * SSK-3.2: a fixture Specs project of `infra/dev/fixtures/specs-projects/` built on the local stack, for the nightly
 * real-model run of the built-in skills (specs-skills-real.nightly.e2e.ts). It reads the fixture with the harness's own
 * loader (`apps/platform-api/test/skill-harness/fixtures.ts`), so the scripted run in `bun test` and the real one
 * start from the same project:
 *
 * - the project (its name, key and description), the person who asks added as its Editor;
 * - a brownfield project's repository: the fake GitHub App installed on the test organisation with its own copy of the
 *   fixture's repository (`hello-world`), with the fixture's `repository/` files pushed on top (SYNC-4), connected to
 *   the project;
 * - its product and steering documents (GRN-1.2: the starter set from its route, for a fixture made with it), and each
 *   spec with its documents, written with `seedDocument`;
 * - GRN-5.1: its feature documents, each moved under its parent as `features/tree.json` says (parents first);
 * - the comments on the specs' documents (GRN-3.1), each a thread the team's owner starts on its passage, with its
 *   replies and resolved when the fixture's is (KB-4), of its kind and with the reason when it is not a problem (RVW-3);
 * - its knowledge notes, waited for until they are indexed (Ready), so `search_knowledge` finds them;
 * - its test cases, with the keys the fixture gives them (`TC-1`).
 *
 * The project's built-in skills are the copies every new project gets (SSK-3.1): the fixture names none.
 */
import { loadSkillFixture, type SkillFixture } from '../../../../platform-api/test/skill-harness/fixtures.ts'
import type { FakeGithubHelpers } from '../../support/fixtures.ts'
import { literal, systemSql } from './chat-turns.ts'
import { seedDocument } from './spec-editor.ts'
import type { SpecsRole } from '@nexgile/platform-client'
import { plainRuleText } from '@nexgile/spec-model/feature-rules'
import type { SkillRunThread } from '@nexgile/spec-model/skills/rubric-checks'
import { addProjectMember, clientOf, createProject, createSpec, expect, type SpecsTeam } from './specs-fixtures.ts'

export interface BuiltSkillProject {
  fixture: SkillFixture
  projectId: string
  key: string
  /** `<owner>/<name>` of the connected copy of the fixture's repository (a brownfield project). */
  repository: string | null
  /** The stack's id of each fixture document (by the fixture's id), and of each note (by name). */
  documentIds: Record<string, string>
  noteIds: Record<string, string>
  /** The project's skills by name (the built-in copies). */
  skills: Record<string, { id: string; source: string | null }>
  /** SYNC-4: the threads made from the fixture's comments, with the stack's ids (a run's `threads`). */
  threads: SkillRunThread[]
}

/**
 * Builds the fixture `folder` in the team's organisation, with `editor` (a member of the team) as an Editor of the
 * project, or with `role` (GRN-5.1: an Admin, who may delete a feature).
 */
export async function buildSkillProject(team: SpecsTeam, folder: string, options: { editor: string; fakeGithub: FakeGithubHelpers; role?: SpecsRole }): Promise<BuiltSkillProject> {
  const fixture = loadSkillFixture(folder)
  const client = clientOf(team)
  let repository: { id: string; fullName: string } | null = null
  if (fixture.repository) {
    const name = fixture.repository.split('/')[1]!
    const installed = await options.fakeGithub.installApp(team.org, { repositories: [name] })
    repository = installed.repositories.find((r) => r.fullName.endsWith(`/${name}`)) ?? null
    expect(repository, `the fake GitHub installed ${name}`).not.toBeNull()
    // SYNC-4: the fixture's own files (`repository/`) on top, in one commit, before the project's workspace clones it
    if (Object.keys(fixture.repositoryOverlay).length > 0) await options.fakeGithub.pushCommit(repository!.fullName, fixture.repositoryOverlay, 'The fixture project\'s files')
  }
  const project = await createProject(team, { name: fixture.name, key: fixture.key, description: fixture.description, visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  await addProjectMember(team, project.id, options.editor, options.role ?? 'editor')
  if (repository) await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })

  const documentIds: Record<string, string> = {}
  // GRN-1.2: a project made with the starter set gets it from the route a new project's Product page uses
  const starters = new Map<string, string>()
  if (fixture.starterSet) {
    const made = await client.call('specs.projectDocs.starterSet', { params })
    expect(made.created, 'the starter set made its seven documents').toHaveLength(7)
    for (const d of (await client.call('specs.projectDocs.list', { params, query: {} })).items) starters.set(`${d.kind}/${d.name}`, d.id)
  }
  for (const d of fixture.documents) {
    const starter = d.name ? starters.get(`${d.kind}/${d.name}`) : undefined
    if (starter) {
      await seedDocument(team, starter, d.markdown)
      documentIds[d.id] = starter
    } else if ((d.kind === 'product' || d.kind === 'steering' || d.kind === 'feature') && d.name) {
      const made = await client.call('specs.projectDocs.create', { params, body: { kind: d.kind, name: d.name, title: d.title } })
      await seedDocument(team, made.id, d.markdown)
      documentIds[d.id] = made.id
    }
  }
  // GRN-5.1: the feature tree, parents first (a feature is made last at the top, so each move puts it last under its parent)
  const placed = new Set<string>()
  const place = async (d: (typeof fixture.documents)[number]): Promise<void> => {
    if (!d.parentId || placed.has(d.id)) return
    const parent = fixture.documents.find((x) => x.id === d.parentId)!
    await place(parent)
    await client.call('specs.features.move', { params: { orgId: team.orgId, documentId: documentIds[d.id]! }, body: { parentId: documentIds[parent.id]! } })
    placed.add(d.id)
  }
  for (const d of fixture.documents.filter((x) => x.kind === 'feature')) await place(d)
  const specs = new Map(fixture.documents.filter((d) => d.spec).map((d) => [d.spec!.slug, d.spec!]))
  for (const spec of specs.values()) {
    const made = await createSpec(team, project.id, { name: spec.title, type: spec.type })
    for (const d of fixture.documents.filter((x) => x.spec?.slug === spec.slug)) {
      const stored = made.documents.find((x) => x.kind === d.kind)
      expect(stored, `the spec ${spec.title} has its ${d.kind} document`).toBeDefined()
      await seedDocument(team, stored!.id, d.markdown)
      documentIds[d.id] = stored!.id
    }
  }
  const threads: SkillRunThread[] = []
  for (const c of fixture.comments) {
    const documentId = documentIds[c.documentId]
    expect(documentId, 'the comment is on a document of the fixture').toBeTruthy()
    // the fixture names its author; on the stack the team's owner writes it, the body unchanged. Its quote is Markdown,
    // and a comment is put on the words as they are read
    const thread = await client.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: documentId! }, body: { anchor: c.quote ? { type: 'quote', quote: { exact: plainRuleText(c.quote) } } : { type: 'document' }, body: c.body, ...(c.kind ? { kind: c.kind } : {}) } })
    // KB-4: its replies, then resolved when the fixture's thread is (the dates are the stack's own)
    // RVW-3: the last reply of a finding that is not a problem is the reason
    const reason = c.notAProblem ? c.replies.at(-1)!.body : null
    for (const r of reason ? c.replies.slice(0, -1) : c.replies) await client.call('specs.comments.reply', { params: { orgId: team.orgId, threadId: thread.id }, body: { body: r.body } })
    if (c.status === 'resolved') await client.call('specs.comments.resolve', { params: { orgId: team.orgId, threadId: thread.id }, ...(reason ? { body: { notAProblem: reason } } : {}) })
    threads.push({ id: thread.id, documentId: documentId!, quote: c.quote, body: c.body, status: c.status })
  }
  const noteIds: Record<string, string> = {}
  // BRN-7: a note in a folder (`knowledge/<folder>/`) goes in that folder of the project's knowledge, made once
  const folderIds: Record<string, string> = {}
  for (const note of fixture.knowledge) {
    if (note.folder && !folderIds[note.folder]) folderIds[note.folder] = (await client.call('specs.knowledge.project.folders.create', { params, body: { name: note.folder } })).folder.id
    const made = await client.call('specs.knowledge.project.createNote', { params, body: { name: note.name, markdown: note.markdown, ...(note.folder ? { folderId: folderIds[note.folder] } : {}) } })
    noteIds[note.name] = made.file.id
  }
  for (const [name, id] of Object.entries(noteIds)) {
    await expect
      .poll(async () => (await client.call('specs.knowledge.get', { params: { orgId: team.orgId, fileId: id } })).file.status, { message: `the note ${name} is indexed`, timeout: 120_000, intervals: [1_000] })
      .toBe('ready')
  }
  for (const c of fixture.testCases) {
    const { testCase } = await client.call('specs.testCases.create', { params, body: { title: c.title, status: c.status, steps: c.steps, criteria: c.criteria } })
    expect(testCase.key, `the test case ${c.title} is ${c.key}`).toBe(c.key)
  }
  const listed = (await client.call('specs.skills.list', { params })).items
  const skills = Object.fromEntries(listed.map((s) => [s.name, { id: s.id, source: s.source }]))
  return { fixture, projectId: project.id, key: project.key, repository: repository?.fullName ?? null, documentIds, noteIds, skills, threads }
}

/**
 * BRN-1.3: waits until the project's agent workspace (made by the project's first question to the agent) has indexed
 * every connected repository. The workspace is read with the stack's own login (the API does not name a project's).
 */
export async function untilIndexed(team: SpecsTeam, projectId: string, timeout = 300_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const out = JSON.parse((await systemSql([`select agent_workspace_id as id from spec_projects where id = ${literal(projectId)}`])).trim().split('\n').at(-1)!) as Array<Array<{ id: string | null }>>
        const workspaceId = out[0]?.[0]?.id
        if (!workspaceId) return 'no agent workspace yet'
        const index = await clientOf(team).call('workspaces.codeIndex.get', { params: { orgId: team.orgId, workspaceId } })
        return index.repositories.length > 0 && index.repositories.every((r) => r.state === 'ready') ? 'ready' : index.repositories.map((r) => `${r.fullName}: ${r.state}`).join(', ') || 'no repository'
      },
      { message: "the project's agent workspace indexed its repositories", timeout, intervals: [3_000] },
    )
    .toBe('ready')
}
