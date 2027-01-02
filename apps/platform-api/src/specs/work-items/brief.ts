/**
 * The brief of a work item (SPC-10 step 6, `GET …/work-items/:key?include=brief`): one Markdown text that HND-01 and
 * HND-02 hand to coding agents. Its own sections: the key and title, status and people, the purpose, the acceptance
 * criteria (each linked criterion with its text in the requirements document now, then the item's own lines), what is
 * out of scope, its sub-tasks with what each asks for (a task with sub-tasks often holds nothing but its title), the
 * spec's name and files (`.nexgile/specs/<slug>/…`, its API contracts among them), and what the item waits for. Under each
 * criterion and line stand the tests that check it, with their last result (WRK-3).
 *
 * The brief of a run that does a whole story (`BriefInput.story`) is about the story: its criteria, then its tasks.
 *
 * While the company map is on, the brief says right behind its own sections what the words in it mean (`BriefOptions.words`). Before that it names
 * the days and amounts in it that can be read in two ways (`BriefOptions.twoWays`), so that whoever builds from it asks.
 *
 * Later issues add sections with `registerBriefSection(id, build)` (SAG-02's "Reference files"). They follow the
 * built-in ones in registration order; one that answers null is left out; one that throws or takes longer than 2 s is
 * left out and logged (`specs.work_items.brief_section_failed` with the section and item ids), so a broken extension
 * never blocks a hand-off. A second registration of an id throws. Each section shows only what `viewerId` may read.
 * The brief is at most 64 KB: past that, the text is cut and says so.
 */
import type { OrgTx } from '@nexgile/db'
import { WORK_ITEM_LIMITS, type LineTest, type LineTests, type WorkItem, type WorkItemCriterion } from '@nexgile/platform-client'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import type { Logger } from '../../observability/logger.ts'
import { wordsOfBrief } from '../map-words/for-builders.ts'
import type { TermsEnv } from '../terms.ts'
import { sourceValuesOf } from '../requirement-sources.ts'
import { projectWritingStandard } from '../templates.ts'
import { twoWaysOfBrief } from '../two-ways.ts'
import type { LinesOf } from './lines.ts'
import { criterionName, type DependencyView, type SpecInfo, type SubItemView } from './records.ts'

/** A registered section: Markdown (with its own `##` heading) or null to leave it out. */
export type BriefSectionBuild = (tx: OrgTx, item: WorkItem, viewerId: string) => Promise<string | null>

const SECTIONS = new Map<string, BriefSectionBuild>()

/** Section ids: lower-case words with `-`, `_` or `.` (`sag-02.reference-files`). */
const SECTION_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** Add a section to every brief, after the built-in ones and those registered before. Throws for a taken or malformed id. */
export function registerBriefSection(id: string, build: BriefSectionBuild): void {
  if (!SECTION_ID.test(id)) throw new Error(`work item brief: "${id}" is not a section id`)
  if (SECTIONS.has(id)) throw new Error(`work item brief: the section "${id}" is registered already`)
  SECTIONS.set(id, build)
}

/** Remove a section (tests, and an issue that turns its section off). */
export function unregisterBriefSection(id: string): boolean {
  return SECTIONS.delete(id)
}

export function briefSectionIds(): string[] {
  return [...SECTIONS.keys()]
}

const STATUS_WORDS: Record<string, string> = {
  backlog: 'Backlog',
  ready: 'Ready',
  blocked: 'Blocked',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  canceled: 'Canceled',
}
const PRIORITY_WORDS: Record<string, string> = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' }
const TYPE_WORDS: Record<string, string> = { feature: 'Feature', bug: 'Bug', chore: 'Chore', test: 'Test', docs: 'Docs' }

/** Text on one line for a list item or a heading (line breaks become spaces). */
const oneLine = (text: string) => text.replace(/(?:(?<!\s)[^\S\r\n]+)?[\r\n]\s*/g, ' ').trim()

