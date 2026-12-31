/**
 * DOC-5: the Templates tab's pure parts. Every type has its label and group label, the size limit is the server's
 * (16 KB for a work item's description, 256 KB otherwise), and the controls follow the rights: project admins and
 * owners edit the project's templates, organisation owners and admins the organisation's.
 */
import { describe, expect, test } from 'bun:test'
import { MAX_TEMPLATE_BYTES, TEMPLATE_GROUPS, TEMPLATE_TYPES, WORK_ITEM_LIMITS } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { render } from '../../__tests__/fixtures'
import { TEMPLATE_GROUP_KEYS, TEMPLATE_TYPE_KEYS } from '../TemplateList'
import { canEditTemplates, keepTemplateDrafts, templateLimit, useTemplateDrafts, withoutDraft } from '../use-template'
import { sameStandard } from '../WritingStandardSettings'

const strings = en as Record<string, string>

describe('the Templates tab', () => {
  test('every type and group has a label', () => {
    for (const type of TEMPLATE_TYPES) expect(strings[TEMPLATE_TYPE_KEYS[type]]).toBeTruthy()
    for (const group of TEMPLATE_GROUPS) expect(strings[TEMPLATE_GROUP_KEYS[group]]).toBeTruthy()
    expect(new Set(Object.values(TEMPLATE_TYPE_KEYS)).size).toBe(TEMPLATE_TYPES.length)
  })

  test('the size limit is the server\'s', () => {
    expect(templateLimit('work-item')).toBe(WORK_ITEM_LIMITS.sectionBytes)
    expect(templateLimit('spec-requirements')).toBe(MAX_TEMPLATE_BYTES)
  })

  test('who edits: project admins and owners in a project, organisation owners and admins for the organisation', () => {
    const project = (allowed: string[]) => ({ allowed }) as never
    expect(canEditTemplates('project', { role: 'editor' }, project(['project.view', 'project.manage']))).toBe(true)
    expect(canEditTemplates('project', { role: 'owner' }, project(['project.view']))).toBe(false)
    expect(canEditTemplates('org', { role: 'admin' }, project(['project.view']))).toBe(true)
    expect(canEditTemplates('org', { role: 'owner' }, project([]))).toBe(true)
    expect(canEditTemplates('org', { role: 'editor' }, project(['project.view', 'project.manage']))).toBe(false)
    expect(canEditTemplates('org', { role: 'viewer' }, project([]))).toBe(false)
  })
})

describe('text that is not saved yet', () => {
  const Probe = ({ place }: { place: string }) => <p>{Object.entries(useTemplateDrafts(place)[0]).map(([key, text]) => `${key}=${text}`).join(';')}</p>

  test('is still there when the person comes back to the tab, in the same project only', () => {
    keepTemplateDrafts('org:p1', { 'project:spec-requirements': 'Half a template' })
    expect(render(<Probe place="org:p1" />)).toContain('project:spec-requirements=Half a template')
    expect(render(<Probe place="org:p2" />)).not.toContain('Half a template')
    keepTemplateDrafts('org:p1', {})
    expect(render(<Probe place="org:p1" />)).not.toContain('Half a template')
  })

  test('goes once it is saved or discarded; what was typed during the save stays', () => {
    const all = { a: 'one', b: 'two' }
    expect(withoutDraft(all, 'a')).toEqual({ b: 'two' })
    expect(withoutDraft(all, 'a', 'one')).toEqual({ b: 'two' })
    expect(withoutDraft(all, 'a', 'on')).toBe(all)
    expect(withoutDraft(all, 'c')).toBe(all)
  })
})

describe('GRN-9: the writing standard', () => {
  test('a change of any one switch is a change', () => {
    const base = { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'en' } as const
    expect(sameStandard(base, { ...base })).toBe(true)
    expect(sameStandard(base, { ...base, requirementIds: 'stable' })).toBe(false)
    expect(sameStandard(base, { ...base, terminology: true })).toBe(false)
    expect(sameStandard(base, { ...base, behaviourRules: true })).toBe(false)
    expect(sameStandard(base, { ...base, language: 'de' })).toBe(false)
    // TRC-7: the service leaves it out while it is off
    expect(sameStandard(base, { ...base, sourceRequired: true })).toBe(false)
    expect(sameStandard(base, { ...base, sourceRequired: false })).toBe(true)
  })

  test('every string it shows exists', () => {
    for (const key of Object.keys(strings).filter((k) => k.startsWith('specs.project.writingStandard.'))) expect(strings[key]).toBeTruthy()
    for (const key of ['ids.numbered', 'ids.numberedHint', 'ids.stable', 'ids.stableHint', 'sections.terminology', 'sections.behaviourRules', 'language.label', 'language.hint', 'title', 'readOnly', 'save', 'saved']) {
      expect(strings[`specs.project.writingStandard.${key}`]).toBeTruthy()
    }
  })
})
