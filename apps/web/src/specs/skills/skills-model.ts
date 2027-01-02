/**
 * The Skills tab's rules without React (SSK-1 step 4), so unit tests read them: the words of each category, what a
 * new skill's form lacks, the body it sends, and what an upload makes of each file (its name and title from the file
 * name, refused before any request when it is not `.md` or `.txt`, too large, or has no usable name). SSK-2.2: the words
 * of the kinds of writing a skill's `rules` tie it to.
 */
import { LIBRARY_SKILL_SOURCE_PREFIX, MAX_SKILLS_PER_PROJECT, PROJECT_DOC_DEVICE_NAME, PROJECT_DOC_NAME_PATTERN, SKILL_DESCRIPTION_MAX_CHARS, SKILL_MAX_BYTES, SKILL_RULE_ACTIONS, type CreateProjectDocBody, type SkillCategoryName, type SkillRuleActionName, type SkillSummary } from '@nexgile/platform-client'
import { isSkillUploadFileName, readSkillFrontMatter, SKILL_FILE, skillFileNames, skillNameFrom, skillTextOfFile, skillTitleFromFileName, skillTitleOf } from '@nexgile/spec-model/skills'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { writtenMeanwhile } from '../../shell/opened'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** The i18n keys of each category's name and one line on what it is for. */
export const SKILL_CATEGORY_KEYS: Record<SkillCategoryName, { label: string; hint: string }> = {
  general: { label: 'specs.skills.category.general', hint: 'specs.skills.category.generalHint' },
  knowledge: { label: 'specs.skills.category.knowledge', hint: 'specs.skills.category.knowledgeHint' },
  requirements: { label: 'specs.skills.category.requirements', hint: 'specs.skills.category.requirementsHint' },
  design: { label: 'specs.skills.category.design', hint: 'specs.skills.category.designHint' },
  work_items: { label: 'specs.skills.category.workItems', hint: 'specs.skills.category.workItemsHint' },
  feedback: { label: 'specs.skills.category.feedback', hint: 'specs.skills.category.feedbackHint' },
  tests: { label: 'specs.skills.category.tests', hint: 'specs.skills.category.testsHint' },
}

/** The words of each issue the list reports. */
export const SKILL_ISSUE_KEYS = {
  description_required: 'specs.skills.issues.descriptionRequired',
  description_too_long: 'specs.skills.issues.descriptionTooLong',
  category_unknown: 'specs.skills.issues.categoryUnknown',
  front_matter_invalid: 'specs.skills.issues.frontMatterInvalid',
  rules_unknown: 'specs.skills.issues.rulesUnknown',
} as const

/** SSK-2.2: the words of each kind of writing a skill can be tied to with `rules`: its name and what it covers. */
export const SKILL_RULE_KEYS: Record<SkillRuleActionName, { label: string; hint: string }> = {
  'requirements.write': { label: 'specs.skills.rules.action.requirements', hint: 'specs.skills.rules.action.requirementsHint' },
  'design.write': { label: 'specs.skills.rules.action.design', hint: 'specs.skills.rules.action.designHint' },
  'work_items.write': { label: 'specs.skills.rules.action.workItems', hint: 'specs.skills.rules.action.workItemsHint' },
  'knowledge.write': { label: 'specs.skills.rules.action.knowledge', hint: 'specs.skills.rules.action.knowledgeHint' },
  'tests.write': { label: 'specs.skills.rules.action.tests', hint: 'specs.skills.rules.action.testsHint' },
  'feedback.write': { label: 'specs.skills.rules.action.feedback', hint: 'specs.skills.rules.action.feedbackHint' },
}

/** SSK-2.2: the chosen kinds of writing in the app's order (what the Writing rules dialog writes). */
export function rulesInOrder(chosen: Iterable<string>): SkillRuleActionName[] {
  const set = new Set(chosen)
  return SKILL_RULE_ACTIONS.filter((action) => set.has(action))
}