export interface BriefInput {
  item: WorkItem
  spec: SpecInfo | null
  criteria: readonly WorkItemCriterion[]
  waitsFor: readonly DependencyView[]
  /** The items under it, without the canceled ones. */
  subItems?: readonly SubItemView[]
  story?: StoryBrief
  /** WRK-3: the lines of these items with their tests, by the item's key; absent while Tests are off, or not for the reader. */
  tests?: ItemTests
}

type ItemTests = ReadonlyMap<string, readonly LineTests[]>
/** WRK-3: reads the tests of the lines of items for a reader; null: tests are off, or not for them. */
export type BriefTestsReader = (tx: OrgTx, projectId: string, viewerId: string, items: readonly LinesOf[]) => Promise<ItemTests | null>

let readTests: BriefTestsReader | null = null

/** WRK-3: from now on briefs name the tests of each line (null: they do not). testing/line-tests-routes.ts gives the reader. */
export function setBriefTests(reader: BriefTestsReader | null): void {
  readTests = reader
}

/** A story (requirement) of the spec that one run does as a whole; the brief's item is the first of its tasks that is left. */
export interface StoryBrief {
  id: string
  title: string
  /** Its criteria and those its tasks name, each once. */
  criteria: readonly WorkItemCriterion[]
  /** The tasks of the run, `item` first; the ones that are done already among them. */
  tasks: readonly SubItemView[]
  /** Those that are left besides `item`, for the registered sections. */
  others: readonly WorkItem[]
}

/** WI-4: a status as the brief says it: the project's own name, with the category when the name is another one. */
function statusWords(status: WorkItem['status'], name: string | null | undefined): string {
  const word = STATUS_WORDS[status] ?? status
  const own = name ? oneLine(name) : null
  return own && own !== word ? `${own} (${word.toLowerCase()})` : word
}

const criterionLine = (c: WorkItemCriterion) => (c.text ? `**${criterionName(c)}** ${oneLine(requirementLines(c)[0]!)}` : `**${c.id}** (not in the requirements document any more)`)
/** What an id says, by lines: a whole requirement of a feature has its criteria below its title (`criteriaOfItem`). */
const requirementLines = (c: WorkItemCriterion): string[] => (c.text === null ? [] : /^REQ-/i.test(c.id.slice(c.id.lastIndexOf(':') + 1)) ? c.text.split('\n') : [c.text])

/** Tests a line of a brief names; the others are a number. */
const TESTS_NAMED = 8
const RESULT_WORDS = { pass: 'passed', fail: 'failed', blocked: 'blocked', skipped: 'skipped', invalid: 'invalid', untested: 'not run yet' } as const

function testWords(test: LineTest, isHidden: boolean): string {
  const how = test.status === 'draft' ? 'a draft' : isHidden ? null : RESULT_WORDS[test.last?.result ?? 'untested']
  const said = [how, ...(test.changed ? ['written for other words of this line'] : [])].filter((x) => x !== null)
  return `${test.key} ${oneLine(test.title)}${said.length > 0 ? ` (${said.join(', ')})` : ''}`
}

/** The tests of a line, as a point under it; nothing where nobody knows them. */
function testsUnder(line: LineTests | undefined): string[] {
  if (!line) return []
  if (line.tests.length === 0) return ['  - Tests: none yet']
  const [named, all] = [line.tests.slice(0, TESTS_NAMED), line.counts.active + line.counts.drafts]
  return [`  - Tests: ${named.map((test) => testWords(test, line.state === 'hidden')).join('; ')}${all > named.length ? `; and ${all - named.length} more` : ''}`]
}

/** What `items` ask for, as a list: their criteria, then the lines of their own, each with its tests. */
function asks(criteria: readonly WorkItemCriterion[], own: ReadonlyArray<{ key: string; acceptance: readonly string[] }>, keys: readonly string[], tests: ItemTests | undefined): string[] {
  const known = keys.flatMap((key) => tests?.get(key) ?? [])
  return [
    ...criteria.flatMap((c) => [`- ${criterionLine(c)}`, ...requirementLines(c).slice(1).map((line) => `  - ${oneLine(line)}`), ...testsUnder(known.find((line) => line.criterion === c.id))]),
    ...own.flatMap(({ key, acceptance }) => acceptance.flatMap((text) => [`- ${oneLine(text)}`, ...testsUnder(tests?.get(key)?.find((line) => line.criterion === null && line.text === text))])),
  ]
}

