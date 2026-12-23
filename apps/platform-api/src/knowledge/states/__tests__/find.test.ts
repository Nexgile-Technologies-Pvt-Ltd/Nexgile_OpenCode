/** REG-3: what a file says of itself. The phrases are made up; each list has English and German ones. */
import { describe, expect, test } from 'bun:test'
import { findState, FIRST_PAGE_CHARS, startOf, stateInName } from '../find.ts'

const NAME = 'refunds.docx'
const inText = (text: string) => findState(NAME, text)
const BODY = '\n\nCustomers may return goods within 14 days. Refunds are paid to the card that was used.'

describe('a draft', () => {
  test.each([
    ['DRAFT', 'DRAFT'],
    ['Draft v0.3', 'Draft v0.3'],
    ['Draft for internal review', 'Draft for internal review'],
    ['WORKING DRAFT, NOT FOR DISTRIBUTION', 'WORKING DRAFT, NOT FOR DISTRIBUTION'],
    ['# Refund policy (draft)', 'draft'],
    ['# [DRAFT] Refund policy', 'DRAFT'],
    ['Refund policy | Second draft | 4 May 2026', 'Second draft'],
    ['Refund policy DRAFT 3', 'DRAFT'],
    ['# Draft policy on refunds', 'Draft policy on refunds'],
    ['Draft: Refund policy', 'Draft'],
    ['**Status:** Draft', 'Status: Draft'],
    ['Document status: in review', 'in review'],
    ['| Version | 0.3 | Status | Draft |', 'Status: Draft'],
    ['| Document | Version | Status |\n| --- | --- | --- |\n| Refunds | 0.3 | In progress |', 'Status: In progress'],
    ['This document is a working draft and will change.', 'This document is a working draft'],
    ['ENTWURF', 'ENTWURF'],
    ['Entwurf, Stand 12.03.2026', 'Entwurf, Stand 12.03.2026'],
    ['Arbeitsfassung 0.4', 'Arbeitsfassung 0.4'],
    ['Entwurf – nicht zur Weitergabe', 'Entwurf – nicht zur Weitergabe'],
    ['# Erstattungsrichtlinie (Entwurf)', 'Entwurf'],
    ['Dokumentstatus: in Bearbeitung', 'Dokumentstatus: in Bearbeitung'],
    ['Noch nicht freigegeben', 'Noch nicht freigegeben'],
    ['Dieses Dokument ist noch ein Entwurf.', 'Dieses Dokument ist noch ein Entwurf'],
    ['# Entwurf einer Richtlinie zur Erstattung', 'Entwurf einer Richtlinie zur Erstattung'],
  ])('%s', (text, words) => {
    expect(inText(text + BODY)).toEqual({ state: 'draft', words, place: text.startsWith('Document status:') ? 'properties' : 'first_page' })
  })
})

describe('replaced', () => {
  test.each([
    ['SUPERSEDED', 'SUPERSEDED'],
    ['Superseded by policy P-12', 'Superseded by policy P-12'],
    ['Replaced by: POL-12, Refunds 2026', 'Replaced by: POL-12, Refunds 2026'],
    ['This policy has been superseded by the refund policy of 2026.', 'This policy has been superseded by the refund policy of 2026'],
    ['This version is no longer valid.', 'This version is no longer valid'],
    ['No longer in force since 1 May 2026', 'No longer in force since 1 May 2026'],
    ['Status: Obsolete', 'Status: Obsolete'],
    ['| Status | Archived |', 'Status: Archived'],
    ['UNGÜLTIG', 'UNGÜLTIG'],
    ['Ersetzt durch Richtlinie R-12', 'Ersetzt durch Richtlinie R-12'],
    ['Nicht mehr gültig seit 01.05.2026', 'Nicht mehr gültig seit 01.05.2026'],
    ['Dieses Dokument wurde durch die Richtlinie R-12 ersetzt.', 'Dieses Dokument wurde durch die Richtlinie R-12 ersetzt'],
    ['Status: veraltet', 'Status: veraltet'],
  ])('%s', (text, words) => expect(inText(text + BODY)).toEqual({ state: 'replaced', words, place: 'first_page' }))
})

describe('neither', () => {
  test.each([
    'This is not a draft.',
    'This document is not a draft.',
    'This is NOT a DRAFT.',
    'This document is no longer a draft.',
    'The first draft of the contract is due in May.',
    'Draft beer is sold at the bar.',
    'The bank draft must be signed by two people.',
    'A person drafts the answer, and another one approves it.',
    '## Draft',
    '| 0.1 | 3 May 2026 | First draft | A. Author |\n| 1.0 | 9 May 2026 | Approved | B. Author |',
    '| Requirement | Status |\n| --- | --- |\n| R1 | Draft |\n| R2 | Approved |',
    'This policy supersedes version 2 and replaces the refund rules of 2024.',
    'The old pump was replaced by a new one.',
    'Passwords that are no longer valid are deleted after 30 days.',
    'This document has not been superseded.',
    'Status: Approved',
    'State: Texas',
    '## Obsolete',
    'Kein Entwurf',
    'Dies ist kein Entwurf mehr.',
    '## Entwurf',
    'Der Entwurf des Systems folgt aus den Anforderungen.',
    'Das Entwurfsmuster Beobachter wird verwendet.',
    'Ungültige Eingaben werden abgelehnt.',
    'Dieses Dokument ersetzt die Version 2 vom 01.05.2024.',
    'Dieses Dokument wurde nicht ersetzt.',
    'Stand: 12.03.2026',
  ])('%s', (text) => expect(inText(text + BODY)).toBeNull())
})

