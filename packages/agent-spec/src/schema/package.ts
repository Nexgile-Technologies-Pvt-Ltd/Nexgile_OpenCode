/**
 * The package as a whole: which file holds what, and the value that all files together make.
 *
 * `PACKAGE_PARTS` is the one list of the kinds of files. The reader (PKG-2), the menu "new file" (STU-6), the JSON Schema files and the
 * page docs/agents/package-format.md follow it.
 */
import type { z } from 'zod'
import { sizeOfWords } from '../files/bytes.ts'
import { ActionSchema, type Action } from './actions.ts'
import { AgentSchema, type Agent } from './agents.ts'
import { ExampleSchema, type PackageExample } from './examples.ts'
import { FactsSchema, type DocumentFacts } from './facts.ts'
import { ConnectionsSchema, DocumentSchema, JavaScriptScriptSchema, ManifestSchema, ModelsSchema, PolicySchema, PythonScriptSchema, SkillSchema, type Connections, type Manifest, type Models, type PackageDocument, type Skill } from './files.ts'
import { JudgeSchema, type PackageJudge } from './judges.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { LinkSchema, type Link } from './links.ts'
import { NoteSchema, type PackageNote } from './notes.ts'
import { NumberSchema, type PackageNumber } from './numbers.ts'
import { ObjectSchema, type BusinessObject } from './objects.ts'
import { type Persona, PersonaSchema, type Wish, WishSchema } from './personas.ts'
import { readPart, type PartResult, type Problem } from './problems.ts'
import { ReadSchema, type Read } from './reads.ts'
import { RuleSchema, type Rule } from './rules.ts'
import { SkillFileSchema, skillFileProblem, skillOfFile } from './skill-files.ts'
import { TestSchema, type PackageTest } from './tests.ts'
import { TableFileSchema, tableFileProblem } from './table-files.ts'
import { idProblem } from './text.ts'
import { MapThingSchema, type MapThing } from './things.ts'
import { MatchSchema, type Match } from './matches.ts'
import { MapWordSchema, type MapWord } from './words.ts'
import { WorkflowSchema, type Workflow } from './workflows.ts'
import { TemplateFileSchema, templateIdProblem } from './written-files.ts'

/** Everything that a package holds. The things of one kind are named by their id. */
export interface AgentPackage {
  manifest: Manifest
  agents: Record<string, Agent>
  workflows: Record<string, Workflow>
  objects: Record<string, BusinessObject>
  links: Record<string, Link>
  /** What lies in several sources, and the words of the company (#2434). */
  things: Record<string, MapThing>
  words: Record<string, MapWord>
  /** Two lists whose records have no number in common (#2511). */
  matches: Record<string, Match>
  reads: Record<string, Read>
  rules: Record<string, Rule>
  actions: Record<string, Action>
  numbers: Record<string, PackageNumber>
  examples: Record<string, PackageExample>
  policies: Record<string, string>
  /** The programs of the steps `script`, each language with names of its own: `scripts/<id>.py` and `scripts/<id>.js`. */
  python: Record<string, string>
  javascript: Record<string, string>
  connections?: Connections
  models?: Models
  skills: Record<string, Skill>
  /** The files beside the text of a skill, by the name of the skill and their path in its folder: `refund-letters/template.docx`. */
  skillFiles: Record<string, string>
  /** Files of Word, Excel and PowerPoint that steps and agents fill, by their names with the ending: `claim.docx`. */
  templates: Record<string, string>
  /** The rows of tables that came as a file, each a text of CSV. A long one goes on in `sales.2`. */
  tables: Record<string, string>
  documents: Record<string, PackageDocument>
  facts: Record<string, DocumentFacts>
  tests: Record<string, PackageTest>
  judges: Record<string, PackageJudge>
  /** Who talks with the agents in a round of simulated users, and what they want. */
  personas: Record<string, Persona>
  wishes: Record<string, Wish>
  /** What people write to each other on the pictures. No release has them (`withoutNotes` of ../release). */
  notes: Record<string, PackageNote>
}
export type PartName = keyof AgentPackage

