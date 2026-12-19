/**
 * SSK-3.2: the fixture Specs projects of `infra/dev/fixtures/specs-projects/` (its README says the layout), read into
 * memory for the skill test harness (harness.ts). Every id is derived from the fixture's folder and the item's path, so
 * a project reads the same on every machine and in every run; every new project's copies of the shipped built-in
 * skills (SSK-3's catalogue and SSK-2's writing rules) are added as its skills, as a project made today has them.
 *
 * The nightly real-model suite builds the same projects on the local stack from the same files
 * (`apps/web/e2e/specs/support/skill-projects.ts`).
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import { BUILTIN_SKILLS, type BuiltinSkill } from '@nexgile/spec-model/skills/builtin'
import { readSkillFrontMatter, skillRulesOf, type SkillCategory, type SkillRuleAction } from '@nexgile/spec-model/skills'

/** The folder of the fixture projects (by URL: the nightly suite reads them under Node too). */
export const SKILL_FIXTURES_DIR = fileURLToPath(new URL('../../../../infra/dev/fixtures/specs-projects/', import.meta.url))

/** The organisation every fixture project is in (the slug the tools name it by). */
export const FIXTURE_ORG = { id: fixtureId('org', 'acme-dev'), slug: 'acme-dev', name: 'Acme Dev' } as const

/** The person who asks, by role; the tools act with that role in the project (`docs/specs/roles.md`). */
export const FIXTURE_PERSON = { id: fixtureId('person', 'editor@acme.test'), email: 'editor@acme.test', name: 'Eddie Editor' } as const

/** The owner of the fake GitHub's repositories (`infra/dev/fake-github/fixtures.json`). */
export const FIXTURE_REPOSITORY_OWNER = 'acme-dev'

/** A document's kind (BRN-1.2: `feature` and `system_design` only for one the person created in a chat, `SkillChat.create`). */
export type FixtureDocumentKind = 'product' | 'steering' | 'requirements' | 'design' | 'tasks' | 'bugfix' | 'skill' | 'feature' | 'system_design'

export interface FixtureSpec {
  id: string
  slug: string
  title: string
  type: 'feature' | 'bugfix'
}

/** A document of the project: a product, steering or spec document, or a skill (a copy of the catalogue's). */
export interface FixtureDocument {
  id: string
  kind: FixtureDocumentKind
  /** Its first `# ` heading (a skill: its title). */
  title: string
  /** A product, steering document's or skill's name (`tech`, `plan`); null for a spec's document. */
  name: string | null
  spec: FixtureSpec | null
  markdown: string
  revision: number
  /** A skill: the catalogue source it is a copy of (`builtin/plan`, `writing-rules/design`). */
  skillSource: string | null
}

/** A skill of the project with what the chat's tools read of it. */
export interface FixtureSkill extends FixtureDocument {
  kind: 'skill'
  name: string
  description: string | null
  category: SkillCategory
  /** SSK-2.2: the kinds of writing it is tied to. */
  rules: SkillRuleAction[]
}

export interface FixtureNote {
  id: string
  /** Its name, as `search_knowledge` and the Knowledge page show it (the file's name without `.md`). */
  name: string
  markdown: string
}

/** GRN-3.1: an open comment thread on a spec's document, with its one comment (`specs/<slug>/comments.json`). */
export interface FixtureComment {
  id: string
  /** The document it is on. */
  documentId: string
  /** The passage it is on, exactly as in the document; null for a comment on the whole document. */
  quote: string | null
  author: { id: string; name: string }
  body: string
}

/** A test case of the project (TST-1), as `list_test_cases` lists it. */
export interface FixtureTestCase {
  id: string
  /** `TC-1`. */
  key: string
  title: string
  status: 'draft' | 'active' | 'deprecated'
  /** The criteria it checks, as `<spec slug>:<criterion id>`. */
  criteria: string[]
  steps: Array<{ action: string; expected: string }>
}

