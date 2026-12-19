/**
 * SSK-1 step 4: the Skills tab's list, its New skill and Upload forms and their rules, rendered with
 * `react-dom/server`. The requests, the editor and the Skill tab run against the local stack in
 * `e2e/specs/specs-skills.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, SKILL_CATEGORIES, type PlatformErrorCode, type SkillSummary } from '@nexgile/platform-client'
import { SKILL_CATEGORIES as MODEL_CATEGORIES } from '@nexgile/spec-model/skills'
import { en, render, textOf } from '../../__tests__/fixtures'
import { NEW_SKILL_DEFAULTS, NewSkillFields, UPLOAD_MAX_FILES, UploadResults, uploadRows } from '../SkillDialogs'
import { SkillLists, type SkillListsProps } from '../SkillsPage'
import { checkNewSkill, newSkillBody, planUpload, SKILL_CATEGORY_KEYS, SKILL_ISSUE_KEYS, skillProblem, uploadBody, withTitle } from '../skills-model'

let n = 0
function skill(name: string, over: Partial<SkillSummary> = {}): SkillSummary {
  n++
  return {
    id: `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`,
    projectId: '01a2273d-97a2-7000-9e62-0000000000a1',
    name,
    title: name.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' '),
    description: `Use when ${name}.`,
    category: 'general',
    issues: [],
    source: null,
    protected: false,
    revision: 1,
    sizeBytes: 400,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...over,
  }
}

const props = (over: Partial<SkillListsProps>): SkillListsProps => ({
  orgSlug: 'acme-dev',
  projectKey: 'NEX',
  state: { status: 'ready', items: [], error: null },
  now: Date.parse('2026-12-02T10:00:00.000Z'),
  mayCreate: true,
  mayEdit: true,
  onNew: () => {},
  onUpload: () => {},
  onRename: () => {},
  onDelete: () => {},
  onRetry: () => {},
  ...over,
})

const fileOf = (name: string, size: number) => ({ name, size }) as File

describe('the Skills tab', () => {
  test('every category has its words, in the order of the model', () => {
    expect([...SKILL_CATEGORIES]).toEqual([...MODEL_CATEGORIES])
    for (const category of SKILL_CATEGORIES) {
      expect(en(SKILL_CATEGORY_KEYS[category].label)).not.toBe(SKILL_CATEGORY_KEYS[category].label)
      expect(en(SKILL_CATEGORY_KEYS[category].hint)).not.toBe(SKILL_CATEGORY_KEYS[category].hint)
    }
    for (const key of Object.values(SKILL_ISSUE_KEYS)) expect(en(key)).not.toBe(key)
  })

  test('none yet: New skill and Upload for people who may create; a read-only sentence for the others', () => {
    const markup = render(createElement(SkillLists, props({})))
    expect(textOf(markup)).toContain(en('specs.skills.page.emptyTitle'))
    expect(markup).toContain('data-new-skill=')
    expect(markup).toContain('data-upload-skills-open=')
    const reader = render(createElement(SkillLists, props({ mayCreate: false, mayEdit: false })))
    expect(reader).not.toContain('data-new-skill=')
    expect(reader).not.toContain('data-upload-skills-open=')
    expect(textOf(reader)).toContain(en('specs.skills.page.emptyReadOnly'))
  })

  test('grouped by category in the model order, each skill with its file, description, issues and a link to its page', () => {
    const items = [
      skill('write-api-errors', { category: 'design', title: 'Write API errors' }),
      skill('triage', { category: 'feedback', description: null, issues: ['description_required'] }),
      skill('house-style', { category: 'general', issues: ['category_unknown'] }),
    ]
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null } })))
    const text = textOf(markup)
    expect(markup.indexOf('data-skill-category-section="general"')).toBeLessThan(markup.indexOf('data-skill-category-section="design"'))
    expect(markup.indexOf('data-skill-category-section="design"')).toBeLessThan(markup.indexOf('data-skill-category-section="feedback"'))
    // a category without skills is not shown
    expect(markup).not.toContain('data-skill-category-section="tests"')
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/skills/write-api-errors"')
    expect(text).toContain('.nexgile/skills/write-api-errors/SKILL.md')
    expect(text).toContain('Use when write-api-errors.')
    expect(text).toContain(en('specs.skills.page.noDescription'))
    expect(text).toContain(en('specs.skills.issues.descriptionRequired'))
    expect(text).toContain(en('specs.skills.issues.categoryUnknown'))
    expect(text).toContain(en('specs.skills.page.count', { count: 3, shown: '3', max: '200' }))
    // Rename and Delete name their skill for a screen reader
    expect(markup).toContain(`aria-label="${en('specs.skills.page.renameOf', { title: 'Write API errors' })}"`)
    expect(markup).toContain(`aria-label="${en('specs.skills.page.deleteOf', { title: 'Write API errors' })}"`)
  })

  test('a Commenter or Viewer sees the list without New skill, Upload, Rename or Delete', () => {
    const items = [skill('write-api-errors', { category: 'design' })]
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null }, mayCreate: false, mayEdit: false })))
    expect(markup).toContain('data-skill="write-api-errors"')
    for (const marker of ['data-new-skill=', 'data-upload-skills-open=', 'data-rename-skill=', 'data-delete-skill=']) expect(markup).not.toContain(marker)
  })

  test('SSK-2: a writing-rules skill has its badge and no Delete; an Editor reads why, a Viewer sees the badge only', () => {
    const items = [
      skill('requirements-writing-rules', { category: 'requirements', source: 'writing-rules/requirements', protected: true }),
      skill('write-api-errors', { category: 'design' }),
    ]
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null } })))
    const rulesItem = /<li[^>]*data-skill="requirements-writing-rules"[\s\S]*?<\/li>/.exec(markup)![0]
    const ownItem = /<li[^>]*data-skill="write-api-errors"[\s\S]*?<\/li>/.exec(markup)![0]
    expect(textOf(rulesItem)).toContain(en('specs.skills.page.writingRules'))
    expect(textOf(rulesItem)).toContain(en('specs.skills.page.protectedHint'))
    // renamed and edited like any skill, but never deleted
    expect(rulesItem).toContain('data-rename-skill=')
    expect(rulesItem).not.toContain('data-delete-skill=')
    expect(ownItem).toContain('data-delete-skill=')
    expect(ownItem).not.toContain('data-skill-protected=')
    const viewer = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null }, mayCreate: false, mayEdit: false })))
    expect(viewer).toContain('data-skill-protected=')
    expect(viewer).not.toContain('data-skill-protected-hint=')
    for (const key of ['specs.skills.page.writingRules', 'specs.skills.page.protectedHint', 'specs.skills.errors.protected']) expect(en(key)).not.toBe(key)
  })

  test('at 200 skills New skill and Upload are disabled and the page says why', () => {
    const items = Array.from({ length: 200 }, (_, i) => skill(`skill-${i}`))
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null } })))
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*data-new-skill=""/)
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*data-upload-skills-open=""/)
    expect(textOf(markup)).toContain(en('specs.skills.page.full', { max: 200 }))
  })

  test('the list cannot be read: the Specs sentence with Retry; a quiet read that failed keeps the list', () => {
    const down = new PlatformApiError({ status: 503, code: 'unavailable', message: 'down' })
    const failed = render(createElement(SkillLists, props({ state: { status: 'error', error: down } })))
    expect(textOf(failed)).toContain(en('specs.project.errors.unavailable'))
    expect(failed).toContain('<button')
    const kept = render(createElement(SkillLists, props({ state: { status: 'ready', items: [skill('a')], error: down } })))
    expect(kept).toContain('data-skill="a"')
    expect(textOf(kept)).toContain(en('specs.project.errors.unavailable'))
    expect(textOf(render(createElement(SkillLists, props({ state: { status: 'loading' } }))))).toContain(en('specs.skills.page.loading'))
  })
})

describe('New skill', () => {
  test('the name follows the title until the person types one', () => {
    let values = withTitle(NEW_SKILL_DEFAULTS, 'Write API errors')
    expect(values.name).toBe('write-api-errors')
    values = withTitle(values, 'Écrire les erreurs d’API 🚀')
    expect(values.name).toBe('ecrire-les-erreurs-d-api')
    values = withTitle({ ...values, name: 'mine', nameTouched: true }, 'Other')
    expect(values.name).toBe('mine')
    // a title of only emoji or another script gives no name: the person types one
    expect(withTitle(NEW_SKILL_DEFAULTS, '🚀🚀').name).toBe('')
    expect(withTitle(NEW_SKILL_DEFAULTS, '日本語のスキル').name).toBe('')
  })

  test('what the form lacks: a title of one line up to 200, a name of the project-document rule, a description up to 1,024 characters', () => {
    const check = (over: Partial<{ title: string; name: string; description: string }>) => checkNewSkill({ title: 'Write API errors', name: 'write-api-errors', description: '', ...over }).map((f) => `${f.field}:${f.key}`)
    expect(check({})).toEqual([])
    expect(check({ title: '  ' })).toEqual(['title:specs.productDocs.new.titleRequired'])
    expect(check({ title: 'x'.repeat(201) })).toEqual(['title:specs.productDocs.new.titleRule'])
    expect(check({ title: 'two\nlines' })).toEqual(['title:specs.productDocs.new.titleRule'])
    expect(check({ name: '' })).toEqual(['name:specs.productDocs.new.nameRequired'])
    for (const bad of ['Write', '../x', '-x', 'x.md', 'a/b', 'a'.repeat(65), 'two words']) expect(check({ name: bad })).toEqual(['name:specs.productDocs.new.nameRule'])
    expect(check({ name: 'a'.repeat(64) })).toEqual([])
    // characters, not UTF-16 units: 1,024 emoji fit
    expect(check({ description: '🚀'.repeat(1024) })).toEqual([])
    expect(check({ description: 'x'.repeat(1025) })).toEqual(['description:specs.skills.new.descriptionTooLong'])
  })

  test('the body: trimmed title, the chosen category, the description on one line and only when given', () => {
    expect(newSkillBody({ title: '  Write API errors ', name: 'write-api-errors', nameTouched: false, category: 'design', description: '' })).toEqual({ kind: 'skill', name: 'write-api-errors', title: 'Write API errors', category: 'design' })
    expect(newSkillBody({ title: 'T', name: 't', nameTouched: false, category: 'tests', description: ' Use when\n writing  tests. ' })).toEqual({ kind: 'skill', name: 't', title: 'T', category: 'tests', description: 'Use when writing tests.' })
  })

  test('the fields: title, name with its folder, category with its hint, description with its count; errors under their field', () => {
    const markup = render(createElement(NewSkillFields, { values: { ...NEW_SKILL_DEFAULTS, title: 'Write API errors', name: 'write-api-errors', category: 'design', description: 'abc' }, onChange: () => {}, errors: { name: en('specs.skills.errors.nameTaken') }, busy: false }))
    const text = textOf(markup)
    expect(text).toContain(en('specs.skills.new.nameHint', { file: '.nexgile/skills/write-api-errors/SKILL.md' }))
    expect(text).toContain(en('specs.skills.category.designHint'))
    expect(text).toContain(en('specs.skills.fields.descriptionCount', { count: 3, chars: '3', max: '1,024' }))
    expect(text).toContain(en('specs.skills.errors.nameTaken'))
    expect(markup).toContain('aria-invalid="true"')
    for (const category of SKILL_CATEGORIES) expect(markup).toContain(`value="${category}"`)
  })
})

describe('Upload skills', () => {
  test('each file: .md or .txt, at most 256 KB, named after the file', () => {
    expect(planUpload(fileOf('Write API errors.md', 10))).toEqual({ file: 'Write API errors.md', ok: true, name: 'write-api-errors', title: 'Write API errors' })
    expect(planUpload(fileOf('review_checklist.TXT', 10))).toMatchObject({ ok: true, name: 'review-checklist' })
    expect(planUpload(fileOf('SKILL.md', 10))).toMatchObject({ ok: true, name: 'skill' })
    expect(planUpload(fileOf('notes.pdf', 10))).toMatchObject({ ok: false, key: 'specs.skills.upload.wrongType' })
    expect(planUpload(fileOf('.md', 10))).toMatchObject({ ok: false, key: 'specs.skills.upload.wrongType' })
    expect(planUpload(fileOf('big.md', 256 * 1024 + 1))).toMatchObject({ ok: false, key: 'specs.skills.upload.tooLarge', values: { max: 256 } })
    expect(planUpload(fileOf('big.md', 256 * 1024))).toMatchObject({ ok: true })
    expect(planUpload(fileOf('🚀.md', 10))).toMatchObject({ ok: false, key: 'specs.skills.upload.noName' })
  })

  test('the body of an uploaded file carries its text and the chosen category', () => {
    const plan = planUpload(fileOf('triage.md', 10))
    if (!plan.ok) throw new Error('planned')
    expect(uploadBody(plan, '# Triage of feedback\n', 'feedback')).toEqual({ kind: 'skill', name: 'triage', title: 'Triage of feedback', category: 'feedback', markdown: '# Triage of feedback\n' })
    expect(uploadBody(plan, 'No heading', 'tests')).toMatchObject({ title: 'Triage', category: 'tests' })
  })

  test(`files beyond ${UPLOAD_MAX_FILES} are not sent; refused files say why before any request`, () => {
    const files = [fileOf('a.pdf', 1), ...Array.from({ length: UPLOAD_MAX_FILES + 2 }, (_, i) => fileOf(`s${i}.md`, 1))]
    const rows = uploadRows(files)
    expect(rows[0]!.state).toBe('refused')
    expect(rows.filter((r) => r.state === 'waiting')).toHaveLength(UPLOAD_MAX_FILES - 1)
    expect(rows.filter((r) => r.state === 'skipped')).toHaveLength(3)
    const markup = render(createElement(UploadResults, { rows, skillHref: (name: string) => `/x/${name}` }))
    const text = textOf(markup)
    expect(text).toContain(en('specs.skills.upload.wrongType'))
    expect(text).toContain(en('specs.skills.upload.tooManyFiles', { max: UPLOAD_MAX_FILES }))
    expect(text).toContain(en('specs.skills.upload.becomes', { file: '.nexgile/skills/s1/SKILL.md' }))
  })

  test('each file says what became of it: created with a link, or the reason it failed', () => {
    const plan = planUpload(fileOf('triage.md', 10))
    const created = { ...skill('triage'), kind: 'skill', promptChars: 0, frontMatter: { inclusion: 'manual', fileMatchPattern: null, description: null, name: null, complex: false }, lock: 'none', design: null } as never
    const rows = [
      { plan, file: null, state: 'created' as const, created },
      { plan: planUpload(fileOf('dup.md', 10)), file: null, state: 'failed' as const, problem: skillProblem(new PlatformApiError({ status: 409, code: 'name_taken', message: 'x', details: { name: 'dup' } })) },
    ]
    const markup = render(createElement(UploadResults, { rows, skillHref: (name: string) => `/o/acme-dev/specs/NEX/skills/${name}` }))
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/skills/triage"')
    expect(textOf(markup)).toContain(en('specs.skills.errors.nameTaken'))
  })
})

describe('the words of a failed skill call', () => {
  const error = (status: number, code: PlatformErrorCode, details?: Record<string, unknown>) => new PlatformApiError({ status, code, message: 'x', ...(details ? { details } : {}) })
  test('the skills’ own sentences for a taken or locked name, the limits and unreadable front matter', () => {
    expect(skillProblem(error(409, 'name_taken', { name: 'x' }))).toMatchObject({ key: 'specs.skills.errors.nameTaken', field: 'name' })
    expect(skillProblem(error(409, 'name_locked'))).toMatchObject({ key: 'specs.skills.errors.nameLocked', field: 'name' })
    expect(skillProblem(error(422, 'limit_reached', { limit: 'skills_per_project', max: 200 }))).toEqual({ key: 'specs.skills.errors.tooMany', values: { max: 200 } })
    expect(skillProblem(error(422, 'limit_reached', { limit: 'document_bytes', max: 262144 }))).toEqual({ key: 'specs.skills.errors.tooLarge', values: { max: 256 } })
    expect(skillProblem(error(422, 'skill_front_matter_invalid'))).toEqual({ key: 'specs.skills.errors.frontMatterInvalid' })
    expect(skillProblem(error(409, 'skill_protected', { source: 'writing-rules/design' }))).toEqual({ key: 'specs.skills.errors.protected' })
    // the others are the Specs sentences
    expect(skillProblem(error(403, 'forbidden'))).toMatchObject({ key: 'specs.project.errors.forbidden', notAllowed: true })
    expect(skillProblem(error(429, 'rate_limited'))).toMatchObject({ key: 'specs.project.errors.rateLimited', retryable: true })
    for (const key of ['specs.skills.errors.nameTaken', 'specs.skills.errors.nameLocked', 'specs.skills.errors.frontMatterInvalid']) expect(en(key)).not.toBe(key)
    expect(en('specs.skills.errors.tooMany', { max: 200 })).toContain('200')
  })
})
