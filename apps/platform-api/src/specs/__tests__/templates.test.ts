/**
 * DOC-5: the template types the API accepts are the catalogue's (`@nexgile/platform-client` keeps its own copy, as it
 * does for the design scopes), in the same order, with the same size limit.
 */
import { describe, expect, test } from 'bun:test'
import { MAX_TEMPLATE_BYTES as CLIENT_MAX, PutTemplateBody, TEMPLATE_GROUPS, TEMPLATE_TYPES as CLIENT_TYPES } from '@nexgile/platform-client'
import { MAX_TEMPLATE_BYTES, templateGroup, TEMPLATE_TYPES } from '@nexgile/spec-model/templates'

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
