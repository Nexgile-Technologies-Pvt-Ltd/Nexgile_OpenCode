/**
 * SAG-01 step 6: the agent's answer as suggestions. The plan of a draft, a refine and an Ask agent job, and where each
 * suggestion goes in a live document a person kept editing (test plan B3, A11, A19, C1, C2, C15).
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decideSuggestion, parseSpecMarkdown, proposeBlockSuggestion, yjsAdapter as A, type SpecDocumentKind } from '@nexgile/spec-editor'
import { lintEarsRequirements, parseRequirementsMd, parseSpecAgentDocumentReply } from '@nexgile/spec-model'
import { parseTasks } from '@nexgile/spec-model/grammar/spec/tasks'
import { alignKeys, blockKey, diffBlocks, headingLevel, placeHunk, planSuggestions, requirementsApart, sectionApart, selectedBlocks, splitInsertion, splitReplacement, type PlannedSuggestion } from '../block-diff.ts'

const FIXTURES = join(import.meta.dir, '../../../../../../packages/spec-model/src/__tests__/fixtures')
const DRAFT = readFileSync(join(FIXTURES, 'requirements-draft.md'), 'utf8')
const DRAFT_REPLY = readFileSync(join(FIXTURES, 'requirements-draft-reply.txt'), 'utf8')
const TITLE = DRAFT.slice(0, DRAFT.indexOf('\n') + 1)

/** Writes the plan into a live document of `base` as SAG-01 does (one suggestion after another), then decides all. */
function apply(base: string, kind: SpecDocumentKind, plan: { suggestions: PlannedSuggestion[]; baseKeys: string[] }, decision: 'accept' | 'reject', edit?: (doc: ReturnType<typeof A.fromMarkdown>) => void) {
  const doc = A.fromMarkdown(base, kind)
  edit?.(doc)
  const own = new Set<string>()
  let skipped = 0
  plan.suggestions.forEach((p, n) => {
    const id = `s${n}`
    let placed = false
    A.edit(
      doc,
      kind,
      (tr) => {
        const at = placeHunk(tr.doc, plan.baseKeys, p.hunk, own)
        if (!at) return
        const blocks = p.markdown ? (parseSpecMarkdown(p.markdown, kind).doc.content ?? []).map((j) => tr.doc.type.schema.nodeFromJSON(j)) : []
        proposeBlockSuggestion(tr, { id, from: at.from, to: at.to, blocks })
        placed = true
      },
      'test',
    )
    if (placed) own.add(id)
    else skipped++
  })
  const pending = A.toMarkdown(doc, kind)
  for (const id of own) A.edit(doc, kind, (tr) => decideSuggestion(tr, id, decision), 'test')
  return { pending, out: A.toMarkdown(doc, kind), made: own.size, skipped }
}