export interface PackagePart {
  /** What a person calls it. */
  title: string
  /** `text`: the file is one text. `markdown`: a head between two lines of `---`, and a text. `file`: anything, also what is no text. */
  format: 'yaml' | 'markdown' | 'text' | 'file'
  /** Of `markdown`: what every head has. It is said when a file has no head at all. */
  head?: string
  schema: z.ZodType
  /** What stands before and after the id in the path. A file that is there once has no `after`. */
  before: string
  after?: string
  /** The most files of this kind. */
  max: number
}

export const PACKAGE_PARTS: { readonly [Name in PartName]: PackagePart } = {
  manifest: { title: 'Head of the package', format: 'yaml', schema: ManifestSchema, before: 'agent-package.yaml', max: 1 },
  agents: { title: 'Agent', format: 'yaml', schema: AgentSchema, before: 'agents/', after: '.yaml', max: PACKAGE_LIMITS.agents },
  workflows: { title: 'Workflow', format: 'yaml', schema: WorkflowSchema, before: 'workflows/', after: '.yaml', max: PACKAGE_LIMITS.workflows },
  objects: { title: 'Business object', format: 'yaml', schema: ObjectSchema, before: 'ontology/objects/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  links: { title: 'Link', format: 'yaml', schema: LinkSchema, before: 'ontology/links/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  things: { title: 'Thing', format: 'yaml', schema: MapThingSchema, before: 'ontology/things/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  words: { title: 'Word', format: 'yaml', schema: MapWordSchema, before: 'ontology/words/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  matches: { title: 'Match', format: 'yaml', schema: MatchSchema, before: 'ontology/matches/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  reads: { title: 'Read', format: 'yaml', schema: ReadSchema, before: 'ontology/reads/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  rules: { title: 'Rule', format: 'yaml', schema: RuleSchema, before: 'ontology/rules/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  actions: { title: 'Action', format: 'yaml', schema: ActionSchema, before: 'ontology/actions/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  numbers: { title: 'Number', format: 'yaml', schema: NumberSchema, before: 'ontology/numbers/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  examples: { title: 'Example', format: 'yaml', schema: ExampleSchema, before: 'ontology/examples/', after: '.yaml', max: PACKAGE_LIMITS.entries },
  policies: { title: 'Policy', format: 'text', schema: PolicySchema, before: 'policies/', after: '.cedar', max: PACKAGE_LIMITS.policies },
  python: { title: 'Script in Python', format: 'text', schema: PythonScriptSchema, before: 'scripts/', after: '.py', max: PACKAGE_LIMITS.scripts },
  javascript: { title: 'Script in JavaScript', format: 'text', schema: JavaScriptScriptSchema, before: 'scripts/', after: '.js', max: PACKAGE_LIMITS.scripts },
  connections: { title: 'Connections', format: 'yaml', schema: ConnectionsSchema, before: 'connections.yaml', max: 1 },
  models: { title: 'Models', format: 'yaml', schema: ModelsSchema, before: 'models.yaml', max: 1 },
  skills: { title: 'Skill', format: 'markdown', head: '"name" and "description"', schema: SkillSchema, before: 'skills/', after: '/SKILL.md', max: PACKAGE_LIMITS.skills },
  skillFiles: { title: 'File of a skill', format: 'file', schema: SkillFileSchema, before: 'skills/', after: '', max: PACKAGE_LIMITS.files },
  templates: { title: 'Template of a file', format: 'file', schema: TemplateFileSchema, before: 'templates/', after: '', max: PACKAGE_LIMITS.templates },
  tables: { title: 'Rows of a table', format: 'text', schema: TableFileSchema, before: 'tables/', after: '.csv', max: PACKAGE_LIMITS.tables },
  documents: { title: 'Document', format: 'markdown', head: '"id" and "title"', schema: DocumentSchema, before: 'documents/', after: '.md', max: PACKAGE_LIMITS.documents },
  facts: { title: 'Facts of a document', format: 'yaml', schema: FactsSchema, before: 'facts/', after: '.yaml', max: PACKAGE_LIMITS.documents },
  tests: { title: 'Test', format: 'yaml', schema: TestSchema, before: 'tests/', after: '.yaml', max: PACKAGE_LIMITS.tests },
  judges: { title: 'Judge', format: 'yaml', schema: JudgeSchema, before: 'judges/', after: '.yaml', max: PACKAGE_LIMITS.judges },
  personas: { title: 'Simulated user', format: 'yaml', schema: PersonaSchema, before: 'personas/', after: '.yaml', max: PACKAGE_LIMITS.personas },
  wishes: { title: 'Wish', format: 'yaml', schema: WishSchema, before: 'wishes/', after: '.yaml', max: PACKAGE_LIMITS.wishes },
  notes: { title: 'Note', format: 'yaml', schema: NoteSchema, before: 'notes/', after: '.yaml', max: PACKAGE_LIMITS.notes },
}
export const PART_NAMES = Object.keys(PACKAGE_PARTS) as PartName[]

/** The path of a file in the package: `filePath('agents', 'reader')` is `agents/reader.yaml`. */
export function filePath(part: PartName, id?: string): string {
  const { before, after } = PACKAGE_PARTS[part]
  return after === undefined ? before : `${before}${id}${after}`
}

/** What a path holds, or null when no file of a package has this path. The id is not checked: `idProblem` does. */
export function partOfPath(path: string): { part: PartName; id?: string } | null {
  for (const part of PART_NAMES) {
    const { before, after } = PACKAGE_PARTS[part]
    if (after === undefined) {
      if (path === before) return { part }
      continue
    }
    if (!path.startsWith(before) || !path.endsWith(after) || path.length <= before.length + after.length) continue
    const id = path.slice(before.length, path.length - after.length)
    if (part === 'skillFiles' ? /^[^/]+\/(?!skill\.md$)./i.test(id) : !id.includes('/')) return { part, id }
  }
  return null
}

/** What is wrong with the id that a path has, or null. */
export const idProblemOf = (part: PartName, id: string): string | null => (part === 'skillFiles' ? skillFileProblem(id) : part === 'templates' ? templateIdProblem(id) : part === 'tables' ? tableFileProblem(id) : idProblem(id))

/**
 * Whether this file is a note of a person on a picture (FLW-8). A note is for those who build: it is in the project, in its files and in Git, and
 * never in a release, in its digest or in what a Runtime gets.
 */
export const isNotePath = (path: string): boolean => partOfPath(path)?.part === 'notes'
/** The files that decide what a package does: all but the notes. */
export const withoutNotes = <Content>(files: ReadonlyMap<string, Content>): ReadonlyMap<string, Content> =>
  [...files.keys()].some(isNotePath) ? new Map([...files].filter(([path]) => !isNotePath(path))) : files

/** A problem of a package, with the file it stands in. */
export interface PackageProblem extends Problem {
  file: string
}

/**
 * Checks each file of a package and what one file cannot show: that the id in a file is its name, that there are not too many, and that
 * the package holds something. Whether a name in one file exists in another one is the check of PKG-4.
 * `known`: values that had no mistake in the same file before, and did not change since.
 */
export function readPackageParts(value: AgentPackage, known: ReadonlySet<unknown> = new Set()): { ok: true; value: AgentPackage } | { ok: false; problems: PackageProblem[] } {
  const problems: PackageProblem[] = []
  const check = (part: PartName, id: string | undefined, content: unknown) => {
    if (known.has(content)) return
    const file = filePath(part, id)
    const result: PartResult<unknown> = readPart(PACKAGE_PARTS[part].schema, content)
    if (!result.ok) problems.push(...result.problems.map((problem) => ({ ...problem, file })))
    const field = part === 'skills' ? 'name' : 'id'
    const own = typeof content === 'object' && content !== null ? (content as Record<string, unknown>)[field] : undefined
    if (id === undefined || idProblemOf(part, id) !== null) return
    if (typeof own === 'string' && own !== id && idProblem(own) === null) problems.push({ file, path: [field], code: 'wrong_value', message: `This is "${own}", but the file is called "${id}". Both have to be the same.` })
  }
  for (const part of PART_NAMES) {
    const { after, max, title } = PACKAGE_PARTS[part]
    if (after === undefined) {
      if (value[part] !== undefined) check(part, undefined, value[part])
      else if (part === 'manifest') problems.push({ file: filePath(part), path: [], code: 'missing', message: 'This file is missing. Every package has it, with "format", "name", "version", "title", "description" and "owner".' })
      continue
    }
    const items = Object.entries(value[part] as Record<string, unknown>)
    if (items.length > max) problems.push({ file: PACKAGE_PARTS[part].before, path: [], code: 'too_large', message: `At most ${max} files of the kind "${title}" are possible. There are ${items.length}.` })
    for (const [id, content] of items.slice(0, max)) {
      const problem = idProblemOf(part, id)
      if (problem) problems.push({ file: filePath(part, id), path: [], code: 'wrong_value', message: problem })
      check(part, id, content)
    }
  }
  problems.push(...problemsOfSkillFiles(value))
  const facts = Object.values(value.facts).reduce((sum, one) => sum + (Array.isArray(one?.facts) ? one.facts.length : 0), 0)
  if (facts > PACKAGE_LIMITS.facts) problems.push({ file: PACKAGE_PARTS.facts.before, path: [], code: 'too_large', message: `At most ${PACKAGE_LIMITS.facts} facts of all documents together are possible. There are ${facts}.` })
  if (['agents', 'workflows', 'objects', 'links', 'things', 'words', 'matches', 'reads', 'rules', 'actions', 'numbers', 'examples'].every((part) => Object.keys(value[part as PartName] as object).length === 0)) {
    problems.push({ file: filePath('manifest'), path: [], code: 'missing', message: 'This package holds nothing yet. Add an agent in agents/, a workflow in workflows/ or an entry of the business map in ontology/.' })
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value }
}

/** A file in the folder of a skill whose text is not there. */
export function ofNoSkill(id: string): PackageProblem {
  const text = filePath('skills', skillOfFile(id).skill)
  return { file: filePath('skillFiles', id), path: [], code: 'missing', message: `This file belongs to no skill: there is no "${text}". Write it, or take the folder out.` }
}

/** Files of a skill that is not there, and more of them than one skill can have. Each of them alone is right. */
function problemsOfSkillFiles({ skills, skillFiles }: AgentPackage): PackageProblem[] {
  const problems: PackageProblem[] = []
  for (const [skill, ids] of Map.groupBy(Object.keys(skillFiles), (id) => skillOfFile(id).skill)) {
    const text = filePath('skills', skill)
    if (idProblem(skill) !== null) continue
    if (!Object.hasOwn(skills, skill)) problems.push(ofNoSkill(ids[0]!))
    if (ids.length > PACKAGE_LIMITS.filesOfSkill) problems.push({ file: text, path: [], code: 'too_large', message: `A skill has at most ${PACKAGE_LIMITS.filesOfSkill} files beside its text. This one has ${ids.length}.` })
    const bytes = ids.reduce((sum, id) => sum + (typeof skillFiles[id] === 'string' ? sizeOfWords(skillFiles[id]) : 0), 0)
    if (bytes > PACKAGE_LIMITS.bytesOfSkill) problems.push({ file: text, path: [], code: 'too_large', message: `The files of a skill have at most ${PACKAGE_LIMITS.bytesOfSkill} bytes together (10 MB). These have ${bytes}.` })
  }
  return problems
}

/** A package that holds nothing but its head, to be filled. */
export function emptyPackage(manifest: Manifest): AgentPackage {
  return { manifest, agents: {}, workflows: {}, objects: {}, links: {}, things: {}, words: {}, matches: {}, reads: {}, rules: {}, actions: {}, numbers: {}, examples: {}, policies: {}, python: {}, javascript: {}, skills: {}, skillFiles: {}, templates: {}, tables: {}, documents: {}, facts: {}, tests: {}, judges: {}, personas: {}, wishes: {}, notes: {} }
}