/** The sub-tasks: each one that is left with what it asks for, then the keys of those that are done already. */
function subTasks(item: WorkItem, subItems: readonly SubItemView[], tests: ItemTests | undefined): string[] {
  if (subItems.length === 0) return []
  const open = subItems.filter((s) => s.status !== 'done')
  const done = subItems.filter((s) => s.status === 'done')
  const out = ['', '## Sub-tasks', '']
  if (open.length > 0) {
    out.push(
      `${item.key} is done when each of these is. Do them with it, and name the ones you finished in the pull request's description, as in "Closes ${open.slice(0, 2).map((s) => s.key).join(', ')}": their status follows the pull request then.`,
    )
    for (const sub of open) {
      out.push('', `### ${sub.key}: ${oneLine(sub.title)} (${statusWords(sub.status, sub.statusName)})`)
      if (sub.purpose.trim()) out.push('', sub.purpose.trim())
      const lines = asks(sub.criteria, [sub], [sub.key], tests)
      if (lines.length > 0) out.push('', 'Acceptance criteria:', '', ...lines)
    }
  }
  if (done.length > 0) out.push(...(open.length > 0 ? [''] : []), `Done already: ${done.map((s) => s.key).join(', ')}.`)
  return out
}

/** The spec's files, and what the item or the story waits for. */
function filesAndWaits({ item, spec, waitsFor, story }: BriefInput): string[] {
  const out: string[] = []
  if (spec) {
    out.push('', '## Spec files', '')
    const kinds = ['requirements', 'bugfix', 'design', 'tasks'].filter((k) => spec.documents.some((d) => d.kind === k))
    for (const kind of kinds) out.push(`- \`${spec.specsRoot}/${spec.slug}/${kind}.md\`${kind === 'tasks' && item.taskRef?.taskId && !story ? ` (task ${item.taskRef.taskId})` : ''}`)
    for (const name of spec.contracts ?? []) out.push(`- \`${spec.specsRoot}/${contractPath(spec.slug, name)}\` (API contract)`)
  }
  if (waitsFor.length > 0) {
    out.push('', '## Waits for', '')
    for (const d of waitsFor) out.push(`- ${d.key} ${oneLine(d.title)} (${statusWords(d.status, d.statusName)})`)
  }
  return out
}

