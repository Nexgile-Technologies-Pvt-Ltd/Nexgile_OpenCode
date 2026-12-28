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
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { KnowledgeReadingNote, KnowledgeTrustLevel } from '@nexgile/platform-client'
import { specLanguageOf, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import { BUILTIN_SKILLS, type BuiltinSkill } from '@nexgile/spec-model/skills/builtin'
import { FINDING_KINDS, type FindingKind } from '@nexgile/spec-model/skills/review'
import { readSkillFrontMatter, skillRulesOf, type SkillCategory, type SkillRuleAction } from '@nexgile/spec-model/skills'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { imageInfo } from '../../src/knowledge/image-info.ts'
import { codeFileText } from '../../src/specs/rule-evidence/file-text.ts'
import { copiedProjectOf, type FixtureTracker } from './fixture-tracker.ts'
import type { FixtureRelease } from './releases.ts'

/** The folder of the fixture projects (by URL: the nightly suite reads them under Node too). */
export const SKILL_FIXTURES_DIR = fileURLToPath(new URL('../../../../infra/dev/fixtures/specs-projects/', import.meta.url))

/** The organisation every fixture project is in (the slug the tools name it by). */
export const FIXTURE_ORG = { id: fixtureId('org', 'acme-dev'), slug: 'acme-dev', name: 'Acme Dev' } as const

/** The person who asks, by role; the tools act with that role in the project (`docs/specs/roles.md`). */
export const FIXTURE_PERSON = { id: fixtureId('person', 'editor@acme.test'), email: 'editor@acme.test', name: 'Eddie Editor' } as const

/** The owner of the fake GitHub's repositories (`infra/dev/fake-github/fixtures.json`). */
export const FIXTURE_REPOSITORY_OWNER = 'acme-dev'

/**
 * A document's kind (BRN-1.2: `feature` and `system_design` only for one the person created in a chat, `SkillChat.create`;
 * KB-4: `knowledge` is a knowledge note's document, `FixtureNote.documentId`, which the tools read and suggest on;
 * SYNC-1.2: `feature` also from the fixture's `features/`; BRN-3.3: `system_design` also from its `system-design/`).
 */
export type FixtureDocumentKind = 'product' | 'steering' | 'feature' | 'requirements' | 'design' | 'tasks' | 'bugfix' | 'skill' | 'system_design' | 'knowledge'

export interface FixtureSpec {
  id: string
  slug: string
  title: string
  type: 'feature' | 'bugfix'
}

/** A document of the project: a product, steering, feature or spec document, or a skill (a copy of the catalogue's). */
export interface FixtureDocument {
  id: string
  kind: FixtureDocumentKind
  /** Its first `# ` heading (a skill: its title). */
  title: string
  /** A product, steering or feature document's or skill's name (`tech`, `plan`); null for a spec's document. */
  name: string | null
  spec: FixtureSpec | null
  markdown: string
  revision: number
  /** A skill: the catalogue source it is a copy of (`builtin/plan`, `writing-rules/design`). */
  skillSource: string | null
  /** GRN-5.1: a feature document's parent feature in the feature tree (its id; `features/tree.json`); absent or null: the top. */
  parentId?: string | null
  /** IMP-11: a feature document: the day it was retired; absent while the product has it. */
  retired?: string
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
  /** KB-3: the document that holds its text (`read_knowledge_file`'s `documentId`). */
  documentId: string
  /** BRN-7: the knowledge folder it is in (`knowledge/<folder>/<name>.md`, one level), or null at the top (KB-2). */
  folder?: string | null
  /** TRC-4: from which and until which day it holds, as a person said (a test sets it). */
  validity?: { from: string | null; to: string | null }
  /** SRC-16: how much it counts (a test sets it). */
  trust?: KnowledgeTrustLevel
  /** DRD-1: what its reading left out or is not sure of (a test sets it). */
  reading?: KnowledgeReadingNote[]
}

/**
 * GRN-3.1: a comment thread on a spec's document (`specs/<slug>/comments.json`): open with its one comment, or (KB-4)
 * resolved, with the replies that settled it.
 */
export interface FixtureComment {
  id: string
  /** The document it is on. */
  documentId: string
  /** The passage it is on, exactly as in the document; null for a comment on the whole document. */
  quote: string | null
  author: { id: string; name: string }
  body: string
  /** KB-4: `open` (the default) or `resolved`. */
  status: 'open' | 'resolved'
  /** When its first comment was written (default 2026-12-01T00:00:00.000Z). */
  at: string
  /** KB-4: the comments after the first, in order. */
  replies: Array<{ author: { id: string; name: string }; body: string; at: string }>
  /** SYNC-4: who wrote the first comment: `person` (the default), or `automation` (a drift comment of Detect code drift). */
  source: 'person' | 'automation'
  /** RVW-3: the kind of a finding, and whether it was resolved as not a problem: its last reply says why. */
  kind: FindingKind | null
  notAProblem: boolean
}

/**
 * KB-4: a file the person attaches to a question (`attachments/<name>`), read with `read_chat_attachment`: a text file
 * (`.md`; BRN-6 adds CSV and JSON files, a Jira export, with their own content types), or (UX-2) a screen, a PNG,
 * JPEG, GIF or WebP image the agent looks at.
 */
export interface FixtureAttachment {
  id: string
  /** The file's name, as the chat shows it (`Planning meeting 2026-12-15.md`, `Profile screen.png`). */
  name: string
  contentType: (typeof ATTACHMENT_TYPES)[keyof typeof ATTACHMENT_TYPES] | 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
  sizeBytes: number
  /** A text file's text; null for an image. */
  text: string | null
  /** An image's size in pixels, as its header says (null for a text file). */
  width: number | null
  height: number | null
}

/** UX-2: the image files `attachments/` may hold, by extension. */
const IMAGE_TYPES: Record<string, 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }

