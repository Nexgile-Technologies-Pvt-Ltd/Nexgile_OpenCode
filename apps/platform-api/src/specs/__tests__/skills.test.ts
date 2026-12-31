/**
 * SSK-1 step 3 without a database: the client's lists and limits equal the spec model's, the list's summary of a
 * skill (front matter fields and issues, never the body), and the text a new or uploaded skill starts with.
 */
import { describe, expect, test } from 'bun:test'
import type { SpecDocumentRow } from '@nexgile/db'
import { MAX_SKILLS_PER_PROJECT, SKILL_CATEGORIES, SKILL_DESCRIPTION_MAX_CHARS, SKILL_ISSUES, SKILL_MAX_BYTES, SKILL_RULE_ACTIONS, SkillSummary } from '@nexgile/platform-client'
import * as model from '@nexgile/spec-model/skills'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { WRITING_RULES } from '@nexgile/spec-model/skills/writing-rules'
import { ApiError } from '../../http/errors.ts'
import { skillMarkdownOf, type ProjectDocRow } from '../project-docs.ts'
import { copyNames, useCatalogueForTests } from '../builtin-skills.ts'
import type { LibraryCopyInfo } from '../library-skills.ts'
import { skillSummary } from '../skills.ts'

describe('one list everywhere', () => {
  test('the categories, issues and limits of the client equal the spec model', () => {
    expect([...SKILL_CATEGORIES]).toEqual([...model.SKILL_CATEGORIES])
    expect([...SKILL_ISSUES]).toEqual([...model.SKILL_ISSUES])
    expect([...SKILL_RULE_ACTIONS]).toEqual([...model.SKILL_RULE_ACTIONS])
    expect(SKILL_DESCRIPTION_MAX_CHARS).toBe(model.MAX_SKILL_DESCRIPTION_CHARS)
    expect(MAX_SKILLS_PER_PROJECT).toBe(model.MAX_SKILLS_PER_PROJECT)
    expect(SKILL_MAX_BYTES).toBe(model.MAX_SKILL_BYTES)
  })
})

const at = new Date('2026-12-18T10:00:00.000Z')
function row(markdown: string, over: Partial<ProjectDocRow> = {}): ProjectDocRow {
  return {
    id: '01a2273d-97a2-7000-9e62-918f72541c91',
    orgId: '01a2273d-97a2-7000-9e62-918f72541c92',
    projectId: '01a2273d-97a2-7000-9e62-918f72541c90',
    specId: null,
    kind: 'skill',
    name: 'write-api-errors',
    formerNames: [],
    title: 'Write API errors',
    markdown,
    markdownSha256: '0'.repeat(64),
    sizeBytes: Buffer.byteLength(markdown),
    revision: 3,
    lock: 'none',
    deletedAt: null,
    createdAt: at,
    updatedAt: at,
    designScope: null,
    exportPath: null,
    repositoryId: null,
    skillSource: null,
    skillSourceVersion: null,
    skillKeptVersion: null,
    ...over,
  } as SpecDocumentRow as ProjectDocRow
}

