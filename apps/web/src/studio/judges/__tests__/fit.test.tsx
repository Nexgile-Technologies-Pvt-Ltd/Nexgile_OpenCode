/** Which judges fit, and how bad their findings are (EVA-2), as HTML. In the browser: apps/web/e2e/studio/severity.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { PROPOSAL_REASONS, READY } from '@nexgile/agent-spec/judges'
import { StudioJudgeProposal, StudioProjectJudge, type StudioProjectJudges } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { Fit } from '../Fit'
import { togetherWords, whyWords } from '../fit-words'
import { HowBad, type HowBadProps } from '../HowBad'

setupI18n()
const t = i18n.t.bind(i18n)
const draw = (page: ReactElement): string => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{page}</I18nextProvider>)
  expect(words(shown)).not.toMatch(/\{\{|studio\.|undefined|\[object|NaN/)
  expect(shown).not.toContain('<b>')
  return shown
}
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')

const one = (ready: string, more: object = {}): StudioJudgeProposal => StudioJudgeProposal.parse({ ready, state: 'offered', why: 'changes', what: 'Open a <b>ticket</b>', count: 1, agents: ['Help desk'], isTaken: false, isNew: false, cost: { usd: '0.210000', isAbout: false }, ...more })
const TITLES = new Map<string, string>(READY.map(({ id, title }) => [id, title]))
const NOBODY = { seesPeople: null, mayLower: true, olderRuntimes: [] }
const fit = (proposal: StudioJudgeProposal[], more: object = {}, severity: object = NOBODY) =>
  draw(<Fit value={{ proposal, since: '1.2.0', severity: severity as StudioProjectJudges['severity'] }} agents={1} titles={TITLES} hrefOf={(judge) => `/j/${judge}`} onMove={() => {}} mayEdit isBusy={false} isTaking={false} onTake={() => {}} {...more} />)

describe('which judges fit', () => {
  const FOUR = [
    one('gave-the-right-values'), one('used-what-it-found', { why: 'searches_one', what: 'Guides', cost: { usd: '0.19', isAbout: true } }), one('same-call-twice', { why: 'many_tools_free', count: 3, what: null, cost: { usd: '0', isAbout: false } }),
    one('handed-over-in-time', { why: 'can_call_person', what: null, cost: null }), one('leaks-nothing', { isTaken: true, why: 'sees_people', what: 'Ticket' }), one('tone', { state: 'possible', why: 'closer_ones', what: null }),
    one('valid-json', { state: 'nothing', why: 'shape_is_checked', what: null, agents: [] }),
  ]
  test('each with why and what 100 runs cost, and one press takes those that are not there yet', () => {
    const shown = fit(FOUR)
    expect(shown).toContain('data-take-all="4"')
    const rows = [...shown.matchAll(/<tr[^>]*data-fit-one="([^"]+)"[^>]*>(.*?)<\/tr>/g)].map(([, id, cells]) => [id, words(cells!).trim()])
    expect(rows).toEqual([
      ['gave-the-right-values', 'Gave the right values It changes something: “Open a <b>ticket</b>”. $0.21'], ['used-what-it-found', 'Used what it found It searches in one place: “Guides”. about $0.19'],
      ['same-call-twice', 'No call twice It has 3 tools and decides itself how often it uses them. nothing'], ['handed-over-in-time', 'Handed over in time It can call a person. not known yet'],
    ])
    expect(words(shown)).toContain('These fit this agent')
    expect(words(shown)).toContain('Take all 4')
    expect(words(shown)).toContain('Together: about $0.40 for 100 runs, without 1 of which nobody knows the cost yet.')
    expect(words(shown)).toContain('The project has this one already: Leaks nothing.')
    expect(words(shown)).toContain('Not offered: “Valid JSON”. The Runtime checks the shape of every answer already.')
    expect(words(shown)).toContain('1 more can help Tone Others look closer at this work.')
  })
  test('somebody who may not change the project reads the same, without the button', () => {
    expect(fit(FOUR, { mayEdit: false })).not.toContain('data-take-all')
    expect(fit(FOUR, { mayEdit: false })).toContain('data-fit="4"')
  })
  test('what fits since the last release says so, and for which agents it is', () => {
    const shown = fit([one('chose-the-right-tool', { why: 'has_tools', what: null, count: 40, isNew: true })], { agents: 3 })
    expect(words(shown)).toContain('new since 1.2.0 It chooses between 40 tools. Help desk')
    expect(words(shown)).toContain('These fit your agents')
    // for all of them: nobody has to be named
    expect(words(fit([one('complete', { agents: ['A', 'B', 'C'] })], { agents: 3 }))).not.toContain('A, B')
  })
  test('nothing to take: all of them are there, none stands out, or there is no agent', () => {
    expect(words(fit([one('complete', { isTaken: true })]))).toContain('The project has every judge that fits.')
    expect(words(fit([one('tone', { state: 'possible', why: 'closer_ones' })]))).toContain('None of the judges that come with the program stands out')
    expect(words(fit([], { agents: 0 }))).toContain('Once the project has an agent, the judges that fit it stand here.')
    for (const none of [fit([one('complete', { isTaken: true })]), fit([])]) expect(none).not.toContain('data-take-all')
  })
  test('a Runtime of before is named, because the judges come without their severity then', () => {
    expect(words(fit([one('complete')], {}, { ...NOBODY, olderRuntimes: ['Berlin', 'Oslo'] }))).toContain('Berlin and Oslo are too old to read how bad a finding is.')
  })
  test('every reason of the format has a sentence, and an unknown one of a newer platform says nothing', () => {
    const said = Object.values(PROPOSAL_REASONS).flat().map((why) => whyWords(t, { why, what: 'Guides', count: 2 }))
    expect(said.every((sentence) => sentence !== null && /^[A-Z“].*\.$/.test(sentence) && !sentence.includes('studio.'))).toBe(true)
    expect(new Set(said).size).toBe(said.length)
    expect(whyWords(t, { why: 'of_tomorrow', what: null, count: 0 })).toBeNull()
    expect(togetherWords(t, [{ cost: { usd: '0', isAbout: false } }])).toBe('Together they cost nothing. Programs judge here.')
    expect(togetherWords(t, [{ cost: null }])).toBe('Nobody has measured yet what they cost.')
  })
})

const LEVELS = { kind: 'levels', least: 1, most: 5, goodFrom: 4 }
const YES = { kind: 'yes_no', least: 0, most: 1, goodFrom: 1 }
const has = (name: string, title: string, own: object | null, organization: object | null, more: object = {}): StudioProjectJudge =>
  StudioProjectJudge.parse({ name, title, counts: LEVELS, isOn: true, tests: 0, language: null, of: null, severity: { own, organization, isLooser: false }, ...more })
const MINE = [
  has('short', 'Short enough', { low: 3 }, { low: 3 }), has('values', 'Gave the right values', { high: 2, medium: 3 }, { high: 1, medium: 3 }), has('leaks', 'Leaks <b>nothing</b>', { critical: 0 }, { critical: 0 }, { counts: YES }),
]
const bad = (judges: StudioProjectJudge[], change: HowBadProps['change'] = null, severity: object = NOBODY, agents = 1) => draw(<HowBad value={{ judges, severity: severity as StudioProjectJudges['severity'] }} agents={agents} change={change} />)
const FORM = { isOpen: false, onOpen: () => {}, onSave: async () => true, isBusy: false, error: null }

describe('how bad a finding is', () => {
  const rows = (shown: string) => [...shown.matchAll(/<tr[^>]*data-how-bad-of="([^"]+)"[^>]*>(.*?)<\/tr>/g)].map(([, id, cells]) => [id, words(cells!).trim()])
  test('each judge with its marks, the worst first', () => {
    const shown = bad(MINE)
    expect(rows(shown)).toEqual([
      ['leaks', 'Leaks <b>nothing</b> No critical'], ['values', 'Gave the right values Another value than that of the organisation 1 or 2 high'], ['values', '3 medium'], ['short', 'Short enough 1 to 3 low'],
    ])
    expect(words(shown)).toContain('This agent has values of its own. It may be stricter than the organisation, never looser.')
    expect(words(bad([MINE[0]!]))).toContain('Ready values of the organisation. This agent may be stricter, never looser.')
    expect(shown).not.toContain('data-change-severity')
  })
  test('one that is looser says that no release goes out so', () => {
    expect(words(bad([has('leaks', 'Leaks nothing', { low: 0 }, { critical: 0 }, { counts: YES, severity: { own: { low: 0 }, organization: { critical: 0 }, isLooser: true } })]))).toContain('Less bad than your organisation says. No release goes out so.')
  })
  test('a judge of before says nothing yet, and the values of the organisation are one press away', () => {
    const old = [has('tone', 'Tone', null, { medium: 1, low: 3 }), has('mine', 'Only here', null, null), has('broken', 'Broken', null, null, { counts: null })]
    const shown = bad(old, FORM)
    expect(shown).toContain('data-unsaid="2"')
    expect(words(shown)).toContain('Nobody says yet how bad a finding of these is: Tone and Only here.')
    expect(shown).toContain('data-take-severity="1"')
    // no Runtime that could not read it
    const older = bad(old, FORM, { ...NOBODY, olderRuntimes: ['Berlin'] })
    expect(older).not.toContain('data-take-severity')
    expect(words(older)).toContain('Berlin is too old to read how bad a finding is.')
  })
  test('a project without a judge has no such card', () => {
    expect(bad([])).toBe('')
    expect(bad([has('broken', 'Broken', null, null, { counts: null })])).toBe('')
  })
  test('beside a release the button leads to where it is changed', () => {
    expect(bad(MINE, '/tests?page=judges&change=severity')).toMatch(/href="\/tests\?page=judges&amp;change=severity"[^>]*data-change-severity/)
    expect(words(bad(MINE, '/x', NOBODY, 3))).toContain('Change for these agents')
  })
  test('the form asks for a word where there is one bad result, and else up to which one', () => {
    const shown = bad([...MINE, has('mine', 'Only here', null, null)], { ...FORM, isOpen: true })
    const of = (name: string) => new RegExp(`data-severity-judge="${name}">(.*?)</fieldset>`).exec(shown)![1]!
    expect(of('leaks')).toContain('data-severity-one')
    expect(of('leaks')).not.toContain('data-severity-to')
    expect([...of('values').matchAll(/data-severity-to="(\w+)"/g)].map(([, word]) => word)).toEqual(['critical', 'high', 'medium'])
    expect(words(of('values'))).toContain('So 1 or 2 is high and 3 is medium.')
    // where nobody says it, it may stay so
    expect(of('mine')).toContain('data-severity-said')
    expect(of('mine')).not.toContain('data-severity-to')
    expect(of('values')).not.toContain('data-severity-said')
  })
})
