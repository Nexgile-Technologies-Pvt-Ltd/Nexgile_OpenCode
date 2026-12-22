/** SAG-07 M2: the code search query of a design draft. */
import { describe, expect, test } from 'bun:test'
import { CODE_QUERY_MAX_CHARS, codeQueryOf } from '../code-query.ts'

const doc = (target: 'requirements' | 'bugfix' | 'design' | 'tasks' | 'steering-tech', markdown: string) => ({ target, markdown })

describe('codeQueryOf', () => {
  test("the spec's name, then the design's headings, then the requirements', each once, without the generic ones", () => {
    const q = codeQueryOf('Session timeout', [
      doc('requirements', '# Requirements Document\n\n## Introduction\n\n## Requirements\n\n### Requirement 1\n\n#### Acceptance Criteria\n\n### Idle logout\n\n### Session timeout\n'),
      doc('design', '# Design Document\n\n## Overview\n\n## Token refresh middleware\n\n## Error Handling\n'),
      doc('tasks', '# Tasks\n\n## Wire the cron job\n'),
      doc('steering-tech', '# Tech\n\n## Kubernetes cluster\n'),
    ])
    expect(q).toBe('Session timeout Token refresh middleware Error Handling Idle logout')
  })

  test('a numbered label in front of a heading is dropped, so the same words are not searched twice', () => {
    const q = codeQueryOf('Idle stop warning', [
      doc('requirements', '# Requirements\n\n### Requirement 1: Idle stop warning\n\n### Requirement 2. Keep running button\n\n### Task 3 - Activity ping\n\n### Requirement 4\n\n### Phase 2 rollout\n'),
    ])
    expect(q).toBe('Idle stop warning Keep running button Activity ping rollout')
  })

  test('a heading in a fenced code block is not a heading, and Markdown marks are dropped', () => {
    const q = codeQueryOf('x', [doc('design', '## `parseMentions` and **mention** parser\n\n```bash\n# install the cli\nnpm i\n```\n\n~~~\n# not this\n~~~\n')])
    expect(q).toBe('x parseMentions and mention parser')
  })

  test(`is at most ${CODE_QUERY_MAX_CHARS} characters, whole headings only`, () => {
    const headings = Array.from({ length: 80 }, (_, i) => `## Payment webhook retry ${i}`).join('\n')
    const q = codeQueryOf('Payments', [doc('design', headings)])
    expect(q.length).toBeLessThanOrEqual(CODE_QUERY_MAX_CHARS)
    expect(q.startsWith('Payments Payment webhook retry 0 Payment webhook retry 1')).toBe(true)
    expect(q.endsWith('retry')).toBe(false)
  })

  test('nothing to search with gives an empty query', () => {
    expect(codeQueryOf('', [])).toBe('')
    expect(codeQueryOf('Design', [doc('design', '# Design\n\n## Overview\n\n## Testing Strategy\n')])).toBe('')
  })

  test('LNG-3: the headings every German or French document starts with say nothing either', () => {
    const german = [
      doc('design', '# Designdokument: Kasse\n\n## Überblick\n\n## Zahlungsdienst\n\n## Fehlerbehandlung\n\n## Teststrategie\n'),
      doc('requirements', '---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\n\n## Einleitung\n\n### Anforderung 1: Gutschein einlösen\n\n#### Akzeptanzkriterien\n\n### Anforderung 2\n'),
    ]
    expect(codeQueryOf('Kasse', german)).toBe('Kasse Zahlungsdienst Gutschein einlösen')
    expect(codeQueryOf('Caisse', [doc('requirements', "# Document d'exigences : Caisse\n\n## Exigences\n\n### Exigence 1 : Bon d'achat\n\n#### Critères d'acceptation\n")])).toBe("Caisse Bon d'achat")
  })
})
