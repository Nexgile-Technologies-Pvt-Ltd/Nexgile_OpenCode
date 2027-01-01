/** The papers for an assessor (GRD-3) as words and as HTML: every point and every control, what is still open, what a person finds, and what the page says when somebody else was faster. In the browser: apps/web/e2e/studio/papers.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { findLawSet, NOTHING_SEEN, pointsOfSet, switchedOn, wordsOfPoint, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { PlatformApiError, RULE_CONTROL_STATES, RULE_EVIDENCE_GRADES, STUDIO_RULE_PAPERS_LIMITS as L, StudioControlState, StudioRulePaper, type StudioRulePapers } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { studioProblem } from '../../studio-errors'
import { Refused } from '../parts'
import { FileRows } from '../papers/FileRows'
import { LineRow, StateMark } from '../papers/LineRow'
import { FILTERS, isOpen, isShown, type Line, papersLines, PARTS, partOf, STATE_LOOKS } from '../papers/model'
import { PapersPage, type Steps } from '../papers/PapersPage'
import { papersProblem } from '../papers/words'
import type { SetsSeen } from '../use-sets'

setupI18n()
const t = i18n.t.bind(i18n)
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
const html = (node: ReactNode) => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.[a-z]|undefined|\[object|NaN|Invalid/)
  expect(shown).not.toMatch(/<script|<b>/)
  return shown
}

const at = '2026-12-28T10:00:00.000Z'
const olivia = { id: IDS.user, name: 'Olivia Owner' }
const [ISM, IRAP] = [findLawSet('ism'), findLawSet('irap')]
const control = (point: string, over: object = {}) => StudioControlState.parse({ point, state: 'effective', evidence: 'good', reason: 'Seen on the machine.', edition: ISM.points!.edition, revision: 1, changedBy: olivia, changedAt: at, ...over })
let n = 0
const paper = (name: string, points: string[], over: object = {}) =>
  StudioRulePaper.parse({ id: `01934f5e-7a1b-7c3d-8e9f-${String(++n).padStart(12, '0')}`, name, type: 'application/pdf', bytes: 1_200_000, digest: 'ab'.repeat(32), points, revision: 1, addedBy: olivia, addedAt: at, ...over })
const with_ = (over: Partial<StudioRulePapers> = {}): StudioRulePapers => ({ states: [], files: [], mayChange: true, ...over })
const NOBODY: SetsSeen = { seen: null, outside: NOTHING_SEEN, error: null, again: () => {} }
const both: WrittenRules = switchedOn(switchedOn({}, ISM), IRAP)
const linesOf = (papers = with_(), rules: WrittenRules = both) => papersLines(t, 'irap', rules, NOBODY, papers)
const steps = (papers: StudioRulePapers): Steps => ({ client: {} as never, orgId: IDS.acme, slug: 'acme', set: 'irap', papers, onChanged() {}, onMoved() {}, onOpen() {} })
const row = (line: Line, papers = with_()) => html(<LineRow line={line} {...steps(papers)} />)

describe('the lines', () => {
  test('each point of the assessment and each control stands there once, with its words, whether a set is on or not', () => {
    for (const rules of [both, {}]) {
      const { points, controls } = linesOf(with_(), rules)
      expect(points.map(({ id }) => id)).toEqual(pointsOfSet(IRAP).map(({ id }) => id))
      expect(controls.map(({ id }) => id)).toEqual(pointsOfSet(ISM).map(({ id }) => id))
      for (const line of points) expect(line.title).toBe(t(wordsOfPoint('irap', line.id)))
      expect(new Set([...points, ...controls].map(({ key }) => key)).size).toBe(points.length + controls.length)
    }
    const parts = Map.groupBy(linesOf().points, ({ id }) => partOf(id))
    expect([...parts.keys()].sort()).toEqual([...PARTS].sort())
  })

  test('a file stands at each point that it shows, and a state at its control', () => {
    const plan = paper('Plan.pdf', ['irap:Papers.1', 'ism:ISM-0393'])
    const { points, controls } = linesOf(with_({ files: [plan, paper('Other.pdf', ['irap:Papers.2'])], states: [control('ISM-0393')] }))
    expect(points.filter(({ files }) => files.includes(plan)).map(({ id }) => id)).toEqual(['Papers.1'])
    expect(controls.filter(({ files }) => files.length > 0).map(({ id }) => id)).toEqual(['ISM-0393'])
    expect(controls.filter(({ said }) => said).map(({ id }) => id)).toEqual(['ISM-0393'])
    // a state belongs to a control, also when a point of the assessment had the same number
    expect(linesOf(with_({ states: [control('Papers.1')] })).points.filter(({ said }) => said)).toEqual([])
  })

  test('a control that the edition of now does not have stands at the end, and what was said for an older one says so', () => {
    const { controls } = linesOf(with_({ states: [control('ISM-0001', { edition: 'March 2020' }), control('ISM-0393', { edition: 'March 2020' })] }))
    expect(controls.at(-1)).toMatchObject({ id: 'ISM-0001', now: undefined, isOlder: true, title: 'This control is not in the edition that holds now' })
    expect(plain(row(controls.at(-1)!))).toContain('Said for the edition March 2020. Look whether it still fits.')
    expect(controls.find(({ id }) => id === 'ISM-0393')!.isOlder).toBe(true)
  })
})

describe('what is still open, and what a person finds', () => {
  const papers = with_({ files: [paper('Übersicht der Räume.pdf', ['ism:ISM-0393'])], states: [control('ISM-0393'), control('ISM-1203', { state: 'not_assessed', evidence: null, reason: '' }), control('ISM-0027', { edition: 'March 2020' })] })
  const { points, controls } = linesOf(papers)
  const line = (id: string) => controls.find((one) => one.id === id)!

  test('a control is open until somebody has said something for the edition of now', () => {
    expect(['ISM-0393', 'ISM-1203', 'ISM-0027', 'ISM-1968'].map((id) => [id, isOpen(line(id), 'irap')])).toEqual([['ISM-0393', false], ['ISM-1203', true], ['ISM-0027', true], ['ISM-1968', true]])
  })

  test('a point is open as long as it is not kept, and what is not about agents is not', () => {
    const states = Map.groupBy(points, ({ now }) => now!.state)
    expect(states.size).toBeGreaterThan(1)
    for (const [state, of] of states) for (const one of of) expect([state, isOpen(one, 'irap')]).toEqual([state, !(state === 'kept' || state === 'not_ours' || state === null)])
  })

  test('the filters and the words together', () => {
    const shown = (filter: (typeof FILTERS)[number], typed = '') => controls.filter((one) => isShown(one, 'irap', filter, typed)).map(({ id }) => id)
    expect(shown('all')).toHaveLength(controls.length)
    expect(shown('open')).not.toContain('ISM-0393')
    expect(shown('noFile')).toHaveLength(controls.length - 1)
    // by number, by the name of a file with and without its dots, and by the reason
    for (const typed of ['ism-0393', ' übersicht ', 'on the machine']) expect([typed, shown('all', typed).includes('ISM-0393')]).toEqual([typed, true])
    expect(shown('all', 'no such words at all')).toEqual([])
    expect(shown('open', 'ISM-0393')).toEqual([])
  })
})

describe('a line', () => {
  test('each state has a look, words and what it means, and the seven are those of the framework', () => {
    expect(RULE_CONTROL_STATES.map((state) => plain(html(<StateMark state={state} />)).trim())).toEqual(['Effective', 'Ineffective', 'Alternate control', 'Not assessed', 'Not applicable', 'No visibility', 'Not implemented'])
    expect(Object.keys(STATE_LOOKS).sort()).toEqual([...RULE_CONTROL_STATES].sort())
    for (const state of RULE_CONTROL_STATES) expect(i18n.exists(`studio.contentRules.papers.state.${state}.is`)).toBe(true)
    for (const grade of RULE_EVIDENCE_GRADES) expect(i18n.exists(`studio.contentRules.papers.evidence.${grade}.is`)).toBe(true)
  })

  test('it says how it stands, why, who said it and how good the proof is, and nothing that somebody wrote is HTML', () => {
    const papers = with_({ files: [paper('<b>plan</b>.pdf', ['ism:ISM-0393'])], states: [control('ISM-0393', { state: 'ineffective', evidence: 'poor', reason: '<script>alert(1)</script>\nSecond line.' })] })
    const shown = row(linesOf(papers).controls.find(({ id }) => id === 'ISM-0393')!, papers)
    for (const words of ['Ineffective', '<script>alert(1)</script> Second line.', 'Proof: Poor', 'Olivia Owner', '<b>plan</b>.pdf', 'Change', 'Add a file']) expect(plain(shown)).toContain(words)
    // the name for a screen reader begins with the words on the button and says which control it is
    expect(shown).toContain('aria-label="Change: ISM-0393"')
  })

  test('whoever may only read gets no button that changes something, and still the files', () => {
    const papers = with_({ mayChange: false, files: [paper('Plan.pdf', ['ism:ISM-0393', 'irap:Papers.1'])], states: [control('ISM-0393')] })
    const { points, controls } = linesOf(papers)
    for (const line of [...points, ...controls]) {
      const shown = row(line, papers)
      expect(shown).not.toMatch(/data-line-give|data-line-files-open/)
      expect(shown.includes('data-paper=')).toBe(line.files.length > 0)
    }
    const files = html(<FileRows {...steps(papers)} typed="" onAll={() => {}} />)
    expect([files.includes('data-file-save'), files.includes('data-file-delete'), files.includes('data-file-points-open')]).toEqual([true, false, false])
  })

  test('whoever is no owner, admin or auditor reads whom to ask, and nothing is fetched', () => {
    const shown = html(<PapersPage client={{ call: () => { throw new Error('asked') }, download: () => { throw new Error('asked') } } as never} orgId={IDS.acme} slug="acme" set="irap" rules={both} sets={NOBODY} mayRead={false} />)
    expect(plain(shown)).toContain('Only owners, admins and auditors see the papers for an assessor. Ask one of them.')
  })
})

describe('the files', () => {
  test('a long list shows a hundred of them and how many more there are, a search finds by name, digest and point, and an empty one says what to do', () => {
    const files = Array.from({ length: 250 }, (_, at) => paper(`Picture ${at}.png`, at === 7 ? ['ism:ISM-0393'] : ['irap:Papers.1'], { digest: (at === 9 ? 'cd' : 'ab').repeat(32) }))
    const shown = (typed: string) => html(<FileRows {...steps(with_({ files }))} typed={typed} onAll={() => {}} />)
    const count = (all: string) => all.match(/data-papers-file=/g)?.length ?? 0
    expect([count(shown('')), plain(shown('')).includes('Show more (150)')]).toEqual([100, true])
    expect([count(shown('picture 123.png')), count(shown('ISM-0393')), count(shown('cdcdcdcd'))]).toEqual([1, 1, 1])
    expect([count(shown('nothing like it')), plain(shown('nothing like it')).includes('Nothing here fits')]).toEqual([0, true])
    expect(plain(html(<FileRows {...steps(with_())} typed="" onAll={() => {}} />))).toContain('There is no file yet. Open a point and add the first one')
  })
})

describe('what a refusal says', () => {
  const said = (error: Partial<ConstructorParameters<typeof PlatformApiError>[0]>) =>
    plain(html(<Refused error={new PlatformApiError({ status: 409, code: 'conflict', message: 'x', routeId: 'studio.rulePapers.setState', ...error })} problemOf={papersProblem} />))
  test('somebody else was faster, the file is gone, or it does not fit', () => {
    expect(said({ details: { reason: 'changed', state: control('ISM-0393', { state: 'not_applicable', evidence: null }) } })).toContain('It says now: Not applicable. Look at it')
    expect(said({ details: { reason: 'changed', state: null } })).toContain('It says now: Not assessed.')
    expect(said({ details: { reason: 'changed', file: paper('Plan.pdf', ['irap:Papers.1']) } })).toContain('just changed what this file is for')
    expect(said({ status: 404, code: 'not_found' })).toContain('Somebody has deleted this file.')
    expect(said({ status: 413, code: 'payload_too_large' })).toContain('This file is larger than 50')
    expect(said({ status: 422, code: 'limit_reached', details: { limit: 'studio_rule_papers', max: L.files } })).toContain('There are already 1,000 files here.')
    expect(said({ status: 422, code: 'limit_reached', details: { limit: 'studio_rule_paper_bytes', max: L.bytes } })).toContain('at most 1 GB together')
    const other = new PlatformApiError({ status: 503, code: 'unavailable', message: 'x', routeId: 'studio.rulePapers.page' })
    expect(papersProblem(t, other)).toEqual(studioProblem(other))
  })
})
