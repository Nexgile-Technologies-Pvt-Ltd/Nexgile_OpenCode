/** SPC-14: what a document, a comment and a work item are cut into for search (no database). */
import { describe, expect, test } from 'bun:test'
import { splitSpecBlocks } from '@nexgile/spec-editor'
import { breakTags, commentChunk, cutText, documentChunks, hashChunk, headingText, SEARCH_CHUNK_CHARS, SEARCH_RECORD_CHARS, SEARCH_TEXT_MAX_CHARS, workItemChunk } from '../chunking.ts'

const REQUIREMENTS = `# Requirements: Sign in

## Requirement 1: Passwords

**User Story:** As a member, I want to sign in.

### Acceptance Criteria

1. WHEN the password is wrong THEN THE SYSTEM SHALL say so.

## Requirement 2

### Acceptance Criteria

1. WHEN five sign-ins fail THEN THE SYSTEM SHALL lock the account.

<!-- a note for reviewers: hiddenword -->
`

describe('a document', () => {
  test('chunks under their headings: the path without the title, in order, each with where it starts', () => {
    const chunks = documentChunks(REQUIREMENTS, 'requirements')
    expect(chunks.map((c) => c.headingPath)).toEqual([null, 'Requirement 1: Passwords', 'Requirement 1: Passwords > Acceptance Criteria', 'Requirement 2', 'Requirement 2 > Acceptance Criteria'])
    expect(chunks.map((c) => c.chunkIndex)).toEqual([0, 1, 2, 3, 4])
    // a chunk starts at a block of the document, counted as the editor counts its top-level blocks
    expect(chunks[4]).toMatchObject({ anchor: { block: 6 } })
    expect(splitSpecBlocks(REQUIREMENTS, 'requirements')[6]).toStartWith('### Acceptance Criteria')
    expect(chunks[4]!.text).toContain('lock the account')
  })

  test('HTML comments are not indexed; front matter and fenced code are', () => {
    const md = `---\ninclusion: manual\ndescription: Lockout policy\n---\n# Steering\n\nText.\n\n\`\`\`ts\nconst lockoutMinutes = 15\n\`\`\`\n<!-- secretword -->\n`
    const text = documentChunks(md, 'steering').map((c) => c.text).join('')
    expect(text).toContain('Lockout policy')
    expect(text).toContain('lockoutMinutes')
    expect(text).not.toContain('secretword')
    expect(documentChunks(REQUIREMENTS, 'requirements').map((c) => c.text).join('')).not.toContain('hiddenword')
  })

  test('a title after front matter is still the title; a later H1 is a heading', () => {
    const md = `---\nname: x\n---\n# Product\n\nIntro.\n\n# Goals\n\nShip it.\n`
    expect(documentChunks(md, 'product').map((c) => c.headingPath)).toEqual([null, null, 'Goals'])
    // as the product writes a design document: an empty line after the front matter
    expect(documentChunks(md.replace('---\n#', '---\n\n#'), 'system_design').map((c) => c.headingPath)).toEqual([null, null, 'Goals'])
  })

  test(`at most ${SEARCH_CHUNK_CHARS} characters: blocks are grouped, and a long block is cut at line ends`, () => {
    const para = (i: number) => `Paragraph ${i} ${'word '.repeat(80)}`.trim()
    const md = `## Big\n\n${Array.from({ length: 30 }, (_, i) => para(i)).join('\n\n')}\n\n## Long\n\n${'line of text '.repeat(10).trim()}\n`.replace('## Long\n\n', `## Long\n\n${Array.from({ length: 400 }, (_, i) => `- item ${i} with words`).join('\n')}\n\n`)
    const chunks = documentChunks(md, 'design')
    expect(chunks.every((c) => c.text.length <= SEARCH_CHUNK_CHARS)).toBe(true)
    expect(chunks.filter((c) => c.headingPath === 'Big').length).toBeGreaterThan(5)
    const long = chunks.filter((c) => c.headingPath === 'Long')
    expect(long.some((c) => typeof c.anchor.part === 'number')).toBe(true)
    // nothing is lost: the chunks of the section hold every item
    expect(long.map((c) => c.text).join('')).toContain('- item 399 with words')
  })

  test('changing one paragraph changes one chunk; the others keep their hash', () => {
    const paras = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}: ${'counted failures and lockout '.repeat(8)}`)
    const md = `## Area\n\n${paras.join('\n\n')}\n`
    const before = documentChunks(md, 'design')
    const after = documentChunks(md.replace('Paragraph 17:', 'Paragraph 17 (edited):'), 'design')
    const hashes = new Set(before.map((c) => c.textHash))
    expect(after.filter((c) => !hashes.has(c.textHash)).length).toBeLessThanOrEqual(2)
  })

  test('a task list keeps the id of its first task; the private marks are removed', () => {
    const [chunk] = documentChunks('# Implementation Plan\n\n- [ ] 2.1 Count failures x\n', 'tasks')
    expect(chunk!.anchor).toMatchObject({ taskId: '2.1' })
    expect(chunk!.text).not.toMatch(/[]/)
  })
})

