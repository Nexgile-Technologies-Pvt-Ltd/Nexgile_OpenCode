/** WHL-7: which other pages of the product a page is held against. */
import { describe, expect, test } from 'bun:test'
import { fitting, pagesThatTouch, requirementsText, type PageBeside } from '../check-beside.ts'

const page = (title: string, criterion: string, more: Partial<PageBeside> = {}): PageBeside => ({
  id: title, title, kind: 'feature', isNear: false,
  markdown: `# ${title}\n\n## Overview\n\nWhat ${title.length} people do.\n\n## Requirements\n\n### REQ-A-001: Rule of ${title}\n\n#### Acceptance Criteria\n\n1. ${criterion}\n`, ...more,
})
const OWN = page('Receiving invoices', 'WHEN an invoice comes in THEN THE system SHALL pass it on, see [[Spotting doubles]].')

describe('the pages beside a page', () => {
  test('those that it names or that name it, then those at the same place of the tree, and no others', () => {
    const others = [
      page('Paying invoices', 'WHEN it is due THEN THE system SHALL pay.'),
      page('Suppliers', 'WHEN one is new THEN THE system SHALL ask.', { isNear: true }),
      page('Reminders', 'WHEN receiving invoices takes long THEN THE system SHALL say so.'),
      page('Spotting doubles', 'WHEN receiving invoices finds a double THEN THE system SHALL hold it.', { isNear: true }),
      // a word that stands in every text
      page('it', 'WHEN one is here THEN THE system SHALL stay.'),
    ]
    expect(pagesThatTouch(OWN, others).map((p) => p.title)).toEqual(['Spotting doubles', 'Reminders', 'Suppliers'])
  })
  test('their requirements alone, and only as many as fit beside the page; one that is too long lets a shorter one in', () => {
    expect(requirementsText(OWN)).toBe('Rule of Receiving invoices\n- WHEN an invoice comes in THEN THE system SHALL pass it on, see [[Spotting doubles]].')
    expect(requirementsText({ kind: 'feature', markdown: '# Later\n\nNothing is decided.' })).toBe('')
    const long = page('Long', Array.from({ length: 60 }, (_, i) => `${i === 0 ? '' : `${i + 1}. `}WHEN ${'word '.repeat(90)}${i} THEN THE system SHALL end.`).join('\n'))
    expect(fitting([page('First', 'WHEN one THEN THE system SHALL do.'), long, page('Second', 'WHEN two THEN THE system SHALL do.')]).map((p) => p.title)).toEqual(['First', 'Second'])
    expect(fitting(Array.from({ length: 20 }, (_, i) => page(`Page ${i}`, 'WHEN one THEN THE system SHALL do.')))).toHaveLength(6)
  })
})