describe('the summary of a skill', () => {
  test('its front matter fields and no issues, never its body', () => {
    const md = model.newSkillMarkdown({ name: 'write-api-errors', description: 'How we word API errors.', category: 'design' }, 'Write API errors')
    const s = skillSummary(row(md))
    expect(SkillSummary.parse(s)).toEqual(s)
    expect(s).toEqual({
      id: '01a2273d-97a2-7000-9e62-918f72541c91',
      projectId: '01a2273d-97a2-7000-9e62-918f72541c90',
      name: 'write-api-errors',
      title: 'Write API errors',
      description: 'How we word API errors.',
      category: 'design',
      issues: [],
      rules: [],
      source: null,
      protected: false,
      sourceVersion: null,
      newerVersion: null,
      library: null,
      revision: 3,
      sizeBytes: Buffer.byteLength(md),
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    })
    expect(JSON.stringify(s)).not.toContain('Instructions')
  })

  test('a skill without front matter is general and lacks a description; a description past 4,096 characters is cut', () => {
    expect(skillSummary(row('# Only text\n'))).toMatchObject({ description: null, category: 'general', issues: ['description_required'] })
    const long = skillSummary(row(`---\ndescription: "${'x'.repeat(5000)}"\ncategory: nonsense\n---\n`))
    expect({ chars: long.description?.length, category: long.category, issues: long.issues }).toEqual({ chars: 4096, category: 'general', issues: ['description_too_long', 'category_unknown'] })
    expect(SkillSummary.safeParse(long).success).toBe(true)
  })

  test('SSK-2: a writing-rules skill says its source and is protected; the source comes from the row, not the front matter', () => {
    for (const rules of WRITING_RULES) {
      const s = skillSummary(row(rules.markdown, { name: rules.name, title: rules.title, skillSource: rules.source }))
      expect(SkillSummary.parse(s)).toEqual(s)
      expect(s).toMatchObject({ name: rules.name, category: rules.category, source: rules.source, protected: true, issues: [], rules: [model.WRITING_RULES_DEFAULT_RULES[rules.source]] })
    }
    // the same text without the row's source (an upload of the file, a copy) is the team's own skill
    expect(skillSummary(row(WRITING_RULES[0]!.markdown))).toMatchObject({ source: null, protected: false })
    // a source that is not one of the three protects nothing
    expect(skillSummary(row('# x\n', { skillSource: 'builtin/plan' }))).toMatchObject({ source: 'builtin/plan', protected: false })
  })

  test('SSK-3.1: a copy says its version and the newer one the catalogue ships, unless the team kept it', () => {
    // a skill of the test's own (not SSK-3.3's Plan, which the catalogue ships at version 1)
    const phasePlan = { source: 'builtin/test-phase-plan', name: 'test-phase-plan', title: 'Test phase plan', description: 'Use when planning.', category: 'work_items' as const, version: 3, protected: false, markdown: '# Test phase plan\n' }
    useCatalogueForTests([...BUILTIN_SKILLS, phasePlan])
    try {
      const of = (over: Partial<ProjectDocRow>) => {
        const s = skillSummary(row('# Test phase plan\n', { skillSource: 'builtin/test-phase-plan', ...over }))
        expect(SkillSummary.parse(s)).toEqual(s)
        return [s.sourceVersion, s.newerVersion]
      }
      expect(of({ skillSourceVersion: 3 })).toEqual([3, null])
      expect(of({ skillSourceVersion: 2 })).toEqual([2, 3])
      // a copy made before versions holds version 1
      expect(of({ skillSourceVersion: null })).toEqual([1, 3])
      // Keep mine
      expect(of({ skillSourceVersion: 2, skillKeptVersion: 3 })).toEqual([2, null])
      expect(of({ skillSourceVersion: 1, skillKeptVersion: 2 })).toEqual([1, 3])
      // a source this release does not ship (any more): no notice
      expect(of({ skillSource: 'builtin/gone', skillSourceVersion: 1 })).toEqual([1, null])
      // the team's own skill
      expect(skillSummary(row('# Test phase plan\n'))).toMatchObject({ sourceVersion: null, newerVersion: null })
      // the shipped writing rules: a copy at the shipped version has nothing newer; GRN-9 raised the requirements
      // rules to version 2, SSK-2.2 (their rules line) to 3, the text review (#663) to 4 LNG-3 (German and French) to 5, #1736 (a criterion's number) to 6 and DPH-4 (a page in full depth, what a rule rests on, the project's cases) to 7, 8 and 9, so a copy at 1 is offered 9
      for (const rules of WRITING_RULES) expect(skillSummary(row(rules.markdown, { skillSource: rules.source, skillSourceVersion: rules.version }))).toMatchObject({ sourceVersion: rules.version, newerVersion: null })
      const requirements = WRITING_RULES.find((rules) => rules.source === 'writing-rules/requirements')!
      expect(requirements.version).toBe(9)
      expect(skillSummary(row(requirements.markdown, { skillSource: requirements.source, skillSourceVersion: 1 }))).toMatchObject({ sourceVersion: 1, newerVersion: 9 })
    } finally {
      useCatalogueForTests(null)
    }
  })

  test('SSK-4: a copy of a library skill says its library skill and its newer approved version, unless kept, deprecated or the library is off', () => {
    const skillId = '01a2273d-97a2-7000-9e62-918f72541c93'
    const source = `library/${skillId}`
    const info: LibraryCopyInfo = { skillId, name: 'api-errors', state: 'active', approvedVersion: 4 }
    const of = (over: Partial<ProjectDocRow>, lib: { info?: LibraryCopyInfo; libraryOn?: boolean } = {}) => {
      const s = skillSummary(row('# x\n', { skillSource: source, ...over }), { info: 'info' in lib ? lib.info : info, libraryOn: lib.libraryOn ?? true })
      expect(SkillSummary.parse(s)).toEqual(s)
      return [s.sourceVersion, s.newerVersion]
    }
    expect(skillSummary(row('# x\n', { skillSource: source, skillSourceVersion: 2 }), { info, libraryOn: true })).toMatchObject({ source, library: { skillId, name: 'api-errors', state: 'active' }, protected: false })
    expect(of({ skillSourceVersion: 2 })).toEqual([2, 4])
    expect(of({ skillSourceVersion: 4 })).toEqual([4, null])
    expect(of({ skillSourceVersion: 2, skillKeptVersion: 4 })).toEqual([2, null])
    expect(of({ skillSourceVersion: 2, skillKeptVersion: 3 })).toEqual([2, 4])
    // the library turned off, the skill deprecated, or no approved version: no notice
    expect(of({ skillSourceVersion: 2 }, { libraryOn: false })).toEqual([2, null])
    expect(of({ skillSourceVersion: 2 }, { info: { ...info, state: 'deprecated' } })).toEqual([2, null])
    expect(of({ skillSourceVersion: 2 }, { info: { ...info, approvedVersion: null } })).toEqual([2, null])
    // the library skill is not a Specs agent skill of the organisation (or gone): no library, no notice
    expect(skillSummary(row('# x\n', { skillSource: source, skillSourceVersion: 1 }), { info: undefined, libraryOn: true })).toMatchObject({ library: null, newerVersion: null })
  })
})