describe('where it stands', () => {
  test('a page header, with other things in it', () => {
    expect(inText(`Page header: ACME Ltd. | DRAFT | Page 1 of 4\n\n# Refund policy${BODY}`)).toEqual({ state: 'draft', words: 'DRAFT', place: 'header' })
    expect(inText(`Page header: Policy 7 / DRAFT\n\nRefunds.`)).toEqual({ state: 'draft', words: 'DRAFT', place: 'header' })
    expect(inText(`Page watermark: ENTWURF\n\nText.`)).toEqual({ state: 'draft', words: 'ENTWURF', place: 'header' })
    expect(inText(`Page footer: Internal, not a draft\n\nText.`)).toBeNull()
  })

  test('a header that says both means that it is replaced', () => {
    expect(inText('Page header: DRAFT, superseded by policy 12\n\n# Refund policy')).toEqual({ state: 'replaced', words: 'superseded by policy 12', place: 'header' })
  })

  test('the status in the file’s properties', () => {
    expect(inText('Document status: Draft\n\n# Refund policy')).toEqual({ state: 'draft', words: 'Draft', place: 'properties' })
    expect(inText('Document status: Final\n\n# Refund policy')).toBeNull()
  })

  test('a field that says "approved" outweighs a word in the text or the name, not one in the header', () => {
    expect(findState('refunds draft.docx', 'Status: Approved\n\nDraft for review')).toBeNull()
    expect(findState(NAME, 'Page watermark: DRAFT\n\nStatus: Approved')).toMatchObject({ place: 'header' })
    expect(findState(NAME, 'Status: Approved\n\nSuperseded by policy P-12')).toMatchObject({ state: 'replaced' })
  })

  test('the text says more than the name', () => {
    expect(findState('refunds draft.docx', 'Superseded by policy P-12')).toMatchObject({ state: 'replaced', place: 'first_page' })
    expect(findState('refunds draft.docx', '# Refunds')).toEqual({ state: 'draft', words: 'draft', place: 'name' })
  })
})

describe('a name', () => {
  test.each([
    ['DRAFT_refunds.docx', 'draft'],
    ['Refunds v0.3 draft.pdf', 'draft'],
    ['refund-policy-draft-2.docx', 'draft'],
    ['Refunds (draft).docx', 'draft'],
    ['Entwurf_Richtlinie.docx', 'draft'],
    ['Richtlinie Erstattung_Entwurf_v2.docx', 'draft'],
    ['WIP refunds.md', 'draft'],
    ['Refunds_superseded.pdf', 'replaced'],
    ['Richtlinie (ungültig).pdf', 'replaced'],
    ['veraltet - Richtlinie.pdf', 'replaced'],
  ])('%s', (name, state) => expect(stateInName(name)?.state).toBe(state as 'draft'))
  test.each(['Refunds.docx', 'Drafting guide.pdf', 'Bank draft.pdf', 'Draft beer prices.xlsx', 'Technischer Entwurf.docx', 'Entwurf und Umsetzung.pdf', 'Entwurfsmuster.pdf', 'How to draft a contract.pdf', 'Refunds final v2.docx', 'draughts.pdf'])('%s says nothing', (name) => expect(stateInName(name)).toBeNull())
})

describe('the start of a text', () => {
  test('headings above a passage are lines of it, each once', () => {
    expect(startOf([{ headingPath: ['Policy (draft)', 'Scope'], text: 'One.' }, { headingPath: ['Policy (draft)', 'Terms'], text: 'Two.' }])).toBe('# Policy (draft)\n## Scope\nOne.\n## Terms\nTwo.')
  })

  test('words after the first page do not count', () => {
    const long = 'Goods are returned within 14 days. '.repeat(80)
    expect(long.length).toBeGreaterThan(FIRST_PAGE_CHARS)
    expect(findState(NAME, startOf([{ headingPath: [], text: long }, { headingPath: [], text: 'DRAFT' }]))).toBeNull()
    expect(findState(NAME, startOf([{ headingPath: [], text: `${long.slice(0, FIRST_PAGE_CHARS)}\nDRAFT` }]))).toBeNull()
  })

  test('long and strange texts take no time', () => {
    const started = performance.now()
    for (const text of ['draft '.repeat(4000), '1.'.repeat(2000), '|'.repeat(5000), 'this document '.repeat(1000), 'dieses dokument ist '.repeat(1000), '((((['.repeat(1000), 'superseded by '.repeat(500), 'draft-'.repeat(3000)]) findState(text.slice(0, 200), text)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})
