/** SGN-6: how a shared requirement and its newer versions get into a document. */
import { describe, expect, test } from 'bun:test'
import { decideSuggestion, serializeSpecDoc, suggestionsIn, yjsAdapter } from '@nexgile/spec-editor'
import { placedAs, requirementTextOf } from '@nexgile/spec-model/shared-requirements'
import { mergedText, newRequirementAt, writeRequirement } from '../change.ts'

const ID = '0192a000-0000-7000-8000-000000000001'
const KIND = 'requirements'

/** The document with the suggestion's marks, and as it is once that is accepted. */
function written(markdown: string, anchor: string, wanted: string | null) {
  const doc = yjsAdapter.fromMarkdown(markdown, KIND)
  let ok = false
  yjsAdapter.edit(doc, KIND, (tr) => void (ok = writeRequirement(tr, ID, KIND, anchor, wanted)), 'test')
  const s = suggestionsIn(yjsAdapter.read(doc, KIND), ID).get(ID)
  const pending = yjsAdapter.toMarkdown(doc, KIND)
  yjsAdapter.edit(doc, KIND, (tr) => void decideSuggestion(tr, ID, 'accept'), 'test')
  return { ok, deleted: s?.deleted ?? null, inserted: s?.inserted ?? null, whole: s?.parts.some((p) => p.block) ?? false, pending, accepted: yjsAdapter.toMarkdown(doc, KIND) }
}

const requirement = (id: string, chars: number, more = '') => `### Requirement ${id}: Passwords

**User Story:** As a person, I want a safe account, so that nobody else gets in.

#### Acceptance Criteria

1. WHEN a person sets a password THE SYSTEM SHALL refuse one with fewer than ${chars} characters.
2. IF it is refused THEN THE SYSTEM SHALL say why.${more}
`
const document = (chars: number, more = '') => `# Requirements: Shop

## Requirements

### Requirement 1: Search

Text.

${requirement('2', chars, more)}
---

### Requirement 3: Pay

Text.
`

describe('writeRequirement', () => {
  test('a changed number is suggested as that number, and the text stays until somebody accepts it', () => {
    const w = written(document(12), '2', requirement('2', 14))
    expect(w).toMatchObject({ ok: true, deleted: '12', inserted: '14', whole: false, pending: document(12), accepted: document(14) })
  })

  test('a paragraph more is suggested as that paragraph, inside the requirement', () => {
    const w = written(document(12), '2', `${requirement('2', 12)}\nSee the policy.\n`)
    expect(w).toMatchObject({ ok: true, deleted: '', inserted: 'See the policy.', accepted: document(12).replace('say why.\n', 'say why.\n\nSee the policy.\n') })
  })

  test('nothing is written where it says so already, or where the requirement is not', () => {
    expect(written(document(14), '2', requirement('2', 14))).toMatchObject({ ok: false, inserted: null, accepted: document(14) })
    expect(written(document(14), '9', requirement('9', 14))).toMatchObject({ ok: false, inserted: null, accepted: document(14) })
  })

  test('taking it out leaves its neighbours', () => {
    const w = written(document(12), '2', null)
    expect(w.ok).toBe(true)
    expect(w.pending).toBe(document(12))
    expect(w.accepted).toContain('### Requirement 1: Search\n\nText.\n')
    expect(w.accepted).not.toContain('Passwords')
    expect(w.accepted).toContain('### Requirement 3: Pay')
  })

  test('the second one with a number is the second one', () => {
    const twice = `${requirement('2', 12)}\n${requirement('2', 12)}`
    expect(written(twice, '2~2', requirement('2', 14)).accepted).toBe(`${requirement('2', 12)}\n${requirement('2', 14)}`)
  })
})