describe('SSK-2.2: the rules of a skill', () => {
  test('what its front matter names, in the app order; unknown ones are an issue', () => {
    const md = (rules: string) => `---\nname: write-api-errors\ndescription: "How we word errors."\ncategory: design\n${rules}---\n\n# Write API errors\n`
    expect(skillSummary(row(md('rules: [design.write, requirements.write]\n')))).toMatchObject({ rules: ['requirements.write', 'design.write'], issues: [] })
    const unknown = skillSummary(row(md('rules: [deploy.write]\n')))
    expect(unknown).toMatchObject({ rules: [], issues: ['rules_unknown'] })
    expect(SkillSummary.parse(unknown)).toEqual(unknown)
    expect(skillSummary(row(md('')))).toMatchObject({ rules: [] })
  })

  test("a writing-rules copy without a rules key holds its own kind's; rules: [] unties it", () => {
    const old = '---\nname: design-writing-rules\ndescription: "How."\ncategory: design\n---\n\n# Design writing rules\n'
    expect(skillSummary(row(old, { skillSource: 'writing-rules/design' }))).toMatchObject({ rules: ['design.write'] })
    expect(skillSummary(row(old.replace('category: design\n', 'category: design\nrules: []\n'), { skillSource: 'writing-rules/design' }))).toMatchObject({ rules: [] })
    // the same text as the team's own skill holds nothing
    expect(skillSummary(row(old))).toMatchObject({ rules: [] })
  })
})

describe('the text a skill starts with', () => {
  test('a new skill: the starter text with its name, description and category (general by default)', () => {
    expect(skillMarkdownOf({ kind: 'skill', name: 'triage', title: 'Triage feedback', description: 'Sort feedback into themes.', category: 'feedback' })).toBe(
      model.newSkillMarkdown({ name: 'triage', description: 'Sort feedback into themes.', category: 'feedback' }, 'Triage feedback'),
    )
    expect(model.readSkillFrontMatter(skillMarkdownOf({ kind: 'skill', name: 'x', title: 'X' }))).toEqual({ name: 'x', description: null, category: 'general', rules: null, problem: null })
  })

  test("an upload: the file's text with the skill's name; its own description and category win, the body's when it has none", () => {
    const own = skillMarkdownOf({ kind: 'skill', name: 'triage', title: 'Triage', description: 'Body words', markdown: '---\ndescription: File words\ncategory: tests\n---\n# Triage\n' })
    expect(model.readSkillFrontMatter(own)).toEqual({ name: 'triage', description: 'File words', category: 'tests', rules: null, problem: null })
    const fileWins = skillMarkdownOf({ kind: 'skill', name: 'triage', title: 'Triage', category: 'feedback', markdown: '---\ncategory: tests\n---\n# Triage\n' })
    expect(model.readSkillFrontMatter(fileWins).category).toBe('tests')
    const unknown = skillMarkdownOf({ kind: 'skill', name: 'triage', title: 'Triage', category: 'feedback', markdown: '---\ncategory: blueprints\n---\n# Triage\n' })
    expect(model.readSkillFrontMatter(unknown)).toEqual({ name: 'triage', description: null, category: 'feedback', rules: null, problem: null })
    const plain = skillMarkdownOf({ kind: 'skill', name: 'notes', title: 'Notes', category: 'knowledge', markdown: 'Plain text notes.\n' })
    expect(plain).toBe('---\nname: notes\ndescription: ""\ncategory: knowledge\n---\n\nPlain text notes.\n')
  })

  test('an upload whose front matter is not YAML is 422 skill_front_matter_invalid', () => {
    let err: unknown
    try {
      skillMarkdownOf({ kind: 'skill', name: 'globs', title: 'Globs', markdown: '---\nfileMatchPattern: **/*.ts\n---\nBody\n' })
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(ApiError)
    expect({ code: (err as ApiError).code, details: (err as ApiError).details }).toEqual({ code: 'skill_front_matter_invalid', details: { problem: 'invalid' } })
  })
})

describe('copyNames (SSK-3.1, SSK-4)', () => {
  test('the name, then -2 to -9; a name of 64 characters is cut before its suffix, and of the dashes it then ends with', () => {
    expect(copyNames('plan')).toEqual(['plan', 'plan-2', 'plan-3', 'plan-4', 'plan-5', 'plan-6', 'plan-7', 'plan-8', 'plan-9'])
    const long = 'a'.repeat(64)
    expect(copyNames(long).slice(0, 2)).toEqual([long, `${'a'.repeat(62)}-2`])
    const dashed = `${'a'.repeat(61)}-bc`
    expect(copyNames(dashed)[1]).toBe(`${'a'.repeat(61)}-2`)
    for (const name of [...copyNames(long), ...copyNames(dashed)]) expect(name).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/)
  })
})