/** The built-in sections of a run that does a whole story. */
function storyCore(input: BriefInput, story: StoryBrief): string {
  const { item, spec } = input
  const open = story.tasks.filter((task) => task.status !== 'done')
  const done = story.tasks.filter((task) => task.status === 'done')
  const out = [`# ${item.key}: ${oneLine(story.title)}`, '']
  out.push(`Story ${story.id}${spec ? ` of the spec ${oneLine(spec.title)} (\`${spec.specsRoot}/${spec.slug}/\`)` : ''}`, '')
  out.push(open.length > 1
    ? `This run does the whole story with one pull request. ${item.key} is the first of its ${open.length} tasks and stands for all of them: what is asked of ${item.key} is asked of each.`
    : `This run does what is left of the story with one pull request: ${item.key}.`)
  out.push('', '## Acceptance criteria', '', ...(story.criteria.length > 0 ? asks(story.criteria, [], story.tasks.map((task) => task.key), input.tests) : ['_None listed._']))
  out.push('', '## Tasks', '')
  if (open.length > 1) out.push(`Do them in this order. Name each one that you finished in the pull request's description, as in "Closes ${open.slice(0, 2).map((task) => task.key).join(', ')}": its status follows the pull request then.`, '')
  for (const task of open) {
    out.push(`### ${task.key}: ${oneLine(task.title)} (${statusWords(task.status, task.statusName)})`, '')
    if (task.purpose.trim()) out.push(task.purpose.trim(), '')
    if (task.criteria.length > 0) out.push(`Criteria: ${task.criteria.map(criterionName).join(', ')}`, '')
    if (task.acceptance.length > 0) out.push(...asks([], [task], [], input.tests), '')
  }
  if (done.length > 0) out.push(`Done already: ${done.map((task) => task.key).join(', ')}.`, '')
  out.pop()
  const outOfScope = [item, ...story.others].filter((task) => task.description.outOfScope.trim())
  if (outOfScope.length > 0) out.push('', '## Out of scope', '', ...outOfScope.map((task) => `- ${task.key}: ${oneLine(task.description.outOfScope)}`))
  return [...out, ...filesAndWaits(input)].join('\n')
}

/** The built-in sections, as Markdown. */
export function briefCore(input: BriefInput): string {
  const { item, spec, criteria, subItems = [] } = input
  if (input.story) return storyCore(input, input.story)
  const out: string[] = [`# ${item.key}: ${oneLine(item.title)}`, '']
  const facts = [`Status: ${statusWords(item.status, item.statusName)}`, `Priority: ${PRIORITY_WORDS[item.priority] ?? item.priority}`, `Type: ${TYPE_WORDS[item.type] ?? item.type}`]
  if (item.assigneeId) facts.push(`Assignee: ${item.assigneeFormer ? 'Former member' : oneLine(item.assigneeName || 'Unnamed member')}`)
  // #1118: the roadmap's dates, so that an agent that reads the brief can say when the item starts and when it is due
  if (item.startDate) facts.push(`Start: ${item.startDate}`)
  if (item.dueDate) facts.push(`Due: ${item.dueDate}`)
  out.push(facts.join(' · '))
  if (item.status === 'blocked' && item.blockedReason) out.push('', `Blocked: ${oneLine(item.blockedReason)}`)
  if (spec) out.push('', `Spec: ${oneLine(spec.title)} (\`${spec.specsRoot}/${spec.slug}/\`)${item.taskRef?.taskId ? `, task ${item.taskRef.taskId}` : ''}`)

  out.push('', '## Purpose', '', item.description.purpose.trim() || '_Not written._')

  out.push('', '## Acceptance criteria', '')
  const lines = asks(criteria, [{ key: item.key, acceptance: item.description.acceptance }], [item.key], input.tests)
  out.push(lines.length > 0 ? lines.join('\n') : '_None listed._')

  if (item.description.outOfScope.trim()) out.push('', '## Out of scope', '', item.description.outOfScope.trim())

  out.push(...subTasks(item, subItems, input.tests), ...filesAndWaits(input))
  return out.join('\n')
}

const utf8 = (text: string) => Buffer.byteLength(text, 'utf8')

/** `text` cut to at most `bytes` UTF-8 bytes on a character boundary. */
export function cutToBytes(text: string, bytes: number): string {
  if (utf8(text) <= bytes) return text
  const buf = Buffer.from(text, 'utf8').subarray(0, Math.max(0, bytes))
  // leave out a character whose bytes do not all fit
  let end = buf.length
  let lead = end - 1
  while (lead >= 0 && ((buf[lead] as number) & 0xc0) === 0x80) lead--
  if (lead >= 0) {
    const b = buf[lead] as number
    const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1
    if (end - lead < need) end = lead
  }
  return buf.subarray(0, end).toString('utf8')
}

export const BRIEF_CUT_NOTE = '\n\n_The brief is cut here: it holds at most 64 KB._'

export interface BriefOptions {
  logger: Pick<Logger, 'warn'>
  /** With it the brief says what its words mean (`map-words/for-builders.ts`). Left out where whoever reads the brief has no right to read the company map: another program without that scope. */
  words?: TermsEnv | undefined
  /** Whether it names the days and amounts that can be two (`specs/two-ways.ts`). */
  twoWays?: boolean
  /** Per section (2 s by default). */
  timeoutMs?: number
  /** The whole brief, in UTF-8 bytes (64 KB by default). */
  maxBytes?: number
}

/** A section's text, or null when it answered null, threw or ran past the time (both logged). */
async function runSection(id: string, build: BriefSectionBuild, tx: OrgTx, item: WorkItem, viewerId: string, opts: BriefOptions): Promise<string | null> {
  const timeoutMs = opts.timeoutMs ?? WORK_ITEM_LIMITS.briefSectionMs
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs)
  })
  try {
    const out = await Promise.race([build(tx, item, viewerId), timeout])
    if (out === 'timeout') {
      opts.logger.warn('A work item brief section took too long', { event: 'specs.work_items.brief_section_failed', section_id: id, item_id: item.id, reason: 'timeout' })
      return null
    }
    return typeof out === 'string' && out.trim() ? out.trim() : null
  } catch (err) {
    opts.logger.warn('A work item brief section failed', { event: 'specs.work_items.brief_section_failed', section_id: id, item_id: item.id, reason: 'error', error_name: err instanceof Error ? err.name : typeof err })
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** The tests of the lines of the brief's items, or nothing: a brief is made without them rather than not at all. */
async function testsOf(tx: OrgTx, input: BriefInput, viewerId: string, opts: BriefOptions): Promise<ItemTests | undefined> {
  if (!readTests) return undefined
  const { item, story } = input
  const views = (story ? story.tasks.filter((task) => task.id !== item.id) : (input.subItems ?? [])).filter((view) => view.status !== 'done')
  const items: LinesOf[] = [
    { id: item.id, key: item.key, specId: item.specId, acceptance: item.description.acceptance, requirementIds: item.requirementIds },
    ...views.map((view) => ({ id: view.id, key: view.key, specId: view.specId, acceptance: view.acceptance, requirementIds: view.criteria.map((c) => c.id) })),
  ]
  // a criterion of the story that none of its tasks names has its tests all the same
  if (story) items.push({ ...items[0]!, acceptance: [], requirementIds: story.criteria.map((c) => c.id) })
  try {
    const read = await readTests(tx, item.projectId, viewerId, items)
    return read ?? undefined
  } catch (err) {
    opts.logger.warn('The tests of a work item brief could not be read', { event: 'specs.work_items.brief_section_failed', section_id: 'tests', item_id: item.id, reason: 'error', error_name: err instanceof Error ? err.name : typeof err })
    return undefined
  }
}

/** The whole brief: the built-in sections, then each registered one, cut at 64 KB. */
export async function buildBrief(tx: OrgTx, input: BriefInput, viewerId: string, opts: BriefOptions): Promise<string> {
  const max = opts.maxBytes ?? WORK_ITEM_LIMITS.briefBytes
  const tests = input.tests ?? (await testsOf(tx, input, viewerId, opts))
  const core = briefCore(tests ? { ...input, tests } : input)
  const parts = [core]
  const documents = input.spec?.documents ?? []
  const values = opts.twoWays ? twoWaysOfBrief(core, documents, (await projectWritingStandard(tx, input.item.projectId)).language, await sourceValuesOf(tx, { userId: viewerId }, input.item.projectId, documents.flatMap(({ id, kind }) => (id ? [{ id, kind }] : [])))) : null
  if (values !== null) parts.push(values)
  // right behind the criteria, where a long brief loses nothing of it
  const { words: env } = opts
  const words = env ? await runSection('words', (t, item, viewer) => wordsOfBrief(t, env, { projectId: item.projectId, viewerId: viewer, texts: [core, ...(input.spec?.documents ?? []).map(({ markdown }) => markdown)] }), tx, input.item, viewerId, opts) : null
  if (words !== null) parts.push(words)
  for (const [id, build] of SECTIONS) {
    const said = new Set<string>()
    for (const item of [input.item, ...(input.story?.others ?? [])]) {
      const text = await runSection(id, build, tx, item, viewerId, opts)
      if (text === null || said.has(text)) continue
      // another task of the story has its own of this section: its heading says whose
      parts.push(said.size === 0 ? text : text.replace(/^#+ .*/, (heading) => `${heading} (${item.key})`))
      said.add(text)
    }
  }
  const whole = parts.join('\n\n') + '\n'
  if (utf8(whole) <= max) return whole
  return cutToBytes(whole, max - utf8(BRIEF_CUT_NOTE)).trimEnd() + BRIEF_CUT_NOTE
}
