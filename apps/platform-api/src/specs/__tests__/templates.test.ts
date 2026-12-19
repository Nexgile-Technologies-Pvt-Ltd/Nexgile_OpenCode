/**
 * DOC-5: the template types the API accepts are the catalogue's (`@nexgile/platform-client` keeps its own copy, as it
 * does for the design scopes), in the same order, with the same size limit.
 */
import { describe, expect, test } from 'bun:test'
import { MAX_TEMPLATE_BYTES as CLIENT_MAX, PutTemplateBody, PutWritingStandardBody, REQUIREMENT_ID_STYLES as CLIENT_ID_STYLES, TEMPLATE_GROUPS, TEMPLATE_TYPES as CLIENT_TYPES } from '@nexgile/platform-client'
import { DEFAULT_REQUIREMENTS_STANDARD, REQUIREMENT_ID_STYLES } from '@nexgile/spec-model/requirement-ids'
import { MAX_TEMPLATE_BYTES, templateGroup, TEMPLATE_TYPES } from '@nexgile/spec-model/templates'
import { writingStandardOf } from '../templates.ts'

describe('template types', () => {
  test('the client lists the catalogue\'s types, in order, and its groups', () => {
    expect([...CLIENT_TYPES]).toEqual([...TEMPLATE_TYPES])
    expect(CLIENT_MAX).toBe(MAX_TEMPLATE_BYTES)
    expect([...new Set(TEMPLATE_TYPES.map(templateGroup))]).toEqual([...TEMPLATE_GROUPS])
  })

  test('a save body is the whole text, of at most the limit in characters (the server counts bytes)', () => {
    expect(PutTemplateBody.safeParse({ markdown: '' }).success).toBe(true)
    expect(PutTemplateBody.safeParse({ markdown: 'a'.repeat(MAX_TEMPLATE_BYTES) }).success).toBe(true)
    expect(PutTemplateBody.safeParse({ markdown: 'a'.repeat(MAX_TEMPLATE_BYTES + 1) }).success).toBe(false)
    expect(PutTemplateBody.safeParse({ markdown: 'x', extra: 1 }).success).toBe(false)
    expect(PutTemplateBody.safeParse({}).success).toBe(false)
  })
})

describe('GRN-9: the writing standard', () => {
  test('the client knows the same ID styles', () => {
    expect([...CLIENT_ID_STYLES]).toEqual([...REQUIREMENT_ID_STYLES])
  })

  test('a save body is the whole standard, nothing else', () => {
    expect(PutWritingStandardBody.safeParse({ requirementIds: 'stable', terminology: true, behaviourRules: false }).success).toBe(true)
    expect(PutWritingStandardBody.safeParse({ requirementIds: 'stable', terminology: true }).success).toBe(false)
    expect(PutWritingStandardBody.safeParse({ requirementIds: 'roman', terminology: true, behaviourRules: false }).success).toBe(false)
    expect(PutWritingStandardBody.safeParse({ requirementIds: 'stable', terminology: 'yes', behaviourRules: false }).success).toBe(false)
    expect(PutWritingStandardBody.safeParse({ requirementIds: 'stable', terminology: true, behaviourRules: false, prefix: 'CHK' }).success).toBe(false)
  })

  test('a project that never saved one, or holds something else, has the default for each missing key', () => {
    expect(writingStandardOf({ prSync: { moveItems: true } })).toEqual(DEFAULT_REQUIREMENTS_STANDARD)
    expect(writingStandardOf(null)).toEqual(DEFAULT_REQUIREMENTS_STANDARD)
    expect(writingStandardOf({ requirementsStandard: [] })).toEqual(DEFAULT_REQUIREMENTS_STANDARD)
    expect(writingStandardOf({ requirementsStandard: { requirementIds: 'stable' } })).toEqual({ requirementIds: 'stable', terminology: false, behaviourRules: false })
    expect(writingStandardOf({ requirementsStandard: { requirementIds: 'roman', terminology: 1, behaviourRules: true } })).toEqual({ requirementIds: 'numbered', terminology: false, behaviourRules: true })
  })
})