describe('a comment and a work item', () => {
  test('a comment: mentions as names, the quote after it, the thread and its resolved flag; an empty body is no chunk', () => {
    const chunk = commentChunk({ body: 'Ask @[Ann Lee](user:01234567-89ab-cdef-0123-456789abcdef) about the lockout', quote: 'lock the\naccount', threadId: 't1', resolved: true })
    expect(chunk).toMatchObject({ headingPath: null, anchor: { threadId: 't1', resolved: true }, text: 'Ask @Ann Lee about the lockout\n\n> lock the\n> account' })
    expect(commentChunk({ body: '', quote: 'x', threadId: 't1', resolved: false })).toBeNull()
  })

  test('a work item: key and title first, then the description and the labels', () => {
    const chunk = workItemChunk({ key: 'NEX-12', title: 'Password reset', purpose: 'Get back in.', acceptance: ['Link expires in an hour'], outOfScope: 'SMS', labels: ['auth', 'email'] })
    expect(chunk.text).toBe('NEX-12 Password reset\n\nGet back in.\n\n- Link expires in an hour\n\nSMS\n\nauth, email')
    expect(chunk.anchor).toEqual({ key: 'NEX-12' })
  })
})

describe('helpers', () => {
  test('heading words without markup; the hash covers path, anchor and text', () => {
    expect(headingText('**Requirement 2**: `Lockout` [policy](x.md) ##')).toBe('Requirement 2: Lockout policy ##')
    // the name of a job, a table or a setting stays one word
    expect(headingText('Chain 1: `TENANT_USAGE_EXPORT` to COST_REPORT_MAIL')).toBe('Chain 1: TENANT_USAGE_EXPORT to COST_REPORT_MAIL')
    expect(hashChunk('a', { block: 1 }, 't')).not.toBe(hashChunk('a', { block: 2 }, 't'))
    expect(hashChunk('a', { x: 1, y: 2 }, 't')).toBe(hashChunk('a', { y: 2, x: 1 }, 't'))
  })

  test('cutText never splits a surrogate pair and loses nothing', () => {
    const text = '😀'.repeat(3000)
    const pieces = cutText(text, 2000)
    expect(pieces.join('')).toBe(text)
    expect(pieces.every((p) => p.length <= 2000 && !/^[\uDC00-\uDFFF]/.test(p))).toBe(true)
  })
})

describe('angle brackets', () => {
  test('a chunk holds U+001F after each <, so PostgreSQL reads no HTML tag; headings and the hash follow the stored text', () => {
    const [, c] = documentChunks('# Title\n\n## The <Button> part\n\nUse <DatePicker> and List<Order>.\n', 'requirements')
    expect(c!.text).toContain('Use <\u001FDatePicker> and List<\u001FOrder>.')
    expect(c!.headingPath).toBe('The <Button> part')
    expect(c!.textHash).toBe(hashChunk(c!.headingPath, c!.anchor, c!.text))
    expect(workItemChunk({ key: 'NEX-1', title: 'Add <Badge>', purpose: '', acceptance: [], outOfScope: '', labels: [] }).text).toBe('NEX-1 Add <\u001FBadge>')
    expect(commentChunk({ body: 'See <b>this</b>', quote: null, threadId: 't', resolved: false })!.text).toBe('See <\u001Fb>this<\u001F/b>')
  })

  test('a path and an address are broken into their words, as a question is; the hash follows', () => {
    const [c] = documentChunks('Code: #[[file:src/users/UserHandler.h]], 1.5 h\n', 'system_design')
    expect(c!.text).toBe('Code: #[[file:src/\u001Fusers/\u001FUserHandler.\u001Fh]], 1.5 h\n')
    expect(c!.textHash).toBe(hashChunk(c!.headingPath, c!.anchor, c!.text))
  })

  test('a U+001F typed in a source is removed first, and a long record stays within the column', () => {
    expect(documentChunks('Text \u001F here <x>\n', 'requirements')[0]!.text).toBe('Text  here <\u001Fx>\n')
    const all = '<'.repeat(SEARCH_RECORD_CHARS)
    expect(breakTags(all).length).toBe(SEARCH_TEXT_MAX_CHARS)
    // a pair that would be cut in two goes whole; one that fits stays
    const cut = breakTags(`${'<'.repeat(SEARCH_TEXT_MAX_CHARS / 2 - 1)}a😀`)
    expect(cut.length).toBe(SEARCH_TEXT_MAX_CHARS - 1)
    expect(cut.endsWith('a')).toBe(true)
    expect(breakTags(`${'<'.repeat(SEARCH_TEXT_MAX_CHARS / 2 - 1)}😀`).endsWith('😀')).toBe(true)
  })
})
