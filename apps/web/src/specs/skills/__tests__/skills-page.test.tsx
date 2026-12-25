/**
 * SSK-1 step 4: the Skills tab's list, its New skill and Upload forms and their rules, rendered with
 * `react-dom/server`. The requests, the editor and the Skill tab run against the local stack in
 * `e2e/specs/specs-skills.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError, SKILL_CATEGORIES, SKILL_RULE_ACTIONS, type PlatformErrorCode, type SkillSummary } from '@nexgile/platform-client'
import { SKILL_CATEGORIES as MODEL_CATEGORIES, SKILL_ISSUES as MODEL_ISSUES, SKILL_RULE_ACTIONS as MODEL_RULE_ACTIONS } from '@nexgile/spec-model/skills'
import { en, render, textOf } from '../../__tests__/fixtures'
import { NEW_SKILL_DEFAULTS, NewSkillFields, UPLOAD_MAX_FILES, UploadResults, skillFolderTexts, uploadCounts, uploadRows } from '../SkillDialogs'
import { SkillLists, type SkillListsProps } from '../SkillsPage'
import { checkNewSkill, isLibraryCopy, libraryCopyProblem, newSkillBody, planUpload, publishProblem, rulesInOrder, rulesToWrite, sameRules, SKILL_CATEGORY_KEYS, SKILL_ISSUE_KEYS, SKILL_RULE_KEYS, skillProblem, uploadBody, withTitle } from '../skills-model'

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
    sourceVersion: null,
    newerVersion: null,
    library: null,
    rules: [],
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

  test('SSK-3.1: a copy of a built-in skill has its Built-in badge and can be deleted; a writing-rules copy keeps its own badge', () => {
    const items = [
      skill('plan', { category: 'work_items', source: 'builtin/plan', sourceVersion: 1 }),
      skill('design-writing-rules', { category: 'design', source: 'writing-rules/design', protected: true, sourceVersion: 1 }),
      skill('write-api-errors', { category: 'design' }),
    ]
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null } })))
    const item = (name: string) => new RegExp(`<li[^>]*data-skill="${name}"[\\s\\S]*?</li>`).exec(markup)![0]
    expect(item('plan')).toContain('data-skill-builtin=')
    expect(textOf(item('plan'))).toContain(en('specs.skills.page.builtin'))
    expect(item('plan')).toContain(`title="${en('specs.skills.page.builtinHint')}"`)
    expect(item('plan')).toContain('data-delete-skill=')
    expect(item('design-writing-rules')).not.toContain('data-skill-builtin=')
    expect(item('design-writing-rules')).toContain('data-skill-protected=')
    expect(item('write-api-errors')).not.toContain('data-skill-builtin=')
    // no newer version: no notice
    expect(markup).not.toContain('data-skill-newer=')
  })

  test('SSK-3.1: a newer version shows a notice; an Editor has Update and Keep mine, named for the skill; a Viewer reads the notice only', () => {
    const items = [
      skill('plan', { category: 'work_items', title: 'Plan', source: 'builtin/plan', sourceVersion: 1, newerVersion: 2 }),
      skill('design-writing-rules', { category: 'design', title: 'Design writing rules', source: 'writing-rules/design', protected: true, sourceVersion: 1, newerVersion: 3 }),
    ]
    const handlers = { onUpdate: () => {}, onKeep: () => {} }
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null }, ...handlers })))
    const plan = /<li[^>]*data-skill="plan"[\s\S]*?<\/li>/.exec(markup)![0]
    expect(plan).toContain('data-skill-newer="2"')
    expect(textOf(plan)).toContain(en('specs.skills.page.newerVersion', { version: 2 }))
    expect(plan).toContain('data-skill-update=')
    expect(plan).toContain('data-skill-keep=')
    // each button's name holds its visible words and the skill's title
    const updateLabel = en('specs.skills.page.updateOf', { title: 'Plan' })
    const keepLabel = en('specs.skills.page.keepMineOf', { title: 'Plan' })
    expect(plan).toContain(`aria-label="${updateLabel}"`)
    expect(plan).toContain(`aria-label="${keepLabel}"`)
    expect(updateLabel).toContain(en('specs.skills.page.update'))
    expect(keepLabel).toContain(en('specs.skills.page.keepMine'))
    // a writing-rules copy gets the notice too
    expect(markup).toContain('data-skill-newer="3"')
    const viewer = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null }, mayCreate: false, mayEdit: false, ...handlers })))
    expect(viewer).toContain('data-skill-newer="2"')
    expect(viewer).not.toContain('data-skill-update=')
    expect(viewer).not.toContain('data-skill-keep=')
  })

  test('SSK-3.1: while Keep mine runs both buttons of that skill are disabled; its refusal shows under it', () => {
    const items = [
      skill('plan', { category: 'work_items', source: 'builtin/plan', sourceVersion: 1, newerVersion: 2 }),
      skill('review', { category: 'work_items', source: 'builtin/review', sourceVersion: 1, newerVersion: 2 }),
    ]
    const [plan, review] = items
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null }, onUpdate: () => {}, onKeep: () => {}, keeping: plan!.id, keepProblem: { skillId: review!.id, problem: skillProblem(new PlatformApiError({ status: 503, code: 'unavailable', message: 'x' })) } })))
    const planItem = /<li[^>]*data-skill="plan"[\s\S]*?<\/li>/.exec(markup)![0]
    const reviewItem = /<li[^>]*data-skill="review"[\s\S]*?<\/li>/.exec(markup)![0]
    expect(planItem).toMatch(/<button[^>]*disabled=""[^>]*data-skill-update=""/)
    expect(planItem).toMatch(/<button[^>]*disabled=""[^>]*data-skill-keep=""/)
    expect(reviewItem).not.toMatch(/<button[^>]*disabled=""[^>]*data-skill-keep=""/)
    expect(textOf(reviewItem)).toContain(en('specs.project.errors.unavailable'))
    expect(textOf(planItem)).not.toContain(en('specs.project.errors.unavailable'))
  })

  test('SSK-3.1: Add built-in skill sits with New skill and Upload, for people who may create; disabled at 200 skills', () => {
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items: [skill('a')], error: null }, onAddBuiltin: () => {} })))
    expect(markup).toContain('data-add-builtin-open=')
    expect(textOf(markup)).toContain(en('specs.skills.page.addBuiltin'))
    // on an empty list too
    expect(render(createElement(SkillLists, props({ onAddBuiltin: () => {} })))).toContain('data-add-builtin-open=')
    expect(render(createElement(SkillLists, props({ state: { status: 'ready', items: [skill('b')], error: null }, onAddBuiltin: () => {}, mayCreate: false, mayEdit: false })))).not.toContain('data-add-builtin-open=')
    const full = Array.from({ length: 200 }, (_, i) => skill(`full-${i}`))
    expect(render(createElement(SkillLists, props({ state: { status: 'ready', items: full, error: null }, onAddBuiltin: () => {} })))).toMatch(/<button[^>]*disabled=""[^>]*data-add-builtin-open=""/)
  })

  test('SSK-4: a copy of a library skill has its Library badge and a link to the library page; a newer version offers Update from source, Merge with mine and Keep mine', () => {
    const skillId = '01a2273d-97a2-7000-9e62-0000000000b1'
    const items = [
      skill('api-errors', { category: 'design', title: 'API errors', source: `library/${skillId}`, sourceVersion: 1, newerVersion: 3, library: { skillId, name: 'api-errors', state: 'active' } }),
      skill('plan', { category: 'work_items', title: 'Plan', source: 'builtin/plan', sourceVersion: 1, newerVersion: 2 }),
    ]
    const handlers = { onUpdate: () => {}, onKeep: () => {}, onMerge: () => {}, onPublish: () => {}, libraryOn: true }
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null }, ...handlers })))
    const copy = /<li[^>]*data-skill="api-errors"[\s\S]*?<\/li>/.exec(markup)![0]
    expect(copy).toContain('data-skill-library=')
    expect(copy).not.toContain('data-skill-builtin=')
    expect(copy).toContain(`title="${en('specs.skills.page.libraryHint')}"`)
    expect(copy).toContain(`href="/o/acme-dev/specs/skills-library/${skillId}"`)
    expect(textOf(copy)).toContain(en('specs.skills.page.libraryLink', { name: 'api-errors' }))
    expect(textOf(copy)).toContain(en('specs.skills.page.newerLibraryVersion', { version: 3 }))
    expect(copy).toContain(`aria-label="${en('specs.skills.page.updateFromSourceOf', { title: 'API errors' })}"`)
    expect(copy).toContain(`aria-label="${en('specs.skills.page.mergeWithMineOf', { title: 'API errors' }).replaceAll("'", '&#x27;')}"`)
    expect(copy).toContain('data-skill-keep=')
    expect(copy).toContain(`aria-label="${en('specs.skills.page.publishOf', { title: 'API errors' })}"`)
    // a built-in copy has no Merge with mine, and its own words
    const plan = /<li[^>]*data-skill="plan"[\s\S]*?<\/li>/.exec(markup)![0]
    expect(plan).not.toContain('data-skill-merge=')
    expect(textOf(plan)).toContain(en('specs.skills.page.update'))
    expect(textOf(plan)).not.toContain(en('specs.skills.page.updateFromSource'))
    // a deprecated library skill says so
    const deprecated = render(createElement(SkillLists, props({ state: { status: 'ready', items: [skill('x', { source: `library/${skillId}`, sourceVersion: 1, library: { skillId, name: 'x', state: 'deprecated' } })], error: null }, ...handlers })))
    expect(textOf(deprecated)).toContain(en('specs.skills.page.libraryDeprecated'))
    expect(isLibraryCopy({ source: `library/${skillId}` })).toBe(true)
    expect(isLibraryCopy({ source: 'builtin/plan' })).toBe(false)
    expect(isLibraryCopy({ source: null })).toBe(false)
  })

  test('SSK-4: Publish and Add from library while the library is on, for people who may edit and create; a Viewer reads the notice only', () => {
    const skillId = '01a2273d-97a2-7000-9e62-0000000000b1'
    const items = [skill('api-errors', { source: `library/${skillId}`, sourceVersion: 1, newerVersion: 2, library: { skillId, name: 'api-errors', state: 'active' } })]
    const handlers = { onUpdate: () => {}, onKeep: () => {}, onMerge: () => {}, onPublish: () => {}, onAddFromLibrary: () => {} }
    const on = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null }, ...handlers, libraryOn: true })))
    expect(on).toContain('data-publish-skill=')
    expect(on).toContain('data-add-library-open=')
    expect(textOf(on)).toContain(en('specs.skills.page.addFromLibrary'))
    const off = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null }, ...handlers, libraryOn: false })))
    expect(off).not.toContain('data-publish-skill=')
    expect(off).not.toContain('data-add-library-open=')
    const viewer = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null }, ...handlers, libraryOn: true, mayCreate: false, mayEdit: false })))
    expect(viewer).toContain('data-skill-newer="2"')
    for (const attr of ['data-publish-skill=', 'data-add-library-open=', 'data-skill-merge=', 'data-skill-update=', 'data-skill-keep=']) expect(viewer).not.toContain(attr)
  })

  test('SSK-4: the sentences of a refused publish and of a library copy\'s actions', () => {
    const err = (status: number, code: PlatformErrorCode, details?: Record<string, unknown>) => new PlatformApiError({ status, code, message: 'x', ...(details ? { details } : {}) })
    expect(publishProblem(err(422, 'skill_front_matter_invalid', { issues: ['description_required'] })).key).toBe('specs.skills.errors.publishFrontMatter')
    expect(publishProblem(err(409, 'name_taken', { name: 'notes', target: 'coding_agent' }))).toEqual({ key: 'specs.skills.errors.publishNameTakenCoding', values: { name: 'notes' } })
    expect(publishProblem(err(409, 'name_taken', { name: 'notes', target: 'specs_agent' })).key).toBe('specs.skills.errors.publishNameTakenSpecs')
    expect(publishProblem(err(422, 'bundle_invalid', { rule: 'secret', file: 'SKILL.md' })).key).toBe('specs.skills.errors.publishSecret')
    expect(publishProblem(err(422, 'bundle_invalid', { rule: 'too_large' })).key).toBe('specs.skillsLibrary.errors.bundleTooLarge')
    expect(publishProblem(err(422, 'scan_blocked')).key).toBe('specs.skillsLibrary.errors.scanBlocked')
    // where it was found, each place once: the dialog has no report to look at
    expect(publishProblem(err(422, 'scan_blocked', { findings: [{ ruleId: 'remote-exec', file: 'SKILL.md', line: 28 }, { ruleId: 'remote-exec', file: 'SKILL.md', line: 28 }, { ruleId: 'secret-read', file: 'SKILL.md', line: 31 }] }))).toEqual({ key: 'specs.skills.errors.publishScan', values: { places: '28 (remote-exec), 31 (secret-read)' } })
    expect(publishProblem(err(422, 'bundle_invalid', { rule: 'secret', file: 'SKILL.md', line: 12 }))).toEqual({ key: 'specs.skills.errors.publishSecretLine', values: { line: 12 } })
    expect(publishProblem(err(403, 'feature_disabled', { flag: 'specs.skills_library' })).key).toBe('specs.skillsLibrary.errors.disabled')
    expect(libraryCopyProblem(err(409, 'skill_present')).key).toBe('specs.skills.errors.presentLibrary')
    expect(libraryCopyProblem(err(409, 'skill_up_to_date')).key).toBe('specs.skills.errors.upToDateLibrary')
    expect(libraryCopyProblem(err(409, 'conflict', { reason: 'base_missing' })).key).toBe('specs.skills.errors.baseMissing')
    expect(libraryCopyProblem(err(403, 'feature_disabled', { flag: 'specs.agent_drafting' })).key).toBe('specs.skills.errors.agentSuggestionsOff')
    expect(libraryCopyProblem(err(403, 'feature_disabled', { flag: 'specs.skills_library' })).key).toBe('specs.skills.errors.libraryOff')
    expect(libraryCopyProblem(err(409, 'stale_revision')).key).toBe('specs.skills.errors.changed')
    for (const key of ['specs.skills.errors.publishFrontMatter', 'specs.skills.errors.publishNameTakenCoding', 'specs.skills.errors.publishSecret', 'specs.skills.errors.presentLibrary', 'specs.skills.errors.baseMissing', 'specs.skills.errors.agentSuggestionsOff', 'specs.skills.errors.libraryOff']) expect(en(key)).not.toBe(key)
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

describe('SSK-2.2: writing rules', () => {
  test('every kind of writing has its words, in the order of the model; every issue of the model has its words', () => {
    expect([...SKILL_RULE_ACTIONS]).toEqual([...MODEL_RULE_ACTIONS])
    expect(Object.keys(SKILL_RULE_KEYS)).toEqual([...SKILL_RULE_ACTIONS])
    for (const action of SKILL_RULE_ACTIONS) {
      expect(en(SKILL_RULE_KEYS[action].label)).not.toBe(SKILL_RULE_KEYS[action].label)
      expect(en(SKILL_RULE_KEYS[action].hint)).not.toBe(SKILL_RULE_KEYS[action].hint)
    }
    expect(Object.keys(SKILL_ISSUE_KEYS).sort()).toEqual([...MODEL_ISSUES].sort())
  })

  test('the dialog writes the chosen kinds in the model order, and knows an unchanged choice', () => {
    expect(rulesInOrder(['work_items.write', 'requirements.write', 'nonsense'])).toEqual(['requirements.write', 'work_items.write'])
    expect(rulesInOrder([])).toEqual([])
    expect(sameRules(['design.write', 'requirements.write'], ['requirements.write', 'design.write'])).toBe(true)
    expect(sameRules(['design.write'], [])).toBe(false)
    expect(sameRules([], [])).toBe(true)
    // Save writes a changed choice, and an unchanged one when the line also names unknown words (they go)
    expect(rulesToWrite(['design.write'], ['design.write'], undefined)).toBe(false)
    expect(rulesToWrite(['design.write'], ['design.write'], [])).toBe(false)
    expect(rulesToWrite(['design.write', 'tests.write'], ['design.write'], undefined)).toBe(true)
    expect(rulesToWrite(['design.write'], ['design.write'], ['made.up'])).toBe(true)
    expect(rulesToWrite([], [], ['made.up'])).toBe(true)
  })

  test('a skill tied to kinds of writing says which on the Skills tab; one that names an unknown kind says so', () => {
    const items = [
      skill('requirements-writing-rules', { category: 'requirements', source: 'writing-rules/requirements', protected: true, rules: ['requirements.write'] }),
      skill('house-style', { category: 'general', rules: ['requirements.write', 'design.write'] }),
      skill('odd-rules', { category: 'general', issues: ['rules_unknown'] }),
    ]
    const markup = render(createElement(SkillLists, props({ state: { status: 'ready', items, error: null } })))
    const text = textOf(markup)
    expect(text).toContain(en('specs.skills.page.rulesFor', { kinds: 'Requirements' }))
    expect(text).toContain(en('specs.skills.page.rulesFor', { kinds: 'Requirements and Designs' }))
    expect(markup).toContain('data-skill-rules="requirements.write design.write"')
    expect(text).toContain(en('specs.skills.issues.rulesUnknown'))
    // a skill tied to nothing says nothing of rules
    const odd = markup.slice(markup.indexOf('data-skill="odd-rules"'), markup.indexOf('</li>', markup.indexOf('data-skill="odd-rules"')))
    expect(odd).toContain('data-skill-issues="rules_unknown"')
    expect(odd).not.toContain('data-skill-rules=')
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
    expect(check({ title: 'x'.repeat(201) })).toEqual(['title:specs.productDocs.new.titleTooLong'])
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

  test('SKILL.md files have the names inside them: two of them are two skills', async () => {
    const skill = (name: string, body: string) => new File([`---\nname: ${name}\ndescription: "What it is for."\n---\n\n${body}\n`], 'SKILL.md')
    const files = [skill('release-notes', '# Notes of a release'), skill('money-rules', 'No heading'), new File(['# No front matter'], 'SKILL.md'), fileOf('triage.md', 10)]
    const texts = await skillFolderTexts(files)
    expect(texts.map((text) => text === undefined)).toEqual([false, false, false, true])
    const plans = uploadRows(files, texts).map((row) => row.plan)
    expect(plans.map((plan) => (plan.ok ? [plan.name, plan.title] : null))).toEqual([['release-notes', 'Release notes'], ['money-rules', 'Money rules'], ['skill', 'SKILL'], ['triage', 'Triage']])
    expect(plans.map((plan, i) => (plan.ok ? uploadBody(plan, texts[i] ?? '', 'general').title : null))).toEqual(['Notes of a release', 'Money rules', 'No front matter', 'Triage'])
    // a name inside that no skill can have leaves the one of the file
    expect(planUpload({ name: 'Skill.MD', size: 10 }, '---\nname: 日本語\n---\n')).toMatchObject({ ok: true, name: 'skill' })
    // a file name in Chinese gives no name: the front matter's counts, and the title stays the file's
    const chinese = [new File(['---\nname: price-check\n---\n金额用分计算。'], '价格检查.md'), new File(['金额用分计算。'], '价格检查.md')]
    const rows = uploadRows(chinese, await skillFolderTexts(chinese))
    expect(rows.map((row) => row.plan)).toEqual([
      { file: '价格检查.md', ok: true, name: 'price-check', title: '价格检查' },
      { file: '价格检查.md', ok: false, key: 'specs.skills.upload.noName' },
    ])
    // the name inside any other file changes nothing
    expect(planUpload({ name: 'triage.md', size: 10 }, '---\nname: other\n---\n')).toMatchObject({ ok: true, name: 'triage' })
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

  test('the summary counts the files an upload that stopped did not send as not uploaded', () => {
    const rows = uploadRows([fileOf('a.md', 1), fileOf('b.md', 1), fileOf('c.md', 1), fileOf('d.pdf', 1)])
    // before the upload: nothing is counted as not uploaded but the refused file
    expect(uploadCounts(rows)).toEqual({ created: 0, failed: 1 })
    // the project became full at the second file: the upload stopped, and the third was never sent
    const stopped = [{ ...rows[0]!, state: 'created' as const }, { ...rows[1]!, state: 'failed' as const, problem: skillProblem(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'skills_per_project', max: 200 } })) }, rows[2]!, rows[3]!]
    expect(uploadCounts(stopped)).toEqual({ created: 1, failed: 3 })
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
    // SSK-3.1: present already, up to date (or kept), changed meanwhile
    expect(skillProblem(error(409, 'skill_present'))).toEqual({ key: 'specs.skills.errors.present' })
    expect(skillProblem(error(409, 'skill_up_to_date'))).toEqual({ key: 'specs.skills.errors.upToDate' })
    expect(skillProblem(error(409, 'stale_revision'))).toEqual({ key: 'specs.skills.errors.changed' })
    for (const key of ['specs.skills.errors.present', 'specs.skills.errors.upToDate', 'specs.skills.errors.changed']) expect(en(key)).not.toBe(key)
    // the others are the Specs sentences
    expect(skillProblem(error(403, 'forbidden'))).toMatchObject({ key: 'specs.project.errors.forbidden', notAllowed: true })
    expect(skillProblem(error(429, 'rate_limited'))).toMatchObject({ key: 'specs.project.errors.rateLimited', retryable: true })
    for (const key of ['specs.skills.errors.nameTaken', 'specs.skills.errors.nameLocked', 'specs.skills.errors.frontMatterInvalid']) expect(en(key)).not.toBe(key)
    expect(en('specs.skills.errors.tooMany', { max: 200 })).toContain('200')
  })
})
