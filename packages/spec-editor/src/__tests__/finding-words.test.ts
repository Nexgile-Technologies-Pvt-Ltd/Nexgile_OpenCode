import { describe, expect, test } from 'bun:test'
import { findingWords } from '../finding-words.ts'

const DOC = `# Requirements Document: Sign-in

## Introduction

Sign in with a code.

## Requirements

### Requirement 1: Codes

**User Story:** As a user, I want a code, so that I can sign in.

#### Acceptance Criteria

1. WHEN a user asks for a code THEN THE system SHALL send it within 10 seconds.
2. IF the code is wrong THEN THE system SHALL say so.

### Requirement 2: Limits

#### Acceptance Criteria

1. WHEN five codes are wrong THEN THE system SHALL lock the account.
`
const LINES = DOC.split('\n')
const INTRO = LINES.indexOf('Sign in with a code.')

describe('findingWords', () => {
  const read = findingWords(DOC)

  test('a criterion before its requirement before its line', () => {
    expect(read.keyOf({ criterionId: '1.2', requirementId: '1', line: 0 })).toBe(read.keyOf({ criterionId: '1.2' }))
    expect(read.keyOf({ requirementId: '1', line: 0 })).toBe(read.keyOf({ requirementId: '1' }))
    expect(new Set([read.keyOf({ criterionId: '1.1' }), read.keyOf({ criterionId: '1.2' }), read.keyOf({ requirementId: '1' }), read.keyOf({ requirementId: '2' }), read.keyOf({ line: INTRO })]).size).toBe(5)
    for (const place of [{}, { criterionId: '9.9' }, { requirementId: '9' }, { line: 400 }]) expect(read.keyOf(place)).toBeNull()
  })

  test('other words have another key, also of the requirement around them; more space and lines above have not', () => {
    const other = findingWords(DOC.replace('within 10 seconds', 'within 20 seconds'))
    expect(other.keyOf({ criterionId: '1.1' })).not.toBe(read.keyOf({ criterionId: '1.1' }))
    expect(other.keyOf({ requirementId: '1' })).not.toBe(read.keyOf({ requirementId: '1' }))
    expect(other.keyOf({ criterionId: '1.2' })).toBe(read.keyOf({ criterionId: '1.2' }))
    expect(other.keyOf({ requirementId: '2' })).toBe(read.keyOf({ requirementId: '2' }))
    const moved = findingWords(DOC.replace('## Introduction\n', '## Introduction\n\nTwo lines more.\n\nAnd one.\n').replace('IF the code is wrong', 'IF  the code   is wrong'))
    for (const place of [{ criterionId: '1.1' }, { criterionId: '1.2' }, { requirementId: '1' }, { requirementId: '2' }]) expect(moved.keyOf(place)).toBe(read.keyOf(place))
  })

  test('a line is found by its words: where they stand now, the nearest of several, nowhere once they are gone', () => {
    const words = read.keyOf({ line: INTRO })!
    expect(findingWords(`First.\n\n${DOC}`).lineOf(words, INTRO)).toBe(INTRO + 2)
    expect(findingWords(`Sign in with a code.\n\n${DOC}`).lineOf(words, INTRO)).toBe(INTRO + 2)
    expect(findingWords(DOC.replace('Sign in with a code.', 'Sign in with a passkey.')).lineOf(words, INTRO)).toBeNull()
  })
})