/** SSK-2.2: whether two lists of kinds hold the same ones. */
export function sameRules(a: readonly string[], b: readonly string[]): boolean {
  const x = rulesInOrder(a)
  const y = rulesInOrder(b)
  return x.length === y.length && x.every((action, i) => action === y[i])
}

/**
 * SSK-2.2: whether Save in the Writing rules dialog writes the `rules` line: when the chosen kinds differ from the
 * skill's, or when the line also names words the app does not know (Save writes it again without them).
 */
export function rulesToWrite(chosen: readonly string[], current: readonly string[], unknown: readonly string[] | undefined): boolean {
  return !sameRules(chosen, current) || (unknown?.length ?? 0) > 0
}

export const TITLE_MAX = 200

export interface NewSkillValues {
  title: string
  name: string
  /** True once the person typed a name: the title no longer fills it. */
  nameTouched: boolean
  category: SkillCategoryName
  description: string
}

export type NewSkillField = 'title' | 'name' | 'description'

/** What the New skill form lacks, field by field. */
export function checkNewSkill(values: Pick<NewSkillValues, 'title' | 'name' | 'description'>): Array<{ field: NewSkillField; key: string; values?: Record<string, number> }> {
  const faults: ReturnType<typeof checkNewSkill> = []
  const title = values.title.trim()
  if (!title) faults.push({ field: 'title', key: 'specs.productDocs.new.titleRequired' })
  else if (title.length > TITLE_MAX) faults.push({ field: 'title', key: 'specs.productDocs.new.titleTooLong', values: { max: TITLE_MAX } })
  else if (/[\u0000-\u001f\u007f]/.test(title)) faults.push({ field: 'title', key: 'specs.productDocs.new.titleRule' })
  if (!values.name) faults.push({ field: 'name', key: 'specs.productDocs.new.nameRequired' })
  else if (!PROJECT_DOC_NAME_PATTERN.test(values.name)) faults.push({ field: 'name', key: 'specs.productDocs.new.nameRule' })
  else if (PROJECT_DOC_DEVICE_NAME.test(values.name)) faults.push({ field: 'name', key: 'specs.productDocs.new.nameDevice' })
  if ([...values.description.trim()].length > SKILL_DESCRIPTION_MAX_CHARS) faults.push({ field: 'description', key: 'specs.skills.new.descriptionTooLong', values: { max: SKILL_DESCRIPTION_MAX_CHARS } })
  return faults
}

/** The form after the title changed: the name follows the title until the person types one. */
export function withTitle(values: NewSkillValues, title: string): NewSkillValues {
  return { ...values, title, name: values.nameTouched ? values.name : (skillNameFrom(title) ?? '') }
}

export function newSkillBody(values: NewSkillValues): CreateProjectDocBody {
  const description = values.description.replace(/\s+/g, ' ').trim()
  return { kind: 'skill', name: values.name, title: values.title.trim(), category: values.category, ...(description ? { description } : {}) }
}

/** What an upload makes of one file before any request: a body to send, or why the file is refused. */
export type UploadPlan = { file: string; ok: true; name: string; title: string } | { file: string; ok: false; key: string; values?: Record<string, string | number> }

/** UTF-8 bytes of a text. */
export const utf8Bytes = (text: string) => new TextEncoder().encode(text).length

/** A skill's own file in its folder (`release-notes/SKILL.md`), also saved twice (`SKILL (1).md`): every skill's is called that, so the name is inside it. */
export const isSkillFolderFile = (fileName: string): boolean => skillFileNames(fileName).original.toLowerCase() === SKILL_FILE.toLowerCase()

/** What may be the second copy of a file (`price-check (1).md`). Its text says whether it is. */
function isMaybeCopy(fileName: string): boolean {
  const { name, original } = skillFileNames(fileName)
  return name !== original
}