/** KB-4: a work item of the project with the pull requests linked to it (`work-items/items.json`), for `list_done_work_items`. */
export interface FixtureWorkItem {
  id: string
  key: string
  title: string
  type: 'feature' | 'bug' | 'chore' | 'test' | 'docs'
  /** `done`, `in_progress`, `todo` (Ready) or `backlog` (WI-2). */
  status: 'done' | 'in_progress' | 'todo' | 'backlog'
  /** The moment its status last became Done (null for an item not done). */
  doneAt: string | null
  assignee: string | null
  /** Its spec's slug, or null for the backlog. */
  spec: string | null
  pullRequests: Array<{ number: number; title: string; state: 'open' | 'draft' | 'merged' | 'closed'; mergedAt: string | null }>
  /** WI-2: its phase (a name of `work-items/phases.json`), or null. */
  phase: string | null
  /** WI-2: the keys of the items it waits for (items of the same file). */
  waitsFor: string[]
  /** WI-2: the three parts of its description (null and empty when the file gives none). */
  purpose: string | null
  acceptance: string[]
  outOfScope: string | null
}

/** WI-2: a phase of the project (`work-items/phases.json`, in the project's order), with its dates (`YYYY-MM-DD` or null). */
export interface FixturePhase {
  id: string
  name: string
  position: number
  startDate: string | null
  targetDate: string | null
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

/** SYNC-1.2: a file a push changed, as `get_push_changes` lists it. */
export interface FixturePushFile {
  path: string
  previousPath: string | null
  status: 'added' | 'removed' | 'modified' | 'renamed'
  additions: number
  deletions: number
  patch: string
}

/** SYNC-1.2: a push to the project's repository (`pushes.json`), which `get_push_changes` answers for its two commits. */
export interface FixturePush {
  /** What the rubric calls it (`raise-rate-limit`). */
  name: string
  branch: string
  before: string
  after: string
  files: FixturePushFile[]
}

/**
 * SYNC-3: a version of a system design document in its history, as `get_document_changes` compares with it: the text
 * before its latest edits (`versions/<name>.md`, revision 1), and the text now (the document's own, revision 2).
 */
export interface FixtureVersion {
  id: string
  documentId: string
  kind: 'auto'
  name: null
  revision: number
  createdAt: string
  markdown: string
}

/** FB-3: a feedback theme of the project (`feedback/feedback.json`), with SAG-05's and FB-2's fields. */
export interface FixtureTheme {
  id: string
  /** `THM-1`. */
  key: string
  number: number
  title: string
  description: string | null
  status: 'open' | 'planned' | 'shipped' | 'archived'
  type: 'bug' | 'feature_request' | 'enhancement' | 'other' | null
  priority: 'urgent' | 'high' | 'medium' | 'low' | 'none'
  /** Its feature document's name (`features/<name>.md`), or null. */
  feature: string | null
  brief: string | null
}

/** FB-3: a feedback item of the project, in a theme (with the words of it quoted there) or New. */
export interface FixtureFeedbackItem {
  id: string
  /** `FB-1`. */
  key: string
  number: number
  title: string
  body: string
  /** `new` without a theme, `triaged` in one. */
  status: 'new' | 'triaged'
  createdAt: string
  /** Its theme's key, or null. */
  theme: string | null
  /** The words of it quoted in its theme (found once in its body), or null. */
  quote: string | null
}

/** RPO-1: another repository connected to a project: its files as the fake GitHub serves its folder. */
export interface FixtureRepository {
  id: string
  fullName: string
  files: string[]
  /** RPO-5.2: the text of its files, for a repository that a test makes and no folder holds. */
  texts?: Readonly<Record<string, string>>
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
  /** LNG-3: the language of its documents (the project's writing standard; `language` of project.json, absent: English). */
  language: SpecLanguage
  /** GRN-1.2: made with the starter set of product and steering documents (`specs.projectDocs.starterSet`). */
  starterSet: boolean
  /**
   * BRN-1.2: the files of that repository on its default branch (paths from its root, sorted), as the fake GitHub
   * serves its folder of `infra/dev/fixtures/` (a `.fixture` suffix dropped); empty without a repository.
   */
  repositoryFiles: string[]
  /** RUL-8: where the code that says each rule of a feature stands, by the rule's id; none in a fixture as loaded. */
  ruleCode?: Record<string, Array<{ repository: string; path: string; from: number; to: number }>>
  /** The repository's id (`repositories.id`, as a push's run names it), else null. */
  repositoryId: string | null
  projectId: string
  org: typeof FIXTURE_ORG
  /** Product, steering and spec documents, then the skills, in that order. */
  documents: FixtureDocument[]
  skills: FixtureSkill[]
  knowledge: FixtureNote[]
  /** Test cases (`tests/cases.json`). */
  testCases: FixtureTestCase[]
  /** Comment threads on the specs' documents (`specs/<slug>/comments.json`). */
  comments: FixtureComment[]
  /** KB-4: files a question may attach (`attachments/`). */
  attachments: FixtureAttachment[]
  /** KB-4: work items with their pull requests (`work-items/items.json`). */
  workItems: FixtureWorkItem[]
  /** WI-2: the project's phases (`work-items/phases.json`). */
  phases: FixturePhase[]
  /** SYNC-1.2: pushes to the repository (`pushes.json`). */
  pushes: FixturePush[]
  /** SYNC-3: the versions of the system design documents that have an earlier text (`versions/`), oldest first. */
  versions: FixtureVersion[]
  /** RPO-1: the repositories connected after `repository`; none in a fixture as loaded (`withRepositories`). */
  otherRepositories?: FixtureRepository[]
  /** RPO-10: the project's releases whose code can be read, the newest first; none in a fixture as loaded (releases.ts). */
  releases?: FixtureRelease[]
  /** SYNC-1.2: files the repository holds for the project beyond the fake GitHub's copy (`repository/`), by path. */
  repositoryOverlay: Record<string, string>
  /** FB-3: the feedback themes and items (`feedback/feedback.json`). */
  themes: FixtureTheme[]
  feedback: FixtureFeedbackItem[]
  /** JSY-1.2: the Jira project copied into it (`jira/<key>.json`), or null. */
  tracker: FixtureTracker | null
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

/** The files a fixture's `attachments/` may hold, by extension, with the content type the chat stores them with. */
const ATTACHMENT_TYPES = { '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json' } as const
const attachmentType = (file: string) => Object.entries(ATTACHMENT_TYPES).find(([ext]) => file.endsWith(ext))?.[1]

const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n?/g, '\n')

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/
const isIso = (v: unknown): v is string => typeof v === 'string' && ISO.test(v)
const COMMENT_STAMP = '2026-12-01T00:00:00.000Z'
/** SYNC-3: when a document's earlier version (`versions/`) and the version of its text now were written. */
export const FIXTURE_VERSION_STAMPS = { before: '2026-12-18T09:00:00.000Z', now: '2026-12-19T11:50:00.000Z' } as const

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

