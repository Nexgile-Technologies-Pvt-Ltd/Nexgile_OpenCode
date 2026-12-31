/** The pages about a set out of real runs, and about a set that comes back as a file (EVA-6), as HTML for each role and state. In the browser: apps/web/e2e/studio/test-sets.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { StudioSetOfRuns, StudioTestSet } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../../shell/platform'
import { AT, OLIVIA, tests } from '../../__tests__/made-up'
import { Overview } from '../../Overview'
import { placeOf } from '../../place'
import { SavedPage } from '../../SavedPage'
import { IntoProject } from '../IntoProject'
import { Replaced } from '../Replaced'
import { RunRow } from '../RunRow'
import { aRun, ASKED, CHOICES, ofRuns } from './made-up-runs'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
/** Every text of the page is a text, and none is the name of one. */
const whole = (page: string) => {
  expect(words(page)).not.toMatch(/\{\{|studio\.|undefined|\[object/)
  return page
}
const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
const params = { orgId: IDS.acme, projectId: IDS.created }
const ofSet = { ...params, setId: IDS.created }
const heading = { current: null }

describe('one run of the set', () => {
  const show = (one = aRun(), more: Partial<ComponentProps<typeof RunRow>> = {}) =>
    whole(html(<RunRow client={client} params={ofSet} one={one} number={3} choices={CHOICES} main={CHOICES.input[1]!} mayDecide codeHref={(path) => `/code?file=${path}`} onChanged={() => {}} onOutdated={() => {}} onMove={() => false} {...more} />))

  test('its text with the made-up values marked, how it ended, and Right and Wrong', () => {
    const page = show()
    expect(words(page)).toContain('Run 3: “ One of the four chairs arrived broken. Ella Winter ”'.replace('“ ', '“'))
    expect(page).toContain('data-perhaps-name="">Ella Winter</mark>')
    expect(words(page)).toContain('Invoice: INV-7001')
    expect(words(page)).toContain('booked Book the refund: Invoice: INV-7001 , Amount: 480.00')
    expect([...page.matchAll(/data-say="(\w+)"/g)].map(([, what]) => what)).toEqual(['right', 'wrong'])
    expect(page).toContain('aria-keyshortcuts="J N ArrowUp ArrowDown"')
  })
  test('whoever may not decide sees where it stands and no button', () => {
    const page = show(aRun(), { mayDecide: false })
    expect(page).not.toContain('data-say')
    expect(words(page)).toContain('to be looked at')
    expect(page).toContain('aria-keyshortcuts="ArrowUp ArrowDown"')
    expect(words(show(aRun({ because: 'was_wrong' }), { mayDecide: false }))).toContain('wrong Nobody has said yet what would have been right.')
  })
  test('what is decided: right, wrong with what would be right, left out', () => {
    const came = aRun().said[0]!.decision
    expect(show(aRun({ state: 'ready', because: null, right: came }))).toContain('data-mark="right"')
    const wrong = show(aRun({ state: 'ready', because: null, right: { result: 'refused' } }))
    expect(wrong).toContain('data-mark="wrong"')
    expect(words(wrong)).toContain('right would be refused Not: Book the refund')
    expect(show(aRun({ state: 'left_out', because: null }))).toContain('data-mark="left out"')
    expect(show(aRun({ because: 'was_wrong' }))).toContain('data-write-right')
  })
  test('what a judge said of it stands in the row while somebody has to look at it, and not once it is decided', () => {
    const run = { note: 'The judge ‘Sums are right’ did not find it good: <b>The discount of Ella Winter</b> is missing.\nIt was late.' }
    const open = show(aRun({ run }))
    expect(open).toContain('data-run-note=""')
    expect(words(open).split('is missing.')).toHaveLength(2)
    expect(open).not.toContain('<b>The discount')
    expect(show(aRun({ state: 'ready', because: null, right: { result: 'refused' }, run }))).not.toContain('data-run-note')
    expect(show(aRun({ run: { note: ' ' } }))).not.toContain('data-run-note')
  })
  test('a run that is a file of the package has no buttons any more, and one that cannot be run says why', () => {
    const file = show(aRun({ state: 'ready', because: null, right: { result: 'refused' }, run: { path: 'tests/refund-1.yaml' } }))
    expect(file).not.toMatch(/data-say|data-write-right/)
    expect(words(show(aRun({ run: { problem: 'The package has no workflow "old".' } })))).toContain('The newest version cannot run it: The package has no workflow "old".')
  })
  test('texts from outside are texts: signs that turn the line around are named, and marks of a page are shown', () => {
    const page = show(aRun({ input: { letter: '<b>Pay \u202Eeno</b> at once, please and thank you' }, run: { title: '<i>x</i>' } }))
    expect(page).not.toContain('<b>Pay')
    expect(words(page)).toContain('<b>Pay [U+202E]eno</b>')
  })
  test('without a long text the run has its name, and up to six of its values', () => {
    const page = show(aRun({ input: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 } }), { main: null })
    expect(words(page)).toContain('A refund of 480 euros a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 ')
  })
})

describe('what was replaced', () => {
  const show = (more: Partial<StudioSetOfRuns['from'] & object> = {}, cases = 46) => whole(html(<Replaced client={client} params={ofSet} from={{ ...ofRuns().runs!.from!, ...more }} cases={cases} />))
  test('each kind, how often, and what stands there now', () => {
    const text = words(show())
    for (const part of ['Names of people 46 such as Ella Winter, Jonas Sommer', 'Days 92 moved by 41 days, distances stay', 'Numbers of customers, orders and letters 46 such as INV-7001, INV-7002', 'The same person is the same made-up one', 'Look at 10 of them', 'looked at in the Runtime by two people']) expect(text).toContain(part)
  })
  test('nothing was replaced, days that stay, a kind of a newer Runtime, one case', () => {
    expect(words(show({ replaced: [] }))).toContain('The Runtime found nothing to replace in these runs.')
    expect(words(show({ moved: null }))).not.toContain('moved by')
    expect(words(show({ moved: 1 }))).toContain('moved by 1 day,')
    expect(words(show({ replaced: [{ kind: 'star_sign', values: 1, places: 2, made: ['Lion'] }] }))).toContain('star_sign 2 such as Lion')
    expect(words(show({}, 1))).toContain('Look at it')
    expect(show({}, 0)).not.toContain('data-look-at-ten')
  })
})

describe('the way into the project', () => {
  const show = (more: Partial<StudioSetOfRuns> = {}, mayEdit = true) => whole(html(<IntoProject client={client} params={ofSet} set={ofRuns(more)} mayEdit={mayEdit} heading={heading} onDone={() => {}} onRefused={() => {}} />))
  test('how many are done, and the button for whoever may change the project', () => {
    const page = show()
    expect(words(page)).toContain('As a change that somebody accepts. 8 are done. 38 wait for a look.')
    expect(page).toContain('data-propose')
    expect(page).toMatch(/value="rows"[^>]*checked=""|checked=""[^>]*value="rows"/)
    const reader = show({}, false)
    expect(reader).not.toContain('data-propose')
    expect(words(reader)).toContain('Whoever may change the project can propose it.')
  })
  test('nothing decided yet: what to do first', () => {
    const page = show({ counts: { toLookAt: 46, decided: 0, rows: 0, files: 0, leftOut: 0 } })
    expect(page).not.toContain('data-propose')
    expect(words(page)).toContain('Say of some of them first whether their result was right.')
  })
  test('a change that waits, and what was answered last', () => {
    expect(words(show({ asked: ASKED }))).toContain('Eddie Editor proposed on')
    expect(show({ asked: ASKED })).not.toContain('data-propose')
    const done = words(show({ counts: { toLookAt: 0, decided: 0, rows: 3, files: 5, leftOut: 1 }, answered: { how: 'accepted', by: OLIVIA, at: AT, cases: 5, version: 12 } }))
    for (const part of ['3 are in the project as rows.', '5 are files of the package.', 'Olivia Owner accepted 5 tests on', 'The files are in version 12.']) expect(done).toContain(part)
    expect(words(show({ answered: { how: 'declined', by: null, at: AT, cases: 8, version: null } }))).toContain('Somebody declined the last proposal on')
  })
})

describe('the set among the others of the project', () => {
  const show = (set: StudioTestSet, hasQuality = true) =>
    whole(html(<Overview client={client} params={params} hrefOf={(to) => `/tests?${JSON.stringify(to)}`} onMove={() => {}} heading={heading} place={placeOf('')} version={3} checkHref={() => '/map'} runHref="/releases" tests={tests({ sets: [set] })} mayEdit hasQuality={hasQuality} classSteps={0} onChanged={() => {}} onReload={async () => {}} />))
  test('where it is from, how far it is, and who waits', () => {
    const text = words(show(ofRuns({ asked: ASKED })))
    for (const part of ['After the new form', 'Real runs from the Runtime “Finance”.', '8 are done. 38 wait for a look.', 'Eddie Editor has proposed a change.']) expect(text).toContain(part)
    expect(words(show(ofRuns({ from: null })))).toContain('Real runs, taken in from a file.')
  })
  test('a saved set is taken in only where the part is switched on', () => {
    expect(show(ofRuns())).toContain('data-take-in')
    expect(show(ofRuns(), false)).not.toContain('data-take-in')
  })
})

describe('a set that comes back as a file', () => {
  const show = (set: StudioTestSet | null) => whole(html(<SavedPage client={client} params={params} heading={heading} tests={tests()} set={set} first={null} onShown={() => {}} onKept={() => {}} />))
  test('into a set, or as a new one', () => {
    expect(words(show(ofRuns()))).toContain('Take a file into “After the new form”')
    expect(words(show(null))).toContain('It becomes a new set.')
    expect(show(null)).toContain('data-saved-file')
  })
})

test('the address keeps the page for a file, with a set and without one', () => {
  expect(placeOf('?page=saved')).toMatchObject({ page: 'saved', set: null })
  expect(placeOf(`?page=saved&set=${IDS.created}`)).toMatchObject({ page: 'saved', set: IDS.created })
  expect(placeOf(`?page=judges&set=${IDS.created}`)).toMatchObject({ page: null })
  expect(placeOf('?page=file')).toMatchObject({ page: null })
})
