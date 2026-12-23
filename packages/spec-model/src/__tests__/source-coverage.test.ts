// TRC-7: which requirements have no source, in both ID styles, and the finding of the checks.
import { describe, expect, test } from 'bun:test'
import { runSpecChecks } from '../checks.ts'
import { buildRequirementsTemplate } from '../ears.ts'
import { sourceAnchorsOf } from '../source-anchors.ts'
import { requirementPlacesOf, SPEC_NO_SOURCE, withoutSource } from '../source-coverage.ts'

const NUMBERED = `# Requirements Document

## Introduction

Refunds.

## Requirements

### Requirement 1: Refund a sale

**User Story:** As a clerk, I want to refund a sale, so that the customer gets the money back.

#### Acceptance Criteria

1. WHEN a clerk refunds a sale THEN THE shop SHALL pay the money back.
2. IF the sale is older than 14 days THEN THE shop SHALL refuse the refund.

### Requirement 2: Tell the customer

#### Acceptance Criteria

1. WHEN a refund is paid THEN THE shop SHALL send an email.
`

const STABLE = NUMBERED.replace('### Requirement 1: Refund a sale', '### REQ-REF-001: Refund a sale').replace('### Requirement 2: Tell the customer', '### REQ-REF-002: Tell the customer')

const missing = (markdown: string, sourced: string[]) => withoutSource(requirementPlacesOf(markdown), new Set(sourced)).map((r) => r.id)

describe('requirements without a source', () => {
  test('a source on the requirement, on one criterion or on a heading inside it is enough, with numbers and with stable IDs', () => {
    expect(missing(NUMBERED, [])).toEqual(['1', '2'])
    expect(missing(NUMBERED, ['1'])).toEqual(['2'])
    expect(missing(NUMBERED, ['1.2'])).toEqual(['2'])
    expect(missing(NUMBERED, ['1.2', '2.1'])).toEqual([])
    expect(missing(NUMBERED, ['#acceptance-criteria-1'])).toEqual(['1'])
    expect(missing(STABLE, [])).toEqual(['REQ-REF-001', 'REQ-REF-002'])
    expect(missing(STABLE, ['AC-REF-001.2'])).toEqual(['REQ-REF-002'])
    expect(missing(STABLE, ['REQ-REF-002'])).toEqual(['REQ-REF-001'])
    // the number of the other style is no place of this document
    expect(missing(STABLE, ['1.2'])).toEqual(['REQ-REF-001', 'REQ-REF-002'])
  })

  test('a source of the introduction or of the heading above the requirements is none of a requirement', () => {
    expect(missing(NUMBERED, ['#introduction', '#requirements'])).toEqual(['1', '2'])
  })

  test('two requirements with one number are two', () => {
    const twice = NUMBERED.replace('### Requirement 2: Tell the customer', '### Requirement 1: Tell the customer')
    expect(requirementPlacesOf(twice).map((r) => [r.id, r.places.filter((p) => !p.startsWith('#'))])).toEqual([
      ['1', ['1', '1.1', '1.2']],
      ['1~2', ['1~2', '1.1~2']],
    ])
    expect(missing(twice, ['1.1~2'])).toEqual(['1'])
    expect(missing(twice, ['1.1'])).toEqual(['1~2'])
  })

  test("the template's own requirement is none yet, in every language; one with a title or a written criterion is", () => {
    for (const [language, requirementIds] of [['en', 'numbered'], ['de', 'stable'], ['fr', 'numbered']] as const) {
      const template = buildRequirementsTemplate({ featureName: 'Refunds', standard: { requirementIds, terminology: true, behaviourRules: true, language } })
      expect(sourceAnchorsOf(template, 'requirements').filter((a) => a.kind === 'requirement')).toHaveLength(1)
      expect(requirementPlacesOf(template)).toEqual([])
    }
    const template = buildRequirementsTemplate({ featureName: 'Refunds' })
    expect(requirementPlacesOf(template.replace('<requirement title>', 'Refund a sale')).map((r) => r.id)).toEqual(['1'])
    expect(requirementPlacesOf('# R\n\n## Requirements\n\n### Requirement 1: <requirement title>\n\n#### Acceptance Criteria\n\n1. WHEN a clerk refunds THEN THE shop SHALL pay.\n').map((r) => r.id)).toEqual(['1'])
    // a requirement without any criterion counts by its title
    expect(requirementPlacesOf('# R\n\n## Requirements\n\n### Requirement 1: Refund a sale\n').map((r) => r.id)).toEqual(['1'])
  })

  test('the checks say it only when they are told which places have a source', () => {
    const run = (sourced?: string[]) => runSpecChecks([{ kind: 'requirements', markdown: NUMBERED }], sourced ? { sourced } : {}).findings.filter((f) => f.code === SPEC_NO_SOURCE)
    expect(run()).toEqual([])
    expect(run(['1.1', '2'])).toEqual([])
    expect(run(['1.1'])).toEqual([
      {
        code: SPEC_NO_SOURCE,
        source: 'sources',
        severity: 'warning',
        file: 'requirements',
        line: 18,
        message: 'Requirement 2 has no source: neither it nor any of its criteria says where it comes from.',
        messageKey: 'specs.sources.without.finding',
        values: { id: '2' },
        anchor: '2',
      },
    ])
    // a bug report is not asked for one
    expect(runSpecChecks([{ kind: 'bugfix', markdown: '# Bug\n\n## Expected Behavior\n\n1. WHEN a THEN THE b SHALL c.\n' }], { sourced: [] }).findings.filter((f) => f.code === SPEC_NO_SOURCE)).toEqual([])
  })

  test('5,000 criteria are read in a moment', () => {
    const big = `# R\n\n## Requirements\n\n${Array.from({ length: 1000 }, (_, r) => `### Requirement ${r + 1}: Rule ${r + 1}\n\n#### Acceptance Criteria\n\n${Array.from({ length: 5 }, (__, c) => `${c + 1}. WHEN the event ${r}.${c} happens THEN THE shop SHALL write line ${r * 5 + c}.`).join('\n')}\n`).join('\n')}`
    const started = performance.now()
    expect(requirementPlacesOf(big)).toHaveLength(1000)
    const ms = performance.now() - started
    if (process.env.COVERAGE_MS) console.log(`5,000 criteria: ${Math.round(ms)} ms`)
    expect(ms).toBeLessThan(2_000)
  })
})