describe('lists that stand next to each other', () => {
  /** A document in which somebody accepted each of these blocks on its own, one after the other, at the end. */
  const accepted = (base: string, kind: SpecDocumentKind, blocks: string[]) => {
    const doc = A.fromMarkdown(base, kind)
    blocks.forEach((markdown, n) => {
      A.edit(doc, kind, (tr) => proposeBlockSuggestion(tr, { id: `a${n}`, from: tr.doc.content.size, to: tr.doc.content.size, blocks: (parseSpecMarkdown(markdown, kind).doc.content ?? []).map((j) => tr.doc.type.schema.nodeFromJSON(j)) }), 'test')
      A.edit(doc, kind, (tr) => decideSuggestion(tr, `a${n}`, 'accept'), 'test')
    })
    return doc
  }

  it.each([
    ['bullets', '# Fees\n\n## Requirements\n\n- REQ-FEE-001: One.\n', ['- REQ-FEE-002: Two.\n', '- REQ-FEE-003: At most 64 characters.\n', '- REQ-FEE-004: Four.\n'], '- REQ-FEE-003: At most 64', '- REQ-FEE-003: At most 128'],
    ['bullets with another marker', '# Fees\n\n## Requirements\n\n- REQ-FEE-001: One.\n', ['* REQ-FEE-002: Two.\n', '* REQ-FEE-003: At most 64 characters.\n'], '* REQ-FEE-003: At most 64', '* REQ-FEE-003: At most 128'],
    ['numbers', '# Fees\n\n#### Acceptance Criteria\n\n1. WHEN one THEN THE shop SHALL stop\n', ['2. WHEN 64 come THEN THE shop SHALL stop\n', '3. WHEN three THEN THE shop SHALL stop\n'], '2. WHEN 64', '2. WHEN 128'],
    ['tasks', '# Implementation Plan: Fees\n\n- [ ] 1. One\n', ['- [ ] 2. At most 64\n', '- [ ] 3. Three\n'], '2. At most 64', '2. At most 128'],
    ['rules, one of which is gone from the code', '# Fees\n\n## Requirements\n\n- REQ-FEE-001: One.\n', ['* REQ-FEE-002: Two.\n', '* _Removed: The class is gone._\n', '* REQ-FEE-004: At most 64 characters.\n'], '* REQ-FEE-004: At most 64', '* REQ-FEE-004: At most 128'],
    ['lists of two kinds', '# Fees\n\n- One\n', ['1. At most 64\n', '2. Two\n'], '1. At most 64', '1. At most 128'],
  ] as const)('a change of one of the %s that were accepted one by one has its place', (what, start, blocks, before, after) => {
    const kind: SpecDocumentKind = what === 'tasks' ? 'tasks' : 'requirements'
    const doc = accepted(start, kind, [...blocks])
    const base = A.toMarkdown(doc, kind)
    expect(base).toContain(before)
    const plan = planSuggestions({ base, reply: base.replace(before, after), kind })
    expect(plan.suggestions).toHaveLength(1)
    A.edit(
      doc,
      kind,
      (tr) => {
        const at = placeHunk(tr.doc, plan.baseKeys, plan.suggestions[0]!.hunk, new Set())
        expect(at).not.toBeNull()
        proposeBlockSuggestion(tr, { id: 's', ...at!, blocks: (parseSpecMarkdown(plan.suggestions[0]!.markdown, kind).doc.content ?? []).map((j) => tr.doc.type.schema.nodeFromJSON(j)) })
      },
      'test',
    )
    A.edit(doc, kind, (tr) => decideSuggestion(tr, 's', 'accept'), 'test')
    expect(A.toMarkdown(doc, kind)).toBe(base.replace(before, after))
  })
})