  const language = project.language === undefined ? 'en' : typeof project.language === 'string' ? specLanguageOf(project.language) : null
  if (language === null) throw new Error(`${folder}/project.json: language is a language of the documents, such as de, or absent`)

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
  // SYNC-1.2: feature documents (`features/<name>.md`) are project documents too
  for (const [docKind, dir] of [['product', 'product'], ['steering', 'steering'], ['feature', 'features']] as const) {
    for (const file of markdownFiles(join(root, dir))) {
      const markdown = read(join(root, dir, file))
      const docName = file.replace(/\.md$/, '')
      documents.push({ id: fixtureId(folder, docKind, docName), kind: docKind, title: titleOf(markdown, docName), name: docName, spec: null, markdown, revision: 1, skillSource: null })
    }
  }
  // GRN-5.1: the feature tree (`features/tree.json`: each feature that sits under another, by name, with its parent's name)
  const treeFile = join(root, 'features', 'tree.json')
  if (existsSync(treeFile)) {
    const tree = JSON.parse(read(treeFile)) as unknown
    if (!tree || typeof tree !== 'object' || Array.isArray(tree)) throw new Error(`${folder}/features/tree.json: an object of feature names, each with its parent's name`)
    const featureNamed = (n: unknown) => documents.find((d) => d.kind === 'feature' && d.name === n)
    for (const [child, parent] of Object.entries(tree)) {
      const doc = featureNamed(child)
      const under = featureNamed(parent)
      if (!doc || !under) throw new Error(`${folder}/features/tree.json: ${child} and ${String(parent)} are features of features/`)
      doc.parentId = under.id
    }
    const parentOf = new Map(documents.filter((d) => d.parentId).map((d) => [d.id, d.parentId!]))
    for (const start of parentOf.keys()) {
      const seen = new Set<string>()
      for (let at: string | undefined = start; at !== undefined; at = parentOf.get(at)) {
        if (seen.has(at)) throw new Error(`${folder}/features/tree.json: a feature is under itself`)
        seen.add(at)
      }
    }
  }
  // BRN-3.3: the project's system design documents (`system-design/<name>.md`, with their front matter)
  for (const file of markdownFiles(join(root, 'system-design'))) {
    const markdown = read(join(root, 'system-design', file))
    const docName = file.replace(/\.md$/, '')
    documents.push({ id: fixtureId(folder, 'system_design', docName), kind: 'system_design', title: titleOf(markdown, docName), name: docName, spec: null, markdown, revision: 1, skillSource: null })
  }
  // SYNC-3: a system design document's text before its latest edits (`versions/<name>.md`): its history holds that
  // version (revision 1) and one of its text now (revision 2, the document's revision)
  const versions: FixtureVersion[] = []
  for (const file of markdownFiles(join(root, 'versions'))) {
    const docName = file.replace(/\.md$/, '')
    const doc = documents.find((d) => d.kind === 'system_design' && d.name === docName)
    if (!doc) throw new Error(`${folder}/versions/${file}: names no system design document of system-design/`)
    const markdown = read(join(root, 'versions', file))
    if (markdown === doc.markdown) throw new Error(`${folder}/versions/${file}: the same text as system-design/${file}`)
    doc.revision = 2
    versions.push(
      { id: fixtureId(folder, 'version', docName, '1'), documentId: doc.id, kind: 'auto', name: null, revision: 1, createdAt: FIXTURE_VERSION_STAMPS.before, markdown },
      { id: fixtureId(folder, 'version', docName, '2'), documentId: doc.id, kind: 'auto', name: null, revision: 2, createdAt: FIXTURE_VERSION_STAMPS.now, markdown: doc.markdown },
    )
  }
  const specsDir = join(root, 'specs')
  for (const slug of existsSync(specsDir) ? readdirSync(specsDir).filter((s) => statSync(join(specsDir, s)).isDirectory()).sort() : []) {
    const meta = JSON.parse(read(join(specsDir, slug, 'spec.json'))) as Record<string, unknown>
    if (typeof meta.name !== 'string' || (meta.type !== 'feature' && meta.type !== 'bugfix')) throw new Error(`${folder}/specs/${slug}/spec.json: name, and type feature or bugfix`)
    // the stack names a spec by the slug of its name (skill-projects.ts creates it by name), so a link to it is the same here
    if (slugifySpecName(meta.name) !== slug) throw new Error(`${folder}/specs/${slug}/spec.json: the name ${JSON.stringify(meta.name)} makes the slug ${slugifySpecName(meta.name) || '(none)'} on the stack, not ${slug}`)
    const spec: FixtureSpec = { id: fixtureId(folder, 'spec', slug), slug, title: meta.name, type: meta.type }
    for (const docKind of SPEC_DOCUMENTS) {
      const path = join(specsDir, slug, `${docKind}.md`)
      if (!existsSync(path)) continue
      const markdown = read(path)
      documents.push({ id: fixtureId(folder, 'spec', slug, docKind), kind: docKind, title: titleOf(markdown, docKind), name: null, spec, markdown, revision: 1, skillSource: null })
    }
    const commentsFile = join(specsDir, slug, 'comments.json')
    for (const [i, raw] of (existsSync(commentsFile) ? (JSON.parse(read(commentsFile)) as unknown[]) : []).entries()) {
      const c = raw as { document?: unknown; quote?: unknown; author?: unknown; body?: unknown; status?: unknown; at?: unknown; replies?: unknown; source?: unknown; kind?: unknown; notAProblem?: unknown }
      const doc = documents.find((d) => d.spec?.slug === slug && d.kind === c.document)
      const quote = typeof c.quote === 'string' ? c.quote : null
      const replies = c.replies === undefined ? [] : Array.isArray(c.replies) ? (c.replies as Array<{ author?: unknown; body?: unknown; at?: unknown }>) : null
      const ok =
        doc !== undefined &&
        typeof c.author === 'string' &&
        typeof c.body === 'string' &&
        c.body.trim() !== '' &&
        (c.quote === undefined || (quote !== null && doc.markdown.split(quote).length === 2)) &&
        (c.status === undefined || c.status === 'open' || c.status === 'resolved') &&
        (c.at === undefined || isIso(c.at)) &&
        (c.source === undefined || c.source === 'person' || c.source === 'automation') &&
        replies !== null &&
        (c.kind === undefined || FINDING_KINDS.some((k) => k === c.kind)) &&
        (c.notAProblem === undefined || (c.notAProblem === true && c.status === 'resolved' && replies.length > 0)) &&
        replies.every((r) => typeof r.author === 'string' && typeof r.body === 'string' && r.body.trim() !== '' && (r.at === undefined || isIso(r.at)))
      if (!ok) throw new Error(`${folder}/specs/${slug}/comments.json: comment ${i + 1} needs document (a kind of the spec), author, body and, if quote, text found once in the document; status open or resolved, at, replies (author, body, at) source (person or automation), kind and notAProblem (resolved, its last reply the reason) as the README says`)
      const person = (name: string) => ({ id: fixtureId('person', name), name })
      comments.push({
        id: fixtureId(folder, 'comment', slug, String(i)),
        documentId: doc.id,
        quote,
        author: person(String(c.author)),
        body: String(c.body),
        status: c.status === 'resolved' ? 'resolved' : 'open',
        at: typeof c.at === 'string' ? c.at : COMMENT_STAMP,
        replies: replies.map((r) => ({ author: person(String(r.author)), body: String(r.body), at: typeof r.at === 'string' ? r.at : COMMENT_STAMP })),
        source: c.source === 'automation' ? 'automation' : 'person',
        kind: FINDING_KINDS.find((k) => k === c.kind) ?? null,
        notAProblem: c.notAProblem === true,
      })
    }
  }
  const skills = (options.catalogue ?? BUILTIN_SKILLS).map((k) => skillCopy(folder, k))
  const knowledgeDir = join(root, 'knowledge')
  const noteOf = (dir: string, file: string, inFolder: string | null): FixtureNote => {
    const noteName = file.replace(/\.md$/, '')
    return { id: fixtureId(folder, 'knowledge', noteName), name: noteName, markdown: read(join(dir, file)), documentId: fixtureId(folder, 'knowledge-document', noteName), folder: inFolder }
  }
  // BRN-7: a note in a folder of the project's knowledge is in `knowledge/<folder>/` (one level)
  const noteFolders = existsSync(knowledgeDir) ? readdirSync(knowledgeDir).filter((f) => statSync(join(knowledgeDir, f)).isDirectory()).sort() : []
  const knowledge = [...markdownFiles(knowledgeDir).map((file) => noteOf(knowledgeDir, file, null)), ...noteFolders.flatMap((f) => markdownFiles(join(knowledgeDir, f)).map((file) => noteOf(join(knowledgeDir, f), file, f)))]
  const names = knowledge.map((n) => n.name)
  if (new Set(names).size !== names.length) throw new Error(`${folder}/knowledge: a note's name is used twice`)
  const attachmentsDir = join(root, 'attachments')
  const attachmentFiles = existsSync(attachmentsDir) ? readdirSync(attachmentsDir).filter((f) => attachmentType(f) !== undefined || extname(f).toLowerCase() in IMAGE_TYPES).sort() : []
  const attachments = attachmentFiles.map((file): FixtureAttachment => {
    const type = IMAGE_TYPES[extname(file).toLowerCase()]
    if (type) {
      const bytes = readFileSync(join(attachmentsDir, file))
      const info = imageInfo(bytes)
      if (!info || info.contentType !== type) throw new Error(`${folder}/attachments/${file}: not a ${type} image`)
      return { id: fixtureId(folder, 'attachment', file), name: file, contentType: type, sizeBytes: bytes.byteLength, text: null, width: info.width, height: info.height }
    }
    const text = read(join(attachmentsDir, file))
    return { id: fixtureId(folder, 'attachment', file), name: file, contentType: attachmentType(file)!, sizeBytes: Buffer.byteLength(text, 'utf8'), text, width: null, height: null }
  })
  const phasesFile = join(root, 'work-items', 'phases.json')
  const day = (v: unknown) => v === null || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
  const phases = (existsSync(phasesFile) ? (JSON.parse(read(phasesFile)) as unknown[]) : []).map((raw, i): FixturePhase => {
    const p = raw as Partial<FixturePhase>
    if (typeof p.name !== 'string' || !day(p.startDate) || !day(p.targetDate)) throw new Error(`${folder}/work-items/phases.json: phase ${i + 1} needs name, startDate and targetDate (YYYY-MM-DD or null)`)
    return { id: fixtureId(folder, 'phase', p.name), name: p.name, position: i, startDate: p.startDate ?? null, targetDate: p.targetDate ?? null }
  })
  const itemsFile = join(root, 'work-items', 'items.json')
  const rawItems = existsSync(itemsFile) ? (JSON.parse(read(itemsFile)) as unknown[]) : []
  const itemKeys = new Set(rawItems.map((raw) => (raw as { key?: unknown }).key))
  const workItems = rawItems.map((raw, i): FixtureWorkItem => {
    const w = raw as Partial<FixtureWorkItem>
    const prs = Array.isArray(w.pullRequests) ? w.pullRequests : null
    const ok =
      typeof w.key === 'string' &&
      w.key.startsWith(`${key}-`) &&
      typeof w.title === 'string' &&
      ['feature', 'bug', 'chore', 'test', 'docs'].includes(String(w.type)) &&
      ['done', 'in_progress', 'todo', 'backlog'].includes(String(w.status)) &&
      (w.status === 'done' ? isIso(w.doneAt) : w.doneAt === null) &&
      (w.assignee === null || typeof w.assignee === 'string') &&
      (w.spec === null || typeof w.spec === 'string') &&
      prs !== null &&
      prs.every((p) => Number.isInteger(p.number) && typeof p.title === 'string' && ['open', 'draft', 'merged', 'closed'].includes(p.state) && (p.state === 'merged' ? isIso(p.mergedAt) : p.mergedAt === null))
    if (!ok || !repository && prs!.length > 0) throw new Error(`${folder}/work-items/items.json: item ${i + 1} needs key (${key}-n), title, type, status, doneAt (a time when done, else null), assignee, spec and pullRequests (number, title, state, mergedAt), and pull requests only in a project with a repository`)
    // WI-2: a phase of phases.json, items of this file it waits for, and the description's three parts (all optional)
    const planned =
      (w.phase === undefined || w.phase === null || phases.some((p) => p.name === w.phase)) &&
      (w.waitsFor === undefined || (Array.isArray(w.waitsFor) && w.waitsFor.every((k) => itemKeys.has(k) && k !== w.key))) &&
      (w.purpose === undefined || w.purpose === null || typeof w.purpose === 'string') &&
      (w.acceptance === undefined || (Array.isArray(w.acceptance) && w.acceptance.every((a) => typeof a === 'string'))) &&
      (w.outOfScope === undefined || w.outOfScope === null || typeof w.outOfScope === 'string')
    if (!planned) throw new Error(`${folder}/work-items/items.json: item ${i + 1}: phase must be a phase of phases.json, waitsFor keys of other items of the file, purpose and outOfScope text, acceptance a list of lines`)
    return {
      id: fixtureId(folder, 'work-item', w.key!),
      key: w.key!,
      title: w.title!,
      type: w.type!,
      status: w.status!,
      doneAt: w.doneAt ?? null,
      assignee: w.assignee ?? null,
      spec: w.spec ?? null,
      pullRequests: prs!.map((p) => ({ ...p })),
      phase: w.phase ?? null,
      waitsFor: [...(w.waitsFor ?? [])],
      purpose: w.purpose ?? null,
      acceptance: [...(w.acceptance ?? [])],
      outOfScope: w.outOfScope ?? null,
    }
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
  const pushesFile = join(root, 'pushes.json')
  const pushes = (existsSync(pushesFile) ? (JSON.parse(read(pushesFile)) as unknown[]) : []).map((raw, i): FixturePush => {
    const p = raw as Partial<FixturePush>
    const sha = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v)
    const ok =
      repository !== null &&
      typeof p.name === 'string' &&
      typeof p.branch === 'string' &&
      sha(p.before) &&
      sha(p.after) &&
      Array.isArray(p.files) &&
      p.files.every((f) => typeof f.path === 'string' && typeof f.patch === 'string' && ['added', 'removed', 'modified', 'renamed'].includes(f.status) && Number.isInteger(f.additions) && Number.isInteger(f.deletions))
    if (!ok) throw new Error(`${folder}/pushes.json: push ${i + 1} needs a project with a repository (project.json), a name, branch, before and after (40 hexadecimal characters) and files (path, status, additions, deletions, patch)`)
    return { name: p.name!, branch: p.branch!, before: p.before!, after: p.after!, files: p.files!.map((f) => ({ ...f, previousPath: f.previousPath ?? null })) }
  })
  // FB-3: the feedback inbox: themes `THM-1`… and items `FB-1`… in order, each item's quote found once in its body
  const feedbackFile = join(root, 'feedback', 'feedback.json')
  const inbox = existsSync(feedbackFile) ? (JSON.parse(read(feedbackFile)) as { themes?: unknown[]; items?: unknown[] }) : { themes: [], items: [] }
  const themes = (inbox.themes ?? []).map((raw, i): FixtureTheme => {
    const t = raw as Partial<FixtureTheme>
    const ok =
      t.key === `THM-${i + 1}` &&
      typeof t.title === 'string' &&
      (t.description === null || typeof t.description === 'string') &&
      ['open', 'planned', 'shipped', 'archived'].includes(String(t.status)) &&
      (t.type === null || ['bug', 'feature_request', 'enhancement', 'other'].includes(String(t.type))) &&
      ['urgent', 'high', 'medium', 'low', 'none'].includes(String(t.priority)) &&
      (t.feature === null || documents.some((d) => d.kind === 'feature' && d.name === t.feature)) &&
      (t.brief === null || typeof t.brief === 'string')
    if (!ok) throw new Error(`${folder}/feedback/feedback.json: theme ${i + 1} needs key THM-${i + 1}, title, description, status, type, priority, feature (a feature of features/, or null) and brief`)
    return { id: fixtureId(folder, 'theme', t.key!), key: t.key!, number: i + 1, title: t.title!, description: t.description ?? null, status: t.status!, type: t.type ?? null, priority: t.priority!, feature: t.feature ?? null, brief: t.brief ?? null }
  })
  const feedback = (inbox.items ?? []).map((raw, i): FixtureFeedbackItem => {
    const f = raw as Partial<FixtureFeedbackItem>
    const ok =
      f.key === `FB-${i + 1}` &&
      typeof f.title === 'string' &&
      typeof f.body === 'string' &&
      isIso(f.createdAt) &&
      (f.theme === null || themes.some((t) => t.key === f.theme)) &&
      (f.quote === null || (f.theme !== null && typeof f.quote === 'string' && f.body.split(f.quote).length === 2))
    if (!ok) throw new Error(`${folder}/feedback/feedback.json: item ${i + 1} needs key FB-${i + 1}, title, body, createdAt, theme (a theme's key, or null) and quote (found once in the body, only in a theme, or null)`)
    return { id: fixtureId(folder, 'feedback', f.key!), key: f.key!, number: i + 1, title: f.title!, body: f.body!, status: f.theme ? 'triaged' : 'new', createdAt: f.createdAt!, theme: f.theme ?? null, quote: f.quote ?? null }
  })
  const copied = copiedProjectOf(folder, join(root, 'jira'))
  const repositoryOverlay: Record<string, string> = {}
  const walk = (dir: string, prefix: string) => {
    for (const entry of existsSync(dir) ? readdirSync(dir).sort() : []) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path, `${prefix}${entry}/`)
      else repositoryOverlay[`${prefix}${entry}`] = read(path)
    }
  }
  walk(join(root, 'repository'), '')
  if (repository === null && Object.keys(repositoryOverlay).length > 0) throw new Error(`${folder}/repository: only a brownfield project has repository files`)
  return {
    folder,
    name,
    key,
    description,
    kind,
    repository,
    language,
    starterSet: project.starterSet === true,
    repositoryId: repository ? fixtureId(folder, 'repository') : null,
    projectId: fixtureId(folder, 'project'),
    org: FIXTURE_ORG,
    documents: [...documents, ...skills],
    skills,
    knowledge,
    testCases,
    comments,
    attachments,
    workItems,
    phases,
    pushes,
    versions,
    repositoryFiles,
    repositoryOverlay,
    themes,
    feedback,
    tracker: copied && { id: fixtureId(folder, 'tracker', copied.key), ...copied },
  }
}

