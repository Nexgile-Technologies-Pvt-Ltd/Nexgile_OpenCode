/**
 * SAG-05 step 2's field limits (`checkFeedbackFields`, `checkThemeFields`, `checkFormIntro` of packages/platform-client,
 * applied by `checkItemFields` as 422 `invalid_feedback`), who an item comes from (`formIntake` and the other intakes)
 * and the work item text a theme writes (`themeWorkItemPurpose`). The routes' own answers are in
 * feedback.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import {
  checkFeedbackFields,
  checkFormIntro,
  checkThemeFields,
  FEEDBACK_LIMITS,
  PublicFeedbackBody,
  SubmitFeedbackBody,
  UpdateFeedbackBody,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { checkItemFields, formIntake, mcpIntake, memberIntake, themeWorkItemPurpose, tokenIntake } from '../service.ts'

const ok = { title: 'Export to CSV', body: 'Please add a CSV export.' }
const one = (input: Parameters<typeof checkFeedbackFields>[0]) => checkFeedbackFields(input)[0] ?? null
/** A character outside the Basic Multilingual Plane: one code point, two UTF-16 units, four UTF-8 bytes. */
const ASTRAL = '\u{1F600}'

describe('item fields (step 2)', () => {
  test('a plain item passes', () => {
    expect(checkFeedbackFields(ok)).toEqual([])
    expect(checkFeedbackFields({ ...ok, name: 'Ada', email: 'ada@example.com', metadata: { plan: 'pro', seats: 12, beta: true } })).toEqual([])
  })

  test('title: required, one line, at most 200 characters counted as code points', () => {
    expect(one({ ...ok, title: '' })).toEqual({ field: 'body.title', rule: 'required' })
    expect(one({ ...ok, title: '   \n\t ' })).toEqual({ field: 'body.title', rule: 'required' })
    expect(one({ ...ok, title: 'a'.repeat(200) })).toBeNull()
    expect(one({ ...ok, title: 'a'.repeat(201) })).toEqual({ field: 'body.title', rule: 'max_chars', max: 200 })
    // 200 emoji are 400 UTF-16 units but 200 characters
    expect(one({ ...ok, title: ASTRAL.repeat(200) })).toBeNull()
    expect(one({ ...ok, title: ASTRAL.repeat(201) })).toEqual({ field: 'body.title', rule: 'max_chars', max: 200 })
    expect(one({ ...ok, title: 'two\nlines' })).toEqual({ field: 'body.title', rule: 'single_line' })
    expect(one({ ...ok, title: 'carriage\rreturn' })).toEqual({ field: 'body.title', rule: 'single_line' })
    expect(one({ ...ok, title: 'bell\u0007' })).toEqual({ field: 'body.title', rule: 'control_characters' })
    expect(one({ ...ok, title: 'tab\tis fine' })).toBeNull()
  })

  test('body: required, at most 10,000 characters, line breaks and tabs allowed, other control characters not', () => {
    expect(one({ ...ok, body: '' })).toEqual({ field: 'body.body', rule: 'required' })
    expect(one({ ...ok, body: 'x'.repeat(10_000) })).toBeNull()
    expect(one({ ...ok, body: 'x'.repeat(10_001) })).toEqual({ field: 'body.body', rule: 'max_chars', max: 10_000 })
    expect(one({ ...ok, body: 'line one\r\nline two\n\tindented' })).toBeNull()
    expect(one({ ...ok, body: 'nul\u0000byte' })).toEqual({ field: 'body.body', rule: 'control_characters' })
    expect(one({ ...ok, body: 'delete\u007f' })).toEqual({ field: 'body.body', rule: 'control_characters' })
  })

  test('metadata: a flat object of strings, finite numbers and booleans, keys 1 to 64 characters, at most 4 KB of JSON', () => {
    expect(one({ ...ok, metadata: {} })).toBeNull()
    expect(one({ ...ok, metadata: { nested: { a: 1 } } })).toEqual({ field: 'body.metadata', rule: 'metadata_value' })
    expect(one({ ...ok, metadata: { list: [1, 2] } })).toEqual({ field: 'body.metadata', rule: 'metadata_value' })
    expect(one({ ...ok, metadata: { nothing: null } })).toEqual({ field: 'body.metadata', rule: 'metadata_value' })
    expect(one({ ...ok, metadata: { n: Number.NaN } })).toEqual({ field: 'body.metadata', rule: 'metadata_value' })
    expect(one({ ...ok, metadata: { n: Number.POSITIVE_INFINITY } })).toEqual({ field: 'body.metadata', rule: 'metadata_value' })
    expect(one({ ...ok, metadata: { '': 'x' } })).toEqual({ field: 'body.metadata', rule: 'metadata_key', max: 64 })
    expect(one({ ...ok, metadata: { ['k'.repeat(64)]: 'x' } })).toBeNull()
    expect(one({ ...ok, metadata: { ['k'.repeat(65)]: 'x' } })).toEqual({ field: 'body.metadata', rule: 'metadata_key', max: 64 })
    expect(one({ ...ok, metadata: { 'bad\u0001key': 'x' } })).toEqual({ field: 'body.metadata', rule: 'metadata_key', max: 64 })
    // {"v":"…"} is 8 bytes around the value
    expect(one({ ...ok, metadata: { v: 'x'.repeat(4096 - 8) } })).toBeNull()
    expect(one({ ...ok, metadata: { v: 'x'.repeat(4096 - 7) } })).toEqual({ field: 'body.metadata', rule: 'metadata_size', max: 4096 })
    // bytes, not characters: 1,022 emoji are 4,088 bytes plus 8; 1,023 are 1,023 characters but 4,100 bytes
    expect(one({ ...ok, metadata: { v: ASTRAL.repeat(1022) } })).toBeNull()
    expect(one({ ...ok, metadata: { v: ASTRAL.repeat(1023) } })).toEqual({ field: 'body.metadata', rule: 'metadata_size', max: 4096 })
  })

  test('name: at most 100 characters on one line; email: at most 254 in the shape of an address; blank is no value', () => {
    expect(one({ ...ok, name: '', email: '' })).toBeNull()
    expect(one({ ...ok, name: null, email: null })).toBeNull()
    expect(one({ ...ok, name: 'n'.repeat(100) })).toBeNull()
    expect(one({ ...ok, name: 'n'.repeat(101) })).toEqual({ field: 'body.name', rule: 'max_chars', max: 100 })
    expect(one({ ...ok, name: 'Ada\nLovelace' })).toEqual({ field: 'body.name', rule: 'single_line' })
    const at254 = `${'a'.repeat(64)}@${'b'.repeat(184)}.test`
    expect(at254.length).toBe(254)
    expect(one({ ...ok, email: at254 })).toBeNull()
    expect(one({ ...ok, email: `a${at254}` })).toEqual({ field: 'body.email', rule: 'max_chars', max: 254 })
    for (const bad of ['ada', 'ada@', '@example.com', 'ada@example', 'ada lovelace@example.com', 'ada@exa mple.com', 'ada@@example.com', 'ada@example..com']) {
      expect({ bad, problem: one({ ...ok, email: bad }) }).toEqual({ bad, problem: { field: 'body.email', rule: 'email' } })
    }
    expect(one({ ...ok, email: 'ada+tag@sub.example.co.uk' })).toBeNull()
    expect(one({ ...ok, email: 'ada@bücher.example' })).toBeNull()
  })

  test('every broken field is listed, in the order of the fields', () => {
    const problems = checkFeedbackFields({ title: '', body: 'x'.repeat(10_001), metadata: { a: {} }, name: 'n'.repeat(101), email: 'nope' })
    expect(problems.map((p) => p.field)).toEqual(['body.title', 'body.body', 'body.metadata', 'body.name', 'body.email'])
  })

  test('checkItemFields answers 422 invalid_feedback naming the first field, its rule and limit, and all problems', () => {
    expect(() => checkItemFields(ok)).not.toThrow()
    let caught: unknown = null
    try {
      checkItemFields({ title: 'fine', body: 'x'.repeat(10_001), email: 'x'.repeat(255) })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(ApiError)
    const err = caught as ApiError
    expect(err.status).toBe(422)
    expect(err.code).toBe('invalid_feedback')
    expect(err.details).toEqual({
      field: 'body.body',
      rule: 'max_chars',
      max: 10_000,
      problems: [
        { field: 'body.body', rule: 'max_chars', max: 10_000 },
        { field: 'body.email', rule: 'max_chars', max: 254 },
      ],
    })
  })
})

describe('theme fields and the form intro', () => {
  test('theme title: required, one line, at most 200; description: optional, at most 1,000; only what is given is checked', () => {
    expect(checkThemeFields({})).toEqual([])
    expect(checkThemeFields({ title: 'CSV export', description: null })).toEqual([])
    expect(checkThemeFields({ title: ' ' })).toEqual([{ field: 'body.title', rule: 'required' }])
    expect(checkThemeFields({ title: 'a'.repeat(201) })).toEqual([{ field: 'body.title', rule: 'max_chars', max: 200 }])
    expect(checkThemeFields({ title: 'a\nb' })).toEqual([{ field: 'body.title', rule: 'single_line' }])
    expect(checkThemeFields({ description: '' })).toEqual([])
    expect(checkThemeFields({ description: 'd'.repeat(1000) })).toEqual([])
    expect(checkThemeFields({ description: 'd'.repeat(1001) })).toEqual([{ field: 'body.description', rule: 'max_chars', max: 1000 }])
    expect(checkThemeFields({ description: 'many\nlines\n' })).toEqual([])
    expect(checkThemeFields({ title: '', description: 'd'.repeat(1001) }, 'theme').map((p) => p.field)).toEqual(['theme.title', 'theme.description'])
  })

  test('form intro: optional, at most 2,000 characters, no control characters', () => {
    expect(checkFormIntro(undefined)).toBeNull()
    expect(checkFormIntro(null)).toBeNull()
    expect(checkFormIntro('')).toBeNull()
    expect(checkFormIntro('i'.repeat(2000))).toBeNull()
    expect(checkFormIntro('i'.repeat(2001))).toEqual({ field: 'body.intro', rule: 'max_chars', max: 2000 })
    expect(checkFormIntro('Tell us\nwhat you think')).toBeNull()
    expect(checkFormIntro('esc\u001b[31m')).toEqual({ field: 'body.intro', rule: 'control_characters' })
  })
})

describe('what the routes take', () => {
  test('the binder takes up to four times a limit, so the handler can name the field; unknown keys are refused', () => {
    expect(SubmitFeedbackBody.safeParse({ ...ok, title: 'a'.repeat(FEEDBACK_LIMITS.titleChars * 4) }).success).toBe(true)
    expect(SubmitFeedbackBody.safeParse({ ...ok, title: 'a'.repeat(FEEDBACK_LIMITS.titleChars * 4 + 1) }).success).toBe(false)
    expect(SubmitFeedbackBody.safeParse({ ...ok, projectId: 'x' }).success).toBe(false)
    expect(SubmitFeedbackBody.safeParse({ ...ok, metadata: { a: { b: 1 } } }).success).toBe(false)
    expect(PublicFeedbackBody.safeParse({ ...ok, website: '' }).success).toBe(true)
    expect(PublicFeedbackBody.safeParse({ ...ok, source: 'api' }).success).toBe(false)
    expect(PublicFeedbackBody.safeParse({ ...ok, submitter: { kind: 'member' } }).success).toBe(false)
  })

  test('a triage change needs the updatedAt the person saw and at least one change', () => {
    const updatedAt = '2026-12-03T10:00:00.000Z'
    expect(UpdateFeedbackBody.safeParse({ updatedAt, status: 'planned' }).success).toBe(true)
    expect(UpdateFeedbackBody.safeParse({ status: 'planned' }).success).toBe(false)
    expect(UpdateFeedbackBody.safeParse({ updatedAt }).success).toBe(false)
    expect(UpdateFeedbackBody.safeParse({ updatedAt, status: 'archived' }).success).toBe(false)
    expect(UpdateFeedbackBody.safeParse({ updatedAt, title: 'rewritten' }).success).toBe(false)
  })
})

describe('who an item comes from', () => {
  const user = '00000000-0000-4000-8000-000000000001'
  const token = '00000000-0000-4000-8000-000000000002'
  const NOW = Date.parse('2026-12-28T09:00:00.000Z')

  test('FDB-3: that the team may write back is kept with the day, only beside an address, and only when the page said so', () => {
    expect(formIntake(null, { email: 'ada@example.com', agreed: true }, NOW).submitter).toEqual({ kind: 'external', email: 'ada@example.com', agreedAt: '2026-12-28T09:00:00.000Z' })
    for (const typed of [{ email: 'ada@example.com' }, { email: 'ada@example.com', agreed: false }, { name: 'Ada', agreed: true }, { email: '  ', agreed: true }]) {
      expect(formIntake(null, typed, NOW).submitter).not.toHaveProperty('agreedAt')
    }
  })

  test('an outsider on the form: the trimmed name and email they chose to give, nothing when blank, an anonymous actor', () => {
    expect(formIntake(null, { name: '  Ada  ', email: ' ada@example.com ' }, NOW)).toEqual({
      source: 'web_form',
      submitter: { kind: 'external', name: 'Ada', email: 'ada@example.com' },
      eventSource: 'system',
      actorUserId: null,
      auditActor: { type: 'anonymous', id: null },
    })
    expect(formIntake(null, { name: '   ', email: '' }, NOW).submitter).toEqual({ kind: 'external' })
    expect(formIntake(null, {}, NOW).submitter).toEqual({ kind: 'external' })
  })

  test('a signed-in member on the form: the person, and never the name or email typed', () => {
    const intake = formIntake(user, { name: 'Someone else', email: 'else@example.com', agreed: true }, NOW)
    expect(intake).toEqual({ source: 'web_form', submitter: { kind: 'member', userId: user }, eventSource: 'person', actorUserId: user, auditActor: { type: 'user', id: user } })
    expect(JSON.stringify(intake)).not.toContain('else@example.com')
  })

  test('members, tokens and coding agents', () => {
    expect(memberIntake(user)).toEqual({ source: 'member', submitter: { kind: 'member', userId: user }, eventSource: 'person', actorUserId: user, auditActor: { type: 'user', id: user } })
    expect(tokenIntake(token, user)).toEqual({
      source: 'api',
      submitter: { kind: 'api_token', tokenId: token, userId: user },
      eventSource: 'api',
      actorUserId: user,
      auditActor: { type: 'api_token', id: token },
    })
    const agent = mcpIntake('c'.repeat(300), user)
    expect(agent.source).toBe('mcp')
    expect(agent.submitter).toEqual({ kind: 'mcp_client', clientName: 'c'.repeat(200), userId: user })
    expect(agent.eventSource).toBe('mcp')
  })
})

describe("a theme's work item", () => {
  const base = { themeKey: 'THM-3', themeUrl: 'https://app.example.com/o/acme/specs/WEB/feedback/themes/THM-3' }

  test('the description, the link back to the theme and the item keys', () => {
    expect(themeWorkItemPurpose({ ...base, description: '  People want CSV.  ', itemNumbers: [1, 4, 9], itemTotal: 3 })).toBe(
      'People want CSV.\n\nFrom feedback theme [THM-3](https://app.example.com/o/acme/specs/WEB/feedback/themes/THM-3).\n\nFeedback items (3): FB-1, FB-4, FB-9.',
    )
  })

  test('no description, no items, and more items than listed', () => {
    expect(themeWorkItemPurpose({ ...base, description: null, itemNumbers: [], itemTotal: 0 })).toBe(
      'From feedback theme [THM-3](https://app.example.com/o/acme/specs/WEB/feedback/themes/THM-3).\n\nNo feedback items yet.',
    )
    expect(themeWorkItemPurpose({ ...base, description: '   ', itemNumbers: [1, 2], itemTotal: 250 })).toBe(
      'From feedback theme [THM-3](https://app.example.com/o/acme/specs/WEB/feedback/themes/THM-3).\n\nFeedback items (250): FB-1, FB-2, and 248 more.',
    )
  })
})