describe('the plan of a draft', () => {
  it('criteria that the agent numbered with their requirement are a numbered list, on the page of a change and of a feature', () => {
    const counted = (heading: string, n: number) => `${heading}\n\n#### Acceptance Criteria\n${n}.1. WHEN a bill is read THEN THE system SHALL compare it\n${n}.2. WHEN it is higher THEN THE system SHALL mark it\n`
    for (const [kind, heading] of [['requirements', '### Requirement 1: Compare'], ['feature', '### REQ-BIL-001: Compare']] as const) {
      const base = '# Bills\n\n## Requirements\n'
      const { out } = apply(base, kind, planSuggestions({ base, reply: `${base}\n${counted(heading, 1)}`, kind }), 'accept')
      expect(out).toContain('1. WHEN a bill is read THEN THE system SHALL compare it\n2. WHEN it is higher THEN THE system SHALL mark it')
      expect(parseSpecMarkdown(out, kind).doc.content!.at(-1)!.type).toBe('orderedList')
    }
    // lines that a page has already stay as they are, and nothing is suggested for them
    const old = `# Bills\n\n## Requirements\n\n${counted('### Requirement 1: Compare', 1)}`
    expect(planSuggestions({ base: old, reply: old, kind: 'requirements' }).suggestions).toEqual([])
    const more = planSuggestions({ base: old, reply: `${old}\n${counted('### Requirement 2: Pay', 2)}`, kind: 'requirements' })
    expect(more.suggestions.map((s) => s.hunk.baseFrom === s.hunk.baseTo)).toEqual([true])
    expect(apply(old, 'requirements', more, 'accept').out).toBe(`${old}\n${counted('### Requirement 2: Pay', 1).replace('1.1. ', '1. ').replace('1.2. ', '2. ')}`)
    // the page of a bug has these numbers on purpose
    const bug = '# Bug\n\n## Bug Analysis\n\n### Current Behavior (Defect)\n\n1.1 WHEN a\n1.2 WHEN b\n'
    expect(planSuggestions({ base: '# Bug\n', reply: bug, kind: 'bugfix' }).suggestions.map((s) => s.markdown).join('')).toContain('1.1 WHEN a\n1.2 WHEN b')
  })

  it("a tasks draft whose metadata lines are in backticks keeps each task's requirements and what it waits for", () => {
    const base = '# Implementation Plan: Codes\n'
    const reply = `${base}\n- [ ] 1. Match a typed code\n  - \`_Requirements: 1.1, 2.3_\`\n- [ ] 2. Say why it was refused\n  - \`_Requirements: 5.1_\`\n  - \`_Depends: 1_\`\n`
    const { out } = apply(base, 'tasks', planSuggestions({ base, reply, kind: 'tasks' }), 'accept')
    expect(out).toContain('  - _Requirements: 1.1, 2.3_')
    expect(out).toContain('  - _Depends: 1_')
    // in another document code stays code
    expect(planSuggestions({ base: '# D\n', reply: '# D\n\n- `_Requirements: 1.1_`\n', kind: 'design' }).suggestions[0]!.markdown).toContain('`_Requirements: 1.1_`')
  })

  it('a tasks draft whose metadata lines stand beside the tasks has them in the tasks, where every reader looks for them', () => {
    const base = '# Implementation Plan: Codes\n'
    const reply = `${base}\n- [ ] 1. Match a typed code\n  - Fold it.\n_Requirements: 1.1, 2.3_\n\n- [ ] 2. Say why it was refused\n  - Name the reason.\n_Requirements: 5.1_\n_Depends: 1_\n`
    const { out } = apply(base, 'tasks', planSuggestions({ base, reply, kind: 'tasks' }), 'accept')
    expect(parseTasks(out).tasks.map((t) => [t.id, t.requirements, t.depends])).toEqual([
      ['1', ['1.1', '2.3'], []],
      ['2', ['5.1'], ['1']],
    ])
  })

  it('a one-line requirements document and the scripted answer: three suggestions, one per requirement', () => {
    const reply = parseSpecAgentDocumentReply(DRAFT_REPLY)!.markdown
    expect(reply).toBe(DRAFT)
    const plan = planSuggestions({ base: TITLE, reply, kind: 'requirements' })
    expect(plan.suggestions).toHaveLength(3)
    expect(plan.suggestions.map((s) => headingLevel(s.markdown))).toEqual([3, 3, 3])
    expect(plan.skipped).toBe(0)
    const accepted = apply(TITLE, 'requirements', plan, 'accept')
    expect(accepted.pending).toBe(TITLE)
    expect(accepted.made).toBe(3)
    expect(accepted.out).toBe(DRAFT)
    expect(lintEarsRequirements(parseRequirementsMd(accepted.out)).filter((d) => d.severity === 'error')).toEqual([])
    expect(apply(TITLE, 'requirements', plan, 'reject').out).toBe(TITLE)
  })

  it('a document from a template: the empty requirement filled in, and each further requirement a suggestion of its own', () => {
    const base = '# Requirements Document\n\n## Requirements\n\n### Requirement 1: <title>\n\n**User Story:** As a <role>\n\n#### Acceptance Criteria\n\n1. WHEN <trigger> THEN THE <system> SHALL <response>\n'
    const requirement = (n: number) => `### Requirement ${n}: Title ${n}\n\n**User Story:** As a user ${n}\n\n#### Acceptance Criteria\n\n1. WHEN ${n} THEN THE platform SHALL answer ${n}.\n`
    const reply = `# Requirements Document\n\n## Requirements\n\n${[1, 2, 3].map(requirement).join('\n')}\n## Behaviour and rules\n\nThe rules.\n`
    const plan = planSuggestions({ base, reply, kind: 'requirements' })
    expect(plan.suggestions.map((s) => [s.hunk.baseTo > s.hunk.baseFrom, s.markdown.split('\n')[0]])).toEqual([
      [true, '### Requirement 1: Title 1'],
      [true, '1. WHEN 1 THEN THE platform SHALL answer 1.'],
      [false, '### Requirement 2: Title 2'],
      [false, '### Requirement 3: Title 3'],
      [false, '## Behaviour and rules'],
    ])
    expect(apply(base, 'requirements', plan, 'accept')).toEqual({ pending: base, out: reply, made: 5, skipped: 0 })
    expect(apply(base, 'requirements', plan, 'reject').out).toBe(base)
  })

  it('an empty document: the whole answer, split at its second-level headings', () => {
    const reply = '# Requirements Document\n\n## Introduction\n\nWhy.\n\n## Requirements\n\n### Requirement 1\n\nText.\n'
    const plan = planSuggestions({ base: '', reply, kind: 'requirements' })
    expect(plan.suggestions.map((s) => s.markdown.split('\n')[0])).toEqual(['# Requirements Document', '## Introduction', '## Requirements'])
    const r = apply('', 'requirements', plan, 'accept')
    expect(r.out).toBe(reply)
  })

  describe('the first draft of a requirements document, with all of its requirements below one heading (QAL-1)', () => {
    const requirement = (n: number, word = 'Requirement') => `### ${word} ${n}: Title ${n}\n\n**User Story:** As a user ${n}\n\n#### Acceptance Criteria\n\n1. WHEN ${n} THEN THE platform SHALL answer ${n}.\n`
    const draft = (word?: string) => `# Requirements Document\n\n## Introduction\n\nWhy.\n\n## Requirements\n\nWhat it does.\n\n${[1, 2, 3, 4].map((n) => requirement(n, word)).join('\n')}\n## Open questions\n\nNone.\n`
    const firstLines = (reply: string, base = '# Requirements Document\n') => planSuggestions({ base, reply, kind: 'requirements' }).suggestions.map((s) => s.markdown.split('\n')[0]!)

    it('each requirement is a suggestion of its own, and so is their heading', () => {
      expect(firstLines(draft())).toEqual(['## Introduction', '## Requirements', '### Requirement 1: Title 1', '### Requirement 2: Title 2', '### Requirement 3: Title 3', '### Requirement 4: Title 4', '## Open questions'])
      const plan = planSuggestions({ base: '# Requirements Document\n', reply: draft(), kind: 'requirements' })
      expect(apply('# Requirements Document\n', 'requirements', plan, 'accept').out).toBe(draft())
      expect(apply('# Requirements Document\n', 'requirements', plan, 'reject').out).toBe('# Requirements Document\n')
    })

    it('in German and with ids that never change too; one requirement stays with its heading', () => {
      expect(firstLines(draft('Anforderung')).filter((line) => line.startsWith('### '))).toHaveLength(4)
      const stable = `# Requirements Document\n\n## Requirements\n\n### REQ-CHK-001: One\n\nText.\n\n### REQ-CHK-002: Two\n\nText.\n`
      expect(firstLines(stable)).toEqual(['## Requirements', '### REQ-CHK-001: One', '### REQ-CHK-002: Two'])
      expect(firstLines('# Requirements Document\n\n## Introduction\n\nWhy.\n\n## Requirements\n\n### Requirement 1\n\nText.\n')).toEqual(['## Introduction', '## Requirements'])
    })

    it('a numbered heading inside a requirement, and one in a code block, are parts of it', () => {
      const section = '## Requirements\n\n### Requirement 1: One\n\n#### 1.1 How it starts\n\nText.\n\n```md\n### Requirement 9: Not one\n```\n\n### Requirement 2: Two\n\n#### 2.1 How it ends\n\nText.'
      const parts = sectionApart(section)
      expect(parts.map((part) => part.split('\n')[0])).toEqual(['## Requirements', '### Requirement 1: One', '### Requirement 2: Two'])
      expect(parts.join('\n\n')).toBe(section)
    })

    it('a section with one requirement or none, and an empty one, stay as they are', () => {
      for (const section of ['## Requirements\n\n### Requirement 1\n\nText.', '## Introduction\n\nWhy.', '### Requirement 3: Alone', '']) expect(sectionApart(section)).toEqual([section])
      expect(requirementsApart({ baseFrom: 0, baseTo: 1, replyFrom: 0, replyTo: 2 }, ['### Requirement 1', '### Requirement 2'])).toHaveLength(1)
    })

    it('a design that lists requirements is cut at its own sections only', () => {
      const design = '# Design Document\n\n## Covers\n\n### Requirement 1\n\na\n\n### Requirement 2\n\nb\n'
      expect(planSuggestions({ base: '# Design Document\n', reply: design, kind: 'design' }).suggestions).toHaveLength(1)
    })
  })

  it('a tasks document with nested lines and requirement references, and a design with a diagram and a table', () => {
    const tasks = '# Implementation Plan\n\n- [ ] 1. Add the timer\n  - Start it on sign-in\n  - _Requirements: 1.1_\n- [ ] 2. Warn the person\n  - _Requirements: 1.2_\n'
    expect(apply('# Implementation Plan\n', 'tasks', planSuggestions({ base: '# Implementation Plan\n', reply: tasks, kind: 'tasks' }), 'accept').out).toBe(tasks)
    const design = '# Design Document\n\n## Overview\n\nA timer.\n\n## Architecture\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n| Part | Owner |\n|---|---|\n| Timer | web |\n'
    const plan = planSuggestions({ base: '# Design Document\n', reply: design, kind: 'design' })
    expect(plan.suggestions).toHaveLength(2)
    expect(apply('# Design Document\n', 'design', plan, 'accept').out).toBe(design)
  })
})