describe('mergedText', () => {
  const [old, now] = [requirement('2', 12), requirement('2', 14)]

  test('only what the publishing side changed is changed', () => {
    expect(mergedText(old, now, old)).toBe(now)
    const own = requirement('2', 12, '\n3. THE SYSTEM SHALL ask for a second factor.')
    expect(mergedText(old, now, own)).toBe(requirement('2', 14, '\n3. THE SYSTEM SHALL ask for a second factor.'))
    // its title and its story are the place's own
    const renamed = old.replace(': Passwords', ': Safe passwords').replace('a safe account', 'my data safe')
    expect(mergedText(old, now, renamed)).toBe(renamed.replace('12', '14'))
  })

  test('a place that says it already stays, also when only a part of it does', () => {
    expect(mergedText(old, now, now)).toBe(now)
    const both = now.replace('say why', 'say how')
    expect(mergedText(old, both, now)).toBe(both)
  })

  test('lines that come and go', () => {
    const third = '\n3. THE SYSTEM SHALL log it.'
    expect(mergedText(old, requirement('2', 12, third), old)).toBe(requirement('2', 12, third))
    expect(mergedText(requirement('2', 12, third), old, requirement('2', 12, third))).toBe(old)
    expect(mergedText('### A\n', '### A\n\nOne.\n', '### A\n')).toBe('### A\n\nOne.\n')
  })

  test('a line that both sides changed has no answer', () => {
    expect(mergedText(old, now, old.replace('12', '20'))).toBeNull()
  })
})

describe('newRequirementAt', () => {
  const at = (markdown: string, standard: 'numbered' | 'stable' = 'numbered') => newRequirementAt(yjsAdapter.read(yjsAdapter.fromMarkdown(markdown, KIND), KIND), standard, 'en')

  test('after the last requirement, before what follows, with the next number of the document', () => {
    const doc = `${document(12)}\n## Behaviour and rules\n\n- One.\n`
    const read = yjsAdapter.read(yjsAdapter.fromMarkdown(doc, KIND), KIND)
    const place = newRequirementAt(read, 'stable', 'en')
    expect(place).toMatchObject({ id: '4', level: 3 })
    expect(serializeSpecDoc(read.cut(place.at), { eol: '\n', finalNewline: true })).toStartWith('## Behaviour and rules')
  })

  test('a document with stable IDs goes on with them, and an empty one follows the project', () => {
    expect(at('# Requirements: Shop\n\n### REQ-SHP-007: A\n')).toMatchObject({ id: 'REQ-SHP-008', level: 3 })
    expect(at('# Requirements: Web shop\n\n## Requirements\n\nNone yet.\n', 'stable')).toMatchObject({ id: 'REQ-WS-001', level: 3 })
    expect(at('')).toMatchObject({ id: '1', level: 2 })
  })

  test('the number of one that waits as a suggestion is taken', () => {
    const doc = yjsAdapter.fromMarkdown(document(12), KIND)
    const place = newRequirementAt(yjsAdapter.read(doc, KIND), 'numbered', 'en')
    yjsAdapter.edit(doc, KIND, (tr) => {
      const block = yjsAdapter.read(yjsAdapter.fromMarkdown(`### Requirement ${place.id}: New\n`, KIND), KIND).child(0)
      tr.insert(place.at, tr.doc.type.schema.nodeFromJSON({ ...block.toJSON(), attrs: { ...block.attrs, suggestion: `insert:${ID}` } }))
    }, 'test')
    expect(newRequirementAt(yjsAdapter.read(doc, KIND), 'numbered', 'en').id).toBe('5')
  })
})

test('a requirement of a document with stable IDs in one with numbers, and its next version', () => {
  const source = (n: number) => `# Requirements: Security\n\n## REQ-SEC-003: Passwords\n\n### Acceptance Criteria\n\n1. THE SYSTEM SHALL refuse a password with fewer than ${n} characters (AC-SEC-003.1).\n`
  const [v1, v2] = [requirementTextOf(source(12), 'REQ-SEC-003')!, requirementTextOf(source(14), 'REQ-SEC-003')!]
  const place = { id: '4', level: 3, language: 'en' as const }
  const here = `${document(12)}\n${placedAs(v1, place)}`
  const wanted = mergedText(placedAs(v1, place), placedAs(v2, place), requirementTextOf(here, '4')!.markdown)
  expect(written(here, '4', wanted)).toMatchObject({ deleted: '12', inserted: '14', accepted: `${document(12)}\n${placedAs(v2, place)}` })
})