export interface SkillFixture {
  /** The folder's name (`brownfield-hello`). */
  folder: string
  name: string
  key: string
  description: string
  kind: 'greenfield' | 'brownfield'
  /** `<owner>/<name>` of its connected repository (a brownfield project), else null. */
  repository: string | null
  /** GRN-1.2: made with the starter set of product and steering documents (`specs.projectDocs.starterSet`). */
  starterSet: boolean
  /**
   * BRN-1.2: the files of that repository on its default branch (paths from its root, sorted), as the fake GitHub
   * serves its folder of `infra/dev/fixtures/` (a `.fixture` suffix dropped); empty without a repository.
   */
  repositoryFiles: string[]
  projectId: string
  org: typeof FIXTURE_ORG
  /** Product, steering and spec documents, then the skills, in that order. */
  documents: FixtureDocument[]
  skills: FixtureSkill[]
  knowledge: FixtureNote[]
  /** Test cases (`tests/cases.json`). */
  testCases: FixtureTestCase[]
  /** Open comment threads on the specs' documents (`specs/<slug>/comments.json`). */
  comments: FixtureComment[]
}

/** A UUID (version 7's layout) from the parts: the same parts give the same id. */
export function fixtureId(...parts: string[]): string {
  const h = createHash('sha256').update(parts.join('\u0000')).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-${(8 + (parseInt(h[16]!, 16) % 4)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

/** The fixture projects there are (their folders). */
export function skillFixtureFolders(dir: string = SKILL_FIXTURES_DIR): string[] {
  return readdirSync(dir)
    .filter((f) => existsSync(join(dir, f, 'project.json')))
    .sort()
}

const titleOf = (markdown: string, fallback: string) => /^# +(.+?)\s*$/m.exec(markdown)?.[1] ?? fallback

const markdownFiles = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md')).sort() : [])

const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n?/g, '\n')

const SPEC_DOCUMENTS: readonly ('requirements' | 'bugfix' | 'design' | 'tasks')[] = ['requirements', 'bugfix', 'design', 'tasks']

/** A project's copy of a skill of the catalogue, as a new project gets it. */
function skillCopy(folder: string, k: BuiltinSkill): FixtureSkill {
  const fm = readSkillFrontMatter(k.markdown)
  return {
    id: fixtureId(folder, 'skill', k.source),
    kind: 'skill',
    title: k.title,
    name: k.name,
    spec: null,
    markdown: k.markdown,
    revision: 1,
    skillSource: k.source,
    description: fm.description,
    category: fm.category,
    rules: skillRulesOf(fm, k.source),
  }
}

/**
 * Reads the fixture project of `folder`, with copies of `catalogue` (the shipped built-in skills by default) as its
 * skills. Throws on a fixture that does not follow the README.
 */
export function loadSkillFixture(folder: string, options: { dir?: string; catalogue?: readonly BuiltinSkill[] } = {}): SkillFixture {
  const root = join(options.dir ?? SKILL_FIXTURES_DIR, folder)
  const project = JSON.parse(read(join(root, 'project.json'))) as Record<string, unknown>
  const { name, key, description, kind } = project
  if (typeof name !== 'string' || typeof key !== 'string' || typeof description !== 'string') throw new Error(`${folder}/project.json: name, key and description are text`)
  if (kind !== 'greenfield' && kind !== 'brownfield') throw new Error(`${folder}/project.json: kind is greenfield or brownfield`)
  const repository = typeof project.repository === 'string' ? `${FIXTURE_REPOSITORY_OWNER}/${project.repository}` : null
  if ((kind === 'brownfield') !== (repository !== null)) throw new Error(`${folder}/project.json: a brownfield project names its repository, a greenfield one none`)

  const documents: FixtureDocument[] = []
  const comments: FixtureComment[] = []
  // GRN-1.2: a project made with the starter set (`starterSet`), its seven documents as they start, unless a file of the
  // fixture names one (then the file's text is the document's)
  if (project.starterSet !== undefined && project.starterSet !== true) throw new Error(`${folder}/project.json: starterSet is true or absent`)
  if (project.starterSet === true) {
    for (const d of STARTER_PROJECT_DOCS) {
      if (existsSync(join(root, d.kind, `${d.name}.md`))) continue
      documents.push({ id: fixtureId(folder, d.kind, d.name), kind: d.kind, title: d.title, name: d.name, spec: null, markdown: d.markdown, revision: 1, skillSource: null })
    }
  }
  for (const docKind of ['product', 'steering'] as const) {
    for (const file of markdownFiles(join(root, docKind))) {
      const markdown = read(join(root, docKind, file))
      const docName = file.replace(/\.md$/, '')
      documents.push({ id: fixtureId(folder, docKind, docName), kind: docKind, title: titleOf(markdown, docName), name: docName, spec: null, markdown, revision: 1, skillSource: null })
    }
  }
  const specsDir = join(root, 'specs')
  for (const slug of existsSync(specsDir) ? readdirSync(specsDir).filter((s) => statSync(join(specsDir, s)).isDirectory()).sort() : []) {
    const meta = JSON.parse(read(join(specsDir, slug, 'spec.json'))) as Record<string, unknown>
    if (typeof meta.name !== 'string' || (meta.type !== 'feature' && meta.type !== 'bugfix')) throw new Error(`${folder}/specs/${slug}/spec.json: name, and type feature or bugfix`)
    const spec: FixtureSpec = { id: fixtureId(folder, 'spec', slug), slug, title: meta.name, type: meta.type }
    for (const docKind of SPEC_DOCUMENTS) {
      const path = join(specsDir, slug, `${docKind}.md`)
      if (!existsSync(path)) continue
      const markdown = read(path)
      documents.push({ id: fixtureId(folder, 'spec', slug, docKind), kind: docKind, title: titleOf(markdown, docKind), name: null, spec, markdown, revision: 1, skillSource: null })
    }
    const commentsFile = join(specsDir, slug, 'comments.json')
    for (const [i, raw] of (existsSync(commentsFile) ? (JSON.parse(read(commentsFile)) as unknown[]) : []).entries()) {
      const c = raw as { document?: unknown; quote?: unknown; author?: unknown; body?: unknown }
      const doc = documents.find((d) => d.spec?.slug === slug && d.kind === c.document)
      const quote = typeof c.quote === 'string' ? c.quote : null
      const ok = doc !== undefined && typeof c.author === 'string' && typeof c.body === 'string' && c.body.trim() !== '' && (c.quote === undefined || (quote !== null && doc.markdown.split(quote).length === 2))
      if (!ok) throw new Error(`${folder}/specs/${slug}/comments.json: comment ${i + 1} needs document (a kind of the spec), author, body and, if quote, text found once in the document`)
      comments.push({ id: fixtureId(folder, 'comment', slug, String(i)), documentId: doc.id, quote, author: { id: fixtureId('person', String(c.author)), name: String(c.author) }, body: String(c.body) })
    }
  }
  const skills = (options.catalogue ?? BUILTIN_SKILLS).map((k) => skillCopy(folder, k))
  const knowledge = markdownFiles(join(root, 'knowledge')).map((file) => {
    const noteName = file.replace(/\.md$/, '')
    return { id: fixtureId(folder, 'knowledge', noteName), name: noteName, markdown: read(join(root, 'knowledge', file)) }
  })
  const casesFile = join(root, 'tests', 'cases.json')
  const testCases = (existsSync(casesFile) ? (JSON.parse(read(casesFile)) as unknown[]) : []).map((raw, i): FixtureTestCase => {
    const c = raw as Partial<FixtureTestCase>
    const ok =
      typeof c.key === 'string' &&
      /^TC-\d+$/.test(c.key) &&
      typeof c.title === 'string' &&
      (c.status === 'draft' || c.status === 'active' || c.status === 'deprecated') &&
      Array.isArray(c.criteria) &&
      Array.isArray(c.steps)
    if (!ok) throw new Error(`${folder}/tests/cases.json: case ${i + 1} needs key (TC-n), title, status, criteria and steps`)
    return { id: fixtureId(folder, 'test-case', c.key!), key: c.key!, title: c.title!, status: c.status!, criteria: [...c.criteria!], steps: c.steps!.map((st) => ({ action: st.action, expected: st.expected })) }
  })
  const repositoryFiles = typeof project.repository === 'string' ? filesOf(join(options.dir ?? SKILL_FIXTURES_DIR, '..', project.repository)) : []
  return { folder, name, key, description, kind, repository, repositoryFiles, starterSet: project.starterSet === true, projectId: fixtureId(folder, 'project'), org: FIXTURE_ORG, documents: [...documents, ...skills], skills, knowledge, testCases, comments }
}

/** The files under `root` as a repository holds them: paths from the root with `/`, a `.fixture` suffix dropped, sorted. */
function filesOf(root: string): string[] {
  if (!existsSync(root)) return []
  const out: string[] = []
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(join(dir, entry.name), rel)
      else out.push(rel.replace(/\.fixture$/, ''))
    }
  }
  walk(root, '')
  return out.sort()
}