/** RPO-1: `fixture` with more repositories connected after its own, each a folder of `infra/dev/fixtures/`. */
export function withRepositories(fixture: SkillFixture, folders: readonly string[]): SkillFixture {
  const others = folders.map((f) => ({ id: fixtureId(fixture.folder, 'repository', f), fullName: `${FIXTURE_REPOSITORY_OWNER}/${f}`, files: filesOf(join(SKILL_FIXTURES_DIR, '..', f)) }))
  const empty = others.find((r) => r.files.length === 0)
  if (empty) throw new Error(`${empty.fullName}: no such fixture repository`)
  return { ...fixture, otherRepositories: [...(fixture.otherRepositories ?? []), ...others] }
}

/** RUL-1.3: the text of a file of one of the fixture's repositories as the local stack serves it, or null when there is none. */
export function repositoryFileText(fixture: SkillFixture, fullName: string, path: string): string | null {
  const own = fullName === fixture.repository
  if (own && Object.hasOwn(fixture.repositoryOverlay, path)) return fixture.repositoryOverlay[path]!
  const other = own ? undefined : fixture.otherRepositories?.find((r) => r.fullName === fullName)
  if (other?.texts) return other.texts[path] ?? null
  const files = own ? fixture.repositoryFiles : (other?.files ?? [])
  if (!files.includes(path)) return null
  const file = join(SKILL_FIXTURES_DIR, '..', fullName.slice(FIXTURE_REPOSITORY_OWNER.length + 1), path)
  const at = [file, `${file}.fixture`].find((f) => existsSync(f))
  return at ? codeFileText(path, readFileSync(at)) : null
}

/** The files a run's links may point at: the first repository's by their path, and every one's behind its name (RPO-1). */
export function linkableFilesOf(fixture: SkillFixture): string[] {
  const others = fixture.otherRepositories ?? []
  if (others.length === 0) return fixture.repositoryFiles
  return [...fixture.repositoryFiles, ...fixture.repositoryFiles.map((f) => `${fixture.repository}//${f}`), ...others.flatMap((r) => r.files.map((f) => `${r.fullName}//${f}`))]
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