/**
 * Whether the text of an uploaded file may have to give the skill's name: a `SKILL.md`, a second copy of a file, and a file
 * whose own name has no letter or digit a skill's name can hold (`价格检查.md`).
 */
export const nameMayBeInside = (fileName: string): boolean => isSkillFolderFile(fileName) || (isSkillUploadFileName(fileName) && (isMaybeCopy(fileName) || !skillNameFrom(fileName)))

/**
 * One file of an upload: `.md` or `.txt`, at most 256 KB, with a name made of its file name. Where the name may be
 * inside (`nameMayBeInside`), the one its front matter gives comes first (`text`, the file as read). Of a second copy it
 * counts only when it is the name of the first one: the number of `step 2.md` belongs to it.
 */
export function planUpload(file: { name: string; size: number }, text?: string): UploadPlan {
  if (!isSkillUploadFileName(file.name)) return { file: file.name, ok: false, key: 'specs.skills.upload.wrongType' }
  if (file.size > SKILL_MAX_BYTES) return { file: file.name, ok: false, key: 'specs.skills.upload.tooLarge', values: { max: SKILL_MAX_BYTES / 1024 } }
  const named = nameMayBeInside(file.name) && text !== undefined ? readSkillFrontMatter(skillTextOfFile(text)).name : undefined
  const own = named ? skillNameFrom(`${named}.md`) : null
  const ofFile = skillNameFrom(skillFileNames(file.name).name)
  if (own && (isSkillFolderFile(file.name) || !ofFile || own === skillNameFrom(skillFileNames(file.name).original))) return { file: file.name, ok: true, name: own, title: skillTitleFromFileName(titleFile(file.name, own)) }
  if (!ofFile) return { file: file.name, ok: false, key: 'specs.skills.upload.noName' }
  return { file: file.name, ok: true, name: ofFile, title: skillTitleFromFileName(titleFile(file.name, null)) }
}

/** The file name that gives a title to a skill called `name` inside its file, or (null) after its file. */
function titleFile(fileName: string, name: string | null): string {
  if (name !== null && isSkillFolderFile(fileName)) return `${name}.md`
  const names = skillFileNames(fileName)
  return name !== null && skillNameFrom(names.original) === name ? names.original : names.name
}

/**
 * The body of one uploaded file (its text as read): its title from its first `#` heading (else its file name), and the
 * category chosen for the upload, which the file's own front matter overrides on the server.
 */
export function uploadBody(plan: Extract<UploadPlan, { ok: true }>, text: string, category: SkillCategoryName): CreateProjectDocBody {
  const markdown = skillTextOfFile(text)
  return { kind: 'skill', name: plan.name, title: skillTitleOf(markdown, titleFile(plan.file, plan.name)), category, markdown }
}

/**
 * The words for a failed skill call: the Specs sentence (`specsProblem`), with the skills' own for a taken or locked
 * name, the 200-skill limit, a file over 256 KB, front matter that cannot be read and a writing-rules skill's delete.
 */
export function skillProblem(error: unknown): SpecsProblem {
  const problem = specsProblem(error)
  const code = codeOf(error)
  if (code === 'name_taken') return { ...problem, key: 'specs.skills.errors.nameTaken' }
  if (code === 'name_locked') return { ...problem, key: 'specs.skills.errors.nameLocked' }
  if (code === 'skill_front_matter_invalid') return { key: 'specs.skills.errors.frontMatterInvalid' }
  if (code === 'skill_protected') return { key: 'specs.skills.errors.protected' }
  if (code === 'skill_present') return { key: 'specs.skills.errors.present' }
  if (code === 'skill_up_to_date') return { key: 'specs.skills.errors.upToDate' }
  if (code === 'stale_revision' && !writtenMeanwhile(error)) return { key: 'specs.skills.errors.changed' }
  if (code === 'limit_reached') {
    const limit = detailString(error, 'limit')
    if (limit === 'skills_per_project') return { key: 'specs.skills.errors.tooMany', values: { max: MAX_SKILLS_PER_PROJECT } }
    if (limit === 'document_bytes') return { key: 'specs.skills.errors.tooLarge', values: { max: SKILL_MAX_BYTES / 1024 } }
  }
  return problem
}

