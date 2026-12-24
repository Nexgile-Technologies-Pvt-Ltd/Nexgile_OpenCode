/**
 * SCP-7's matrix, gaps and proofs without a browser: the table a screen reader reads, what closes each gap, the lists of
 * the organisation, the files of a frozen release, and what who only reads is not offered. The clicks are checked in a
 * browser (`e2e/specs/specs-controls.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { CONTROL_GAP_REASONS, CONTROL_LIMITS, CONTROL_REASONS, CONTROL_STATES, CreateControlProofBody, type ReleaseControlList } from '@nexgile/platform-client'
import enWords from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { en, render, textOf } from '../../__tests__/fixtures'
import { demand, id, list, requirement } from '../../demands/__tests__/fixtures'
import { controlQuery, demandQuery, NO_FILTERS, placeOf, viewsOf } from '../../demands/model'
import type { DemandsClient } from '../../demands/parts'
import { ReleaseControls } from '../../releases/ReleaseControls'
import { ControlMatrix, GapList, GapNumbers, StateNumbers } from '../ControlViews'
import { CONTROL_REASON_KEYS, CONTROL_STATE_KEYS, dayFault, documentName, GAP_STEP_KEYS, gapReasons, lastDay, NO_PROOF, officialFault, proofBody, proofFault, PROOF_KIND_KEYS, testedOf, testsOf, totalOf, type ProofForm } from '../model'
import { OrgLists } from '../OrgControlsPage'
import { OrgMatrixTable } from '../OrgMatrix'
import { OfficialText } from '../parts'
import { control, COUNTS, GAPS, orgControl, proof, testCase } from './fixtures'

const noop = () => undefined
const at = { orgSlug: 'acme-dev', projectKey: 'NEX' }
const client = { call: () => Promise.reject(new Error('no request here')), download: () => Promise.reject(new Error('no request here')) } as unknown as DemandsClient
const tested = (tests: ReturnType<typeof testCase>[] | null, over: Partial<{ tested: 'passed' | 'failed' | 'open'; testCases: number; linkId: string }> = {}) => ({ linkId: id(20), tested: 'open' as const, tests, testCases: tests?.length ?? 2, ...over })

test('every state, reason, gap and kind of proof has its English words, and none of them says "compliant"', () => {
  const keys = [...Object.values(CONTROL_STATE_KEYS), ...Object.values(CONTROL_REASON_KEYS), ...Object.values(GAP_STEP_KEYS), ...Object.values(PROOF_KIND_KEYS)]
  expect(keys).toHaveLength(CONTROL_STATES.length + CONTROL_REASONS.length + CONTROL_GAP_REASONS.length + 3)
  for (const key of keys) expect(en(key)).not.toBe(key)
  const own = Object.entries(enWords as Record<string, string>).filter(([key]) => /^specs\.(controls|releases\.controls)\./.test(key))
  expect(own.length).toBeGreaterThan(100)
  for (const [key, words] of own) expect(`${key}: ${words}`).not.toMatch(/complian|complies|comply|konform/i)
})

describe('the matrix', () => {
  const matrix = (items: ReturnType<typeof control>[]) => render(<ControlMatrix items={items} listName="Annex <A>" at={at} hrefOf={(d) => `/open/${d}`} />)
  const covered = control({
    state: 'covered_no_proof', reasons: ['test_failed', 'not_tested'],
    demand: demand({ title: 'Backups', ownerUserId: id(6), ownerName: 'Eddie Editor', requirements: [requirement(), requirement({ id: id(21), anchor: '1.3', status: 'proposed', quote: null })] }),
    requirements: [tested([testCase(1, 'pass'), testCase(2, 'fail'), testCase(3, null)], { tested: 'failed' })],
    proofs: [proof(), proof({ id: id(41), title: 'Old report', goodUntil: '2026-01-31', isEnded: true })],
  })

  test('is a table with a name, a heading for each column and one for each row', () => {
    const markup = matrix([covered])
    expect(markup).toMatch(/<div[^>]*tabindex="0"[^>]*role="region"[^>]*aria-labelledby="([^"]+)"/)
    const caption = /<caption id="([^"]+)"[^>]*>([^<]+)<\/caption>/.exec(markup)!
    expect(markup).toContain(`aria-labelledby="${caption[1]}"`)
    expect(caption[2]).toContain('Annex &lt;A&gt;')
    expect([...markup.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map((m) => m[1])).toEqual(['Control', 'State', 'Requirements', 'Tests', 'Proofs', 'Owner'])
    expect(markup.match(/<th scope="row"/g)).toHaveLength(1)
    // as many cells as columns: the row's heading and five more
    expect(markup.split('<tbody>')[1]!.match(/<td/g)).toHaveLength(5)
    expect(markup).not.toContain('role="table"')
  })
  test('says the state with its reasons, the requirements, the tests, the proofs and the owner', () => {
    const markup = matrix([covered])
    const text = textOf(markup)
    for (const words of ['1.1 Backups', 'Covered without proof', 'A test failed', 'Not all of it is tested', 'Invoices 1.2', '1 proposed requirement waits', '1 of 3 passed', 'Certificate', 'good until', 'ended after', 'Eddie Editor']) expect(text).toContain(words)
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/tests/cases/2"')
    expect(markup).toContain(`href="/o/acme-dev/specs/NEX/tests/runs/${id(202)}"`)
    expect(markup).toContain(`href="/open/${id(10)}"`)
    expect(markup).not.toContain('<button')
  })
  test('who said that a control is not relevant, and why', () => {
    const text = textOf(matrix([control({ state: 'not_relevant', reasons: [], notRelevant: { by: 'project', reason: 'No cards are taken.', userId: id(6), name: 'Eddie Editor', at: '2026-12-22T10:00:00.000Z' } })]))
    expect(text).toContain('Not relevant')
    expect(text).toContain('No cards are taken.')
    expect(text).toContain('Eddie Editor')
  })
  test('a proof whose file is not there has no link; who may not read the tests sees whether they passed', () => {
    const markup = matrix([control({ requirements: [tested(null, { tested: 'open' })], proofs: [proof({ kind: 'file', url: null, isThere: false })] })])
    expect(markup).toContain('data-proof-gone')
    expect(markup).not.toContain('example.test')
    expect(markup).toContain('data-control-tested="open"')
  })
  test('the numbers are buttons that add up to all controls', () => {
    const counts = { covered_proved: 20, covered_no_proof: 15, proof_too_old: 5, not_covered: 12, not_relevant: 8 }
    const markup = render(<StateNumbers counts={counts} filters={{ ...NO_FILTERS, control: 'not_covered' }} onFilters={noop} />)
    expect(totalOf(counts)).toBe(60)
    expect([...markup.matchAll(/data-count="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([60, 20, 15, 5, 12, 8])
    expect(markup.match(/aria-pressed="true"/g)).toHaveLength(1)
  })
})

describe('the gaps', () => {
  const gaps = (items: ReturnType<typeof control>[], onHolds: (() => void) | null = noop) => render(<GapList items={items} label="Gaps" at={at} busy={false} hrefOf={(d) => `/open/${d}`} onHolds={onHolds} />)
  const back = control({ state: 'covered_no_proof', reasons: ['test_failed', 'control_changed', 'proof_ended'], requirements: [tested([testCase(2, 'fail')], { tested: 'failed' })], proofs: [proof({ isEnded: true, goodUntil: '2026-01-31' })] })
  test('each reason with what closes it, the failed test with its run and the proof that ended', () => {
    const markup = gaps([back])
    const text = textOf(markup)
    for (const reason of back.reasons) expect(text).toContain(en(GAP_STEP_KEYS[reason as keyof typeof GAP_STEP_KEYS]))
    expect(text).toContain('Case 2')
    expect(markup).toContain(`/tests/runs/${id(202)}`)
    expect(text).toContain('Certificate')
  })
  test('only who edits can say that it still holds, and only when the words changed', () => {
    expect(gaps([back])).toContain('data-control-holds')
    expect(gaps([back], null)).not.toContain('<button')
    expect(gaps([control()])).not.toContain('<button')
  })
  test('the numbers name only the reasons there are, and the one that is chosen', () => {
    const numbers = (gap: 'test_failed' | 'not_tested' | null) => render(<GapNumbers counts={{ ...COUNTS, covered_proved: 4, not_covered: 3, covered_no_proof: 2, not_relevant: 9 }} gaps={{ ...GAPS, test_failed: 2 }} filters={{ ...NO_FILTERS, gap }} onFilters={noop} />)
    expect([...numbers(null).matchAll(/data-control-count="(\w+)"/g)].map((m) => m[1])).toEqual(['all', 'test_failed'])
    expect(numbers(null)).toContain('data-count="5"')
    expect([...numbers('not_tested').matchAll(/data-control-count="(\w+)"/g)].map((m) => m[1])).toEqual(['all', 'test_failed', 'not_tested'])
  })
  test('what the organisation said is no gap', () => expect(gapReasons({ reasons: ['organisation'] })).toEqual([]))
})

test('a test case that checks two requirements counts once; nothing is said of tests a person may not read', () => {
  const both = { requirements: [tested([testCase(1, 'pass'), testCase(2, 'blocked')]), tested([testCase(1, 'pass'), testCase(3, 'fail')], { linkId: id(21), tested: 'failed' })] }
  expect(testsOf(both)).toEqual({ total: 3, passed: 1, failed: [testCase(3, 'fail')] })
  expect(testsOf({ requirements: [...both.requirements, tested(null)] })).toBeNull()
  expect([testedOf(both), testedOf({ requirements: [] }), testedOf({ requirements: [tested([], { tested: 'passed' })] })]).toEqual(['failed', null, 'passed'])
})

describe('a proof', () => {
  const TODAY = '2026-12-23'
  const link: ProofForm = { ...NO_PROOF, title: ' Certificate ', url: ' https://example.test/a ', goodUntil: '2027-01-01' }
  const file = new File(['x'], `${'n'.repeat(CONTROL_LIMITS.proofTitleChars + 5)}.pdf`)
  test('needs what it is, a title and a day', () => {
    const fieldOf = (over: Partial<ProofForm>) => proofFault({ ...link, ...over }, TODAY)?.field ?? null
    expect(fieldOf({})).toBeNull()
    expect([fieldOf({ url: 'http://example.test' }), fieldOf({ url: '' }), fieldOf({ title: ' ' }), fieldOf({ title: 'x'.repeat(CONTROL_LIMITS.proofTitleChars + 1) }), fieldOf({ goodUntil: '' })]).toEqual(['url', 'url', 'title', 'title', 'goodUntil'])
    expect([fieldOf({ kind: 'document' }), fieldOf({ kind: 'file' })]).toEqual(['document', 'file'])
  })
  test('a document and a file have a name of their own', () => {
    expect(proofBody({ ...link, title: '', kind: 'document', document: { id: id(5), title: 'Backup policy' } })).toEqual({ kind: 'document', documentId: id(5), title: 'Backup policy', goodUntil: '2027-01-01' })
    // each spec has a "Design": the name says of which one
    expect([documentName({ text: 'Design', note: 'telemetry-gaps' }), documentName({ text: 'Rules', note: 'rules' }), documentName({ text: 'Rules', note: '' })]).toEqual(['Design (telemetry-gaps)', 'Rules', 'Rules'])
    expect(proofFault({ ...link, title: '', kind: 'document', document: { id: id(5), title: 'x'.repeat(CONTROL_LIMITS.proofTitleChars + 5) } }, TODAY)).toBeNull()
    const body = proofBody({ ...link, title: '', kind: 'file', file })
    expect(proofFault({ ...link, title: '', kind: 'file', file }, TODAY)).toBeNull()
    expect(body.title).toHaveLength(CONTROL_LIMITS.proofTitleChars)
    for (const b of [body, proofBody(link)]) expect(CreateControlProofBody.safeParse(b).success).toBe(true)
  })
  test('is good from today until ten years ahead', () => {
    expect([dayFault(TODAY, TODAY), dayFault(lastDay(TODAY), TODAY)]).toEqual([null, null])
    expect([dayFault('2026-12-22', TODAY)?.key, dayFault('2036-12-24', TODAY)?.key, dayFault('', TODAY)?.key]).toEqual(['specs.controls.errors.goodUntil', 'specs.controls.errors.goodUntil', 'specs.controls.proof.errors.day'])
  })
})

describe('the lists of the organisation', () => {
  const nex = { id: id(2), key: 'NEX', name: 'Shop' }
  test('a table with each project as a column; a control nobody uses has no state of a project', () => {
    const item = orgControl({ state: 'covered_no_proof', reasons: ['not_tested'], projects: [{ projectId: nex.id, state: 'covered_no_proof', reasons: ['not_tested'] }] })
    const markup = render(<OrgMatrixTable items={[item]} projects={[nex, { id: id(3), key: 'CRM', name: 'Customers' }]} list={{ id: id(3), name: 'Annex A' }} orgSlug="acme-dev" hrefOf={(d) => `/open/${d}`} />)
    expect(markup.match(/<th scope="col"/g)).toHaveLength(5)
    expect(markup.match(/<th scope="row"/g)).toHaveLength(1)
    expect(markup).toContain(`/o/acme-dev/specs/NEX/demands?list=${id(3)}&amp;view=matrix`)
    expect(markup.match(/data-control-state/g)).toHaveLength(2)
  })
  test('each list names the projects a person can open, and counts the others', () => {
    const lists = (projects: Array<typeof nex>, projectCount: number) => textOf(render(<OrgLists items={[{ list: list({ kind: 'regulation', isOrganisations: true }), projects, projectCount }]} orgSlug="acme-dev" mayEdit={false} labelledBy="t" />))
    expect(lists([nex], 3)).toMatch(/Used by Shop ?, 2 projects that you cannot open/)
    expect(lists([], 0)).toContain(en('specs.controls.org.unused'))
    expect(textOf(render(<OrgLists items={[]} orgSlug="acme-dev" mayEdit={false} labelledBy="t" />))).toBe(en('specs.controls.org.empty'))
  })
})

test('the official text of a law is a link with its day; a list without one says nothing', () => {
  const said = (over: object) => render(<OfficialText list={list(over)} />)
  expect(said({ sourceUrl: 'https://law.example.test/a', sourceOn: '2024-07-01' })).toContain('href="https://law.example.test/a"')
  expect(textOf(said({ sourceUrl: 'https://law.example.test/a', sourceOn: '2024-07-01' }))).toMatch(/as of .*2024/)
  expect(said({})).toBe('')
  expect([officialFault(''), officialFault(' https://a.test '), officialFault('javascript:alert(1)')?.key]).toEqual([null, null, 'specs.controls.errors.url'])
})

test('a frozen release offers each list as Word and as CSV, with its numbers', () => {
  const lists: ReleaseControlList[] = [{ listId: id(3), name: 'Annex A', edition: 2, isOrganisations: false, counts: { ...COUNTS, covered_proved: 40, not_covered: 20 } }]
  const markup = render(<ReleaseControls orgId={id(1)} release={{ id: id(9) }} lists={lists} client={client} />)
  expect(textOf(markup)).toContain('60 controls: Covered and proved 40, Not covered 20')
  expect([...markup.matchAll(/data-release-controls-export="(\w+)"/g)].map((m) => m[1])).toEqual(['docx', 'csv'])
})

describe('the address', () => {
  test('keeps the view, a state and a gap; what is not one of them is left out', () => {
    expect(placeOf(`?list=${id(3)}&view=gaps&gap=test_failed&control=not_covered`)).toMatchObject({ view: 'gaps', filters: { gap: 'test_failed', control: 'not_covered' } })
    expect(placeOf(`?list=${id(3)}&view=gaps&gap=organisation&control=met`)).toMatchObject({ filters: { gap: null, control: null } })
  })
  test('the API is asked only for what the view can filter', () => {
    const all = { ...NO_FILTERS, q: ' x ', owner: id(6), control: 'not_covered' as const, gap: 'test_failed' as const, kind: 'must' as const }
    expect(controlQuery('matrix', all)).toEqual({ view: 'all', q: 'x', ownerUserId: id(6), state: 'not_covered' })
    expect(controlQuery('gaps', all, 'c')).toEqual({ view: 'gaps', q: 'x', ownerUserId: id(6), reason: 'test_failed', cursor: 'c' })
    expect(demandQuery('demands', all)).not.toHaveProperty('reason')
  })
  test('only a regulation has a matrix, and only a project has gaps', () => {
    const views = (isControls: boolean, isOrganisations = false, edition = 1) => viewsOf({ isControls, isOrganisations, edition, asked: 'demands' })
    expect(views(false)).toEqual(['demands', 'waiting', 'sections', 'declined'])
    expect(views(true, false, 2)).toEqual(['demands', 'matrix', 'gaps', 'waiting', 'sections', 'declined', 'dropped'])
    expect(views(true, true)).toEqual(['demands', 'matrix', 'waiting', 'sections', 'declined'])
  })
})