describe('the plan of a refine', () => {
  const BASE = DRAFT

  it('unchanged blocks make no suggestion; a changed block is one replacement; a removed one a deletion', () => {
    const reply = BASE.replace('WHEN 30 minutes pass', 'WHEN 20 minutes pass').replace(/\n### Requirement 3[\s\S]*$/, '\n')
    const plan = planSuggestions({ base: BASE, reply, kind: 'requirements' })
    const kinds = plan.suggestions.map((s) => (s.hunk.baseTo > s.hunk.baseFrom ? (s.hunk.replyTo > s.hunk.replyFrom ? 'replace' : 'delete') : 'insert'))
    expect(kinds).toEqual(['replace', 'delete'])
    const r = apply(BASE, 'requirements', plan, 'accept')
    expect(r.out).toBe(reply.replace(/\n+$/, '\n'))
    expect(apply(BASE, 'requirements', plan, 'reject').out).toBe(BASE)
  })

  it('an answer equal to the base makes nothing', () => {
    expect(planSuggestions({ base: BASE, reply: BASE, kind: 'requirements' }).suggestions).toEqual([])
  })

  it('a block a person changed while the agent worked is skipped; the others still apply', () => {
    const reply = BASE.replace('WHEN 30 minutes pass', 'WHEN 20 minutes pass').replace('show a warning', 'show a dialog')
    const plan = planSuggestions({ base: BASE, reply, kind: 'requirements' })
    expect(plan.suggestions.length).toBeGreaterThan(0)
    const r = apply(BASE, 'requirements', plan, 'accept', (doc) => {
      // a person rewrites the block the first change is in
      const found = A.findQuote(doc, 'requirements', { exact: 'WHEN 30 minutes pass', prefix: '', suffix: '' })
      A.edit(doc, 'requirements', (tr) => tr.insertText('XX', found.from!), 'person')
    })
    expect(r.skipped).toBe(1)
    expect(r.out).toContain('XX')
  })

  it('line endings: a CRLF base keeps CRLF in what is accepted', () => {
    const base = '# T\r\n\r\nOne.\r\n'
    const plan = planSuggestions({ base, reply: '# T\n\nOne.\n\nTwo.\n', kind: 'requirements' })
    expect(plan.suggestions).toHaveLength(1)
    expect(plan.suggestions[0]!.markdown).toBe('Two.\r\n')
    expect(apply(base, 'requirements', plan, 'accept').out).toBe('# T\r\n\r\nOne.\r\n\r\nTwo.\r\n')
  })

  it('unicode, right-to-left text, emoji and combining marks come back exactly', () => {
    const base = '# T\n\nمرحبا.\n'
    const reply = '# T\n\nمرحبا بالعالم 🌍.\n\nשלום é.\n'
    expect(apply(base, 'requirements', planSuggestions({ base, reply, kind: 'requirements' }), 'accept').out).toBe(reply)
  })

  it('duplicate identical paragraphs: the diff keeps their order, and a deletion takes the right one', () => {
    const base = '# T\n\nSame.\n\nMiddle.\n\nSame.\n'
    const reply = '# T\n\nSame.\n\nMiddle.\n'
    const plan = planSuggestions({ base, reply, kind: 'requirements' })
    expect(plan.suggestions).toHaveLength(1)
    expect(plan.suggestions[0]!.hunk).toMatchObject({ baseFrom: 3, baseTo: 4 })
    expect(apply(base, 'requirements', plan, 'accept').out).toBe(reply)
  })

  it('an insertion at the start of a document goes before its first block', () => {
    const base = 'First.\n'
    const reply = '# Title\n\nFirst.\n'
    expect(apply(base, 'requirements', planSuggestions({ base, reply, kind: 'requirements' }), 'accept').out).toBe(reply)
  })
})

describe('the plan of an Ask agent job (a selection)', () => {
  const BASE = '# T\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n'
  const REPLY = '# T\n\nFirst changed.\n\nSecond changed.\n\nThird changed.\n'

  it('only the blocks the selection touches become suggestions; the others are skipped', () => {
    const plan = planSuggestions({ base: BASE, reply: REPLY.replace('First changed', 'First changed').replace('Third changed', 'Third paragraph'), kind: 'requirements', selection: { exact: 'Second paragraph' } })
    expect(plan.suggestions).toHaveLength(1)
    expect(plan.suggestions[0]!.markdown).toBe('First changed.\n\nSecond changed.\n')
    const separate = planSuggestions({ base: BASE, reply: '# T\n\nFirst changed.\n\nSecond paragraph.\n\nThird changed.\n', kind: 'requirements', selection: { exact: 'Second paragraph' } })
    expect(separate.suggestions).toHaveLength(0)
    expect(separate.skipped).toBe(2)
  })

  it('a selection across two blocks, with its context, and one that is not in the base', () => {
    expect(selectedBlocks(BASE, 'requirements', { exact: 'paragraph.\nSecond', prefix: 'First ' })).toEqual({ first: 1, last: 2 })
    expect(selectedBlocks(BASE, 'requirements', { exact: 'nowhere' })).toBeNull()
    const plan = planSuggestions({ base: BASE, reply: REPLY, kind: 'requirements', selection: { exact: 'nowhere' } })
    expect(plan.suggestions).toEqual([])
    expect(plan.skipped).toBe(1)
  })

  it('an insertion right after the selected block counts as inside it', () => {
    const reply = '# T\n\nFirst paragraph.\n\nSecond paragraph.\n\nAdded.\n\nThird paragraph.\n'
    expect(planSuggestions({ base: BASE, reply, kind: 'requirements', selection: { exact: 'Second paragraph' } }).suggestions).toHaveLength(1)
    expect(planSuggestions({ base: BASE, reply, kind: 'requirements', selection: { exact: 'First paragraph' } }).suggestions).toHaveLength(0)
  })
})

describe('the parts', () => {
  it('blockKey ignores line endings and blank lines after a block', () => {
    expect(blockKey('One.\r\n\r\n')).toBe('One.')
    expect(blockKey('a\r\nb\n')).toBe('a\nb')
  })

  it('alignKeys finds a longest common subsequence, and keeps only the common ends past its cell limit', () => {
    expect(alignKeys(['a', 'b', 'c', 'd'], ['a', 'c', 'x', 'd'])).toEqual([[0, 0], [2, 1], [3, 3]])
    expect(alignKeys([], ['a'])).toEqual([])
    const many = Array.from({ length: 2100 }, (_, i) => `b${i}`)
    const other = Array.from({ length: 2100 }, (_, i) => `c${i}`)
    expect(alignKeys(['x', ...many, 'y'], ['x', ...other, 'y'])).toEqual([[0, 0], [2101, 2101]])
  })

  it('diffBlocks gives inserts, deletes and replacements in order', () => {
    expect(diffBlocks(['a\n', 'b\n'], ['a\n', 'x\n', 'b\n'])).toEqual([{ baseFrom: 1, baseTo: 1, replyFrom: 1, replyTo: 2 }])
    expect(diffBlocks(['a\n', 'b\n', 'c\n'], ['a\n', 'c\n'])).toEqual([{ baseFrom: 1, baseTo: 2, replyFrom: 1, replyTo: 1 }])
    expect(diffBlocks(['a\n'], ['b\n'])).toEqual([{ baseFrom: 0, baseTo: 1, replyFrom: 0, replyTo: 1 }])
  })

  it('splitReplacement keeps as many sections in the replacement as the replaced blocks have headings', () => {
    const run = { baseFrom: 0, baseTo: 2, replyFrom: 0, replyTo: 5 }
    const split = (base: string[], reply: string[]) => splitReplacement(run, base, reply).map((h) => [h.baseFrom, h.baseTo, h.replyFrom, h.replyTo])
    expect(split(['## Goals', 'a'], ['## Aims', '### Now', 'b', '## Limits', 'c'])).toEqual([[0, 2, 0, 3], [2, 2, 3, 5]])
    expect(split(['a', 'b'], ['c', 'd', '#### More', '## Limits', 'e'])).toEqual([[0, 2, 0, 2], [2, 2, 2, 5]])
    expect(split(['a', 'b'], ['## Aims', '### Now', 'c', '## Limits', 'd'])).toEqual([[0, 2, 0, 3], [2, 2, 3, 5]])
    expect(split(['a', 'b'], ['c', 'd', 'e', 'f', 'g'])).toEqual([[0, 2, 0, 5]])
  })

  it('splitInsertion splits only insertions, before each heading of the run\'s top level', () => {
    const reply = ['## A\n', 'text\n', '### B\n', '## C\n', 'more\n']
    expect(splitInsertion({ baseFrom: 0, baseTo: 0, replyFrom: 0, replyTo: 5 }, reply).map((h) => [h.replyFrom, h.replyTo])).toEqual([[0, 3], [3, 5]])
    expect(splitInsertion({ baseFrom: 0, baseTo: 1, replyFrom: 0, replyTo: 5 }, reply)).toHaveLength(1)
    expect(splitInsertion({ baseFrom: 0, baseTo: 0, replyFrom: 0, replyTo: 2 }, ['p\n', 'q\n'])).toHaveLength(1)
    const spans = (reply: string[]) => splitInsertion({ baseFrom: 0, baseTo: 0, replyFrom: 0, replyTo: reply.length }, reply).map((h) => [h.replyFrom, h.replyTo])
    // a new requirement keeps its own subheading: one suggestion
    expect(spans(['### Requirement 2\n', 'Story.\n', '#### Acceptance Criteria\n', '1. WHEN x THEN y\n'])).toEqual([[0, 4]])
    // two new requirements: two suggestions; a heading above the first one's level splits too
    expect(spans(['### R2\n', 'a\n', '#### AC\n', '1. x\n', '### R3\n', 'b\n', '## Glossary\n', 'c\n'])).toEqual([[0, 4], [4, 6], [6, 8]])
    // a run that starts with text (or the document's title) splits at the smallest heading level after it
    expect(spans(['p\n', '### R2\n', '#### AC\n', '### R3\n'])).toEqual([[0, 1], [1, 3], [3, 4]])
    expect(spans(['# Requirements Document\n', '## Introduction\n', 'p\n', '## Requirements\n', '### R1\n'])).toEqual([[0, 1], [1, 3], [3, 5]])
    expect(headingLevel('    # code')).toBe(0)
    expect(headingLevel('#hashtag')).toBe(0)
  })
})

describe('the language of the document (LNG-3)', () => {
  const FRONT = '---\nlanguage: de\n---\n\n'
  const TITLE_DE = '# Anforderungsdokument: Kasse\n'
  const REQUIREMENT = '\n### Anforderung 1: Zahlen\n\n#### Akzeptanzkriterien\n\n1. WENN der Kunde zahlt, MUSS die Kasse die Bestellnummer anzeigen\n'

  it('an answer without the line that says it, or with another language, leaves the line as it is', () => {
    for (const written of ['', FRONT, '---\nlanguage: fr\n---\n\n']) {
      const base = FRONT + TITLE_DE
      const plan = planSuggestions({ base, reply: written + TITLE_DE + REQUIREMENT, kind: 'requirements' })
      expect(plan.suggestions).toHaveLength(1)
      expect(apply(base, 'requirements', plan, 'accept').out).toBe(base + REQUIREMENT)
      expect(apply(base, 'requirements', plan, 'reject').out).toBe(base)
    }
  })

  it('an answer that writes one for a document without one suggests its text only', () => {
    const plan = planSuggestions({ base: TITLE_DE, reply: FRONT + TITLE_DE + REQUIREMENT, kind: 'requirements' })
    expect(apply(TITLE_DE, 'requirements', plan, 'accept').out).toBe(TITLE_DE + REQUIREMENT)
  })
})