/** SSK-4: a copy of a skill of the Skills Library (its source `library/<id>`), or the skill that was published as one. */
export function isLibraryCopy(skill: Pick<SkillSummary, 'source'>): boolean {
  return skill.source?.startsWith(LIBRARY_SKILL_SOURCE_PREFIX) ?? false
}

/** Most places the sentence names; the scan keeps up to 100. */
const PLACES_SHOWN = 10

/** Where the scan of a one-file skill found something: `28 (remote-exec), 31 (…)`; empty when the answer does not say. */
function scanPlaces(error: unknown): string {
  const findings = (error as { details?: { findings?: unknown } } | null)?.details?.findings
  if (!Array.isArray(findings)) return ''
  const places = [...new Set(findings.flatMap((f: { ruleId?: unknown; line?: unknown }) => (typeof f?.ruleId === 'string' && typeof f.line === 'number' ? [`${f.line} (${f.ruleId})`] : [])))]
  return places.slice(0, PLACES_SHOWN).join(', ') + (places.length > PLACES_SHOWN ? ', …' : '')
}

/**
 * SSK-4: the sentence of a refused **Publish to library**: front matter to fix first, a name a skill of the other kind
 * holds, the library's own refusals (a rule of its bundles, the scan, turned off), else the Skills tab's sentences.
 */
export function publishProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'skill_front_matter_invalid') return { key: 'specs.skills.errors.publishFrontMatter' }
  if (code === 'stale_revision') return { key: 'specs.skills.errors.publishChanged' }
  if (code === 'name_taken') {
    const name = detailString(error, 'name') ?? ''
    return { key: detailString(error, 'target') === 'specs_agent' ? 'specs.skills.errors.publishNameTakenSpecs' : 'specs.skills.errors.publishNameTakenCoding', values: { name } }
  }
  if (code === 'bundle_invalid') {
    // one file of text: a secret in it, or the text too large for the library, is what can break a rule
    const rule = detailString(error, 'rule')
    const line = (error as { details?: { line?: unknown } }).details?.line
    if (rule === 'secret' && typeof line === 'number') return { key: 'specs.skills.errors.publishSecretLine', values: { line } }
    return { key: rule === 'secret' ? 'specs.skills.errors.publishSecret' : rule === 'too_large' ? 'specs.skillsLibrary.errors.bundleTooLarge' : 'specs.skillsLibrary.errors.bundleInvalid' }
  }
  if (code === 'scan_blocked') {
    const places = scanPlaces(error)
    return places ? { key: 'specs.skills.errors.publishScan', values: { places } } : { key: 'specs.skillsLibrary.errors.scanBlocked' }
  }
  if (code === 'feature_disabled') return { key: 'specs.skillsLibrary.errors.disabled' }
  return skillProblem(error)
}

/** SSK-4: the sentence of a refused Add from library, Update from source, Merge with mine or Keep mine. */
export function libraryCopyProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'skill_present') return { key: 'specs.skills.errors.presentLibrary' }
  if (code === 'skill_up_to_date') return { key: 'specs.skills.errors.upToDateLibrary' }
  if (code === 'conflict' && reasonOf(error) === 'base_missing') return { key: 'specs.skills.errors.baseMissing' }
  if (code === 'conflict' && reasonOf(error) === 'bundle_mismatch') return { key: 'specs.skills.errors.bundleMismatch', retryable: false }
  if (code === 'feature_disabled') return { key: detailString(error, 'flag') === 'specs.agent_drafting' ? 'specs.skills.errors.agentSuggestionsOff' : 'specs.skills.errors.libraryOff' }
  return skillProblem(error)
}
