/** The pages about the releases of a project (STU-8) as HTML, for each role and state. In the browser: apps/web/e2e/studio/release.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { STUDIO_RELEASE_REFUSALS, STUDIO_REVIEW_REFUSALS, type StudioReleaseDetails, type StudioReleasePage, type StudioSigning, type StudioTestReport } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { REFUND_MODEL } from '../../tests/__tests__/made-up'
import { arrivedOf, whoMayApprove } from '../AskCard'
import { casesOf } from '../Cases'
import { isPrivateKey, Keys } from '../KeyPage'
import { Needs } from '../Needs'
import { Overview } from '../Overview'
import { placeOf, queryOf, type ReleasesPlace } from '../place'
import { releaseProblem } from '../problems'
import { Gaps, OneRelease } from '../ReleasePage'
import { Scripts } from '../Scripts'
import { isOver, nameOf, stateWords } from '../words'
import { AT, BROKEN, details, EDDIE, KEY, needs, OLIVIA, page, place, PUBLISHED, release, report, said, signing, testRun } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
/** Every text of the page is a text, and none is the name of one. */
const whole = (shown: string) => {
  expect(words(shown)).not.toMatch(/\{\{|studio\.releases|undefined|\[object|NaN/)
  expect(shown).not.toMatch(/<script|<b>/)
  return shown
}
const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
const shared = {
  client, params: { orgId: IDS.acme, projectId: IDS.created }, orgSlug: 'acme', isPersonal: false, heading: { current: null }, hrefOf: (to: Partial<ReleasesPlace>) => `/releases?${new URLSearchParams(Object.entries(to) as [string, string][])}`,
  onMove: () => {}, onArrived: () => {}, onSay: () => {}, onChanged: () => {}, onAsked: () => {},
}
const contains = (shown: string, parts: readonly string[]) => {
  for (const part of parts) expect(words(shown), part).toContain(part)
}

test('a request whose answer got lost is known by who asked, the version, the words, and what it is for', () => {
  const sent = { version: 7, words: ' The limit is lower now.\n', forTests: false, focus: () => {} }
  const mine = release()
  const others = [release({ id: IDS.acme, asked: said(OLIVIA, 'The limit is lower now.') }), release({ id: IDS.acme, projectVersion: 6 }), release({ id: IDS.acme, forTests: true }), release({ id: IDS.acme, asked: said(EDDIE, 'Something else.') }), release({ id: IDS.acme, againOf: IDS.created })]
  expect(arrivedOf([...others, mine], sent, EDDIE.id)).toBe(mine)
  expect(arrivedOf(others, sent, EDDIE.id)).toBeNull()
  expect(arrivedOf([mine], sent, null)).toBeNull()
})

describe('the next release', () => {
  const show = (more: Partial<StudioReleasePage> = {}, props: Partial<ComponentProps<typeof Overview>> = {}) => whole(html(<Overview {...shared} page={page(more)} model={REFUND_MODEL} list={{ releases: [], next: null }} onAsked={() => {}} {...props} />))
  const missing = (shown: string) => [...shown.matchAll(/data-need="(\w+)" data-ok="false"/g)].map(([, code]) => code)

  test('nothing is missing: one form asks for it, and each condition says that it is there', () => {
    const shown = show()
    contains(shown, [
      'Next release: refund 1.4.0, from version 7 of the project. The last release for the real work is 1.3.0, made from version 4 of the project.', 'The check found no errors.', 'All 5 entries are approved.',
      'The test report for exactly these files passes all rules.', 'The number 1.4.0 is free.', '2 people can approve it.', 'There is a key to sign with.', 'A place to run finance in Plant one', 'What should Olivia Owner know?', 'Ask Olivia Owner', 'There is no release yet.',
    ])
    expect(shown).toContain('data-ask-form="real"')
    expect(shown.match(/data-need="\w+" data-ok="true"/g)!.length).toBe(8 + 3)
    expect(shown).not.toContain('data-need-link')
  })
  test('who can approve: nobody has to choose one of several, whoever changed something is there and cannot be chosen, and nobody is asked who is the only one', () => {
    const mia = { person: { id: IDS.acme, name: 'Mia <b>Admin</b>' }, role: 'admin' as const, versions: 0 }
    const olivia = { person: OLIVIA, role: 'owner' as const, versions: 0 }
    const both = show({ approvers: [olivia, mia, { person: EDDIE, role: 'admin', versions: 3 }] })
    contains(both, ['Whoever comes first All 2 of them are told, and one yes is enough.', 'OO Olivia Owner Owner. Changed nothing in it.', 'Mia <b>Admin</b> Admin.', 'Eddie <b>Editor</b> Admin. Cannot approve: changed 3 versions of it.', 'What is this release for?', 'Ask for the release'])
    expect([...both.matchAll(/data-approver="([\w-]+)"/g)].map(([, id]) => id)).toEqual(['any', OLIVIA.id, mia.person.id])
    expect(both.match(/type="radio"/g)).toHaveLength(3)
    expect(both).toMatch(/data-approver="any"><input type="radio"[^>]*checked=""/)
    expect(both).toContain(`data-cannot-approve="${EDDIE.id}"`)
    // one alone is chosen already
    const one = show({ approvers: [olivia, { person: EDDIE, role: 'owner', versions: 1 }] })
    expect(one).toMatch(new RegExp(`data-approver="${OLIVIA.id}"><input type="radio"[^>]*checked=""`))
    contains(one, ['Cannot approve: changed one version of it.', 'What should Olivia Owner know?'])
    expect(one).not.toContain('data-approver="any"')
    // nobody approves anything in a personal space
    expect(show({ approvers: [] })).not.toContain('data-approvers')
  })
  test('the person who asks is no choice, and reads that they can approve it themself when nobody else can', () => {
    const mia = { person: { id: IDS.acme, name: 'Mia Admin' }, role: 'admin' as const, versions: 0 }
    const me = { person: OLIVIA, role: 'owner' as const, versions: 0 }
    expect(whoMayApprove([me, mia, { person: EDDIE, role: 'admin', versions: 2 }], OLIVIA.id)).toEqual([mia])
    expect(whoMayApprove([me], null)).toEqual([me])
  })
  test('what the agent did: whole pieces of work first, in words, and nothing when a case failed or there are no words', () => {
    expect(casesOf(i18n.t, REFUND_MODEL)).toEqual([
      { id: 'large-refund-refused', title: 'Above 500 euros a person decides, and a no is a no', expected: 'It stops without a result. “Book a refund” never runs.' },
      { id: 'small-refund', title: 'A small refund is booked without a person', expected: 'The result is “booked”. “Book a refund” runs once.' },
    ])
    const small = REFUND_MODEL.tests['small-refund']!
    const changed = (test: Partial<typeof small>) => casesOf(i18n.t, { ...REFUND_MODEL, tests: { a: { ...small, made_from: 'x' }, b: { ...small, ...test } } as unknown as typeof REFUND_MODEL.tests })
    expect(changed({}).map(({ id }) => id)).toEqual(['b', 'a'])
    expect(changed({ expect: {} }).map(({ id }) => id)).toEqual(['a'])
    expect(changed({ expect: { state: 'done', actions: [{ action: 'gone', times: 3 }] } })[0]!.expected).toBe('“gone” runs 3 times.')
    // of a conversation, what the person reads comes first, and what happened before what did not (#2087)
    const talk = [{ says: 'My laptop is lost.', answer: { has: ['15 minutes'], sources: ['read:get-invoice', 'read:gone'], judge: ['Is it short?'] } }, 'Please order a new one.'] as unknown as typeof small.talk
    const actions = [{ action: 'gone', times: 0 }, { action: 'book-refund', times: 1 }]
    expect(changed({ talk, expect: { actions } })[0]!.expected).toBe(`The answer says “15 minutes”. The answer rests on “${REFUND_MODEL.reads['get-invoice']!.title}”. “Is it short?” Yes. And 3 more things, which stand in the test.`)
    expect(changed({ talk: ['Hello'], expect: { judge: ['Is the answer polite?'], actions } })[0]!.expected).toBe('“Is the answer polite?” Yes. “Book a refund” runs once. “gone” never runs.')
    const shown = show()
    contains(shown, ['The agent did what it should 1,200 cases, 6,000 runs, and the right result each time. All cases', 'A small refund is booked without a person The result is “booked”.'])
    // a report that is not enough, and none at all
    for (const report of [BROKEN, null]) expect(show({ report })).not.toContain('data-release-part="cases"')
    expect(show({}, { model: { ...REFUND_MODEL, tests: {} } })).not.toContain('data-release-part="cases"')
  })
  test('without a Runtime anybody can ask, and reads that a release would wait', () => {
    const shown = show({ places: [] })
    contains(shown, ['A place to run No Runtime is connected yet, so a release would wait.', 'Go to the Runtimes'])
    expect(shown).toContain('data-ask-form="real"')
    // one is there, and has areas for tests only: the page does not say that none is connected (#2087)
    const forTests = show({ places: [], tests: { places: [{ runtimeId: IDS.user, name: 'Office server', area: 'try-out', isThere: true }], last: null } })
    contains(forTests, ['A place to run The connected Runtimes have areas for tests only, so a release for the real work would wait. Whoever runs one can add an area for it.', 'Go to the Runtimes'])
    expect(forTests).not.toContain('No Runtime is connected')
    expect(show({})).not.toContain('areas for tests only')
    // alone in a personal space nothing is released for the real work
    expect(show({ places: [] }, { isPersonal: true })).not.toContain('data-release-places')
  })
  test('where Nexgile runs a Runtime for a first try, a release without a place of its own reads that too', () => {
    const places = (props: Partial<ComponentProps<typeof Needs>>) => whole(html(<Needs needs={needs()} named={null} orgSlug="acme" projectId={IDS.created} isPersonal={false} keyHref="/key" {...props} />))
    contains(places({ places: [], offersTrial: true }), ['so a release would wait. An Owner or Admin can connect one. You can also try a signed release without one, hosted by Nexgile. Go to the Runtimes'])
    // not without the switch, and not where there is a place already or it is no question
    for (const props of [{ places: [] }, { places: page().places, offersTrial: true }, { offersTrial: true }]) expect(places(props)).not.toContain('data-place-trial')
  })
  test('each missing condition has a sentence what to do, and then nobody can ask', () => {
    const finding = { code: 'refs.tool', severity: 'error' as const, file: 'agents/a.yaml', path: ['tools', 0], line: 3, message: 'There is no tool "x".', fix: 'Write its name.' }
    const shown = show({
      needs: needs({
        check: { errors: 30, findings: [finding] }, map: { waiting: ['ontology/a.yaml'], left: 1, total: 5 }, known_answers: { wrong: [{ id: 'turnover', title: 'Turnover <b>', note: 'It gives 5.' }], left: 1, total: 3 }, tests: { reasons: [{ code: 'failed', message: 'A rule of the tests is broken: must_pass.' }] },
        number: { problem: 'taken', lowerThan: '1.10.0' }, owners: { waiting: ['booker', 'reader'], left: 2, total: 3 }, second_person: { people: 0 }, key: {},
      }),
    })
    contains(shown, [
      'The check found 30 errors. Repair them first.', 'There is no tool "x".', 'These are the first 1 of 30 errors.', 'One of 5 entries isn’t approved yet.', 'One number no longer gives its known answer.', 'Turnover <b>', 'It gives 5.', 'The report for these files isn’t enough:', 'The tests don’t allow a release yet. The test report on this page says which rule isn’t kept, and what didn’t pass.',
      'There is a release 1.4.0 already, with other files. Write a higher number into agent-package.yaml. It is lower than 1.10.0, the last release.', 'Nobody answers for 2 of 3 agents: booker and reader.', 'Every Owner, Admin and Studio approver changed something in it', 'There is no key to sign with yet.', '7 things are missing.',
    ])
    // the report on the same page names each rule and case, so its long sentence does not stand here too (#2211)
    expect(shown).not.toContain('is broken: must_pass')
    expect(missing(shown)).toEqual(['check', 'map', 'known_answers', 'tests', 'number', 'owners', 'second_person', 'key'])
    expect(shown).not.toContain('data-ask-form="real"')
    // each leads to where it is done
    for (const link of ['code', 'map', 'known_answers', 'number', 'owners', 'key']) expect(shown).toContain(`data-need-link="${link}"`)
  })
  test('warnings of the check stop nothing, and are there to be read, each with the way to its line', () => {
    const warned = [{ code: 'LOOK_ALIKE_LETTER', severity: 'warning' as const, file: 'agents/a.yaml', path: ['role'], line: 3, message: 'The word "A<b>" is not written in Latin letters alone.', fix: 'Write it again.' }]
    const shown = show({ needs: needs({ check: { ok: true, message: '', warnings: 30, warned } }) })
    contains(shown, ['The check found no errors.', 'The check has 30 warnings', 'A warning stops nothing, because it may be right.', 'The word "A<b>" is not written in Latin letters alone.', 'Write it again.', 'These are the first 1 of 30 warnings.'])
    expect(shown).toMatch(/<details[^>]*data-release-warnings="30"/)
    expect(shown).not.toMatch(/<details open[^>]*data-release-warnings/)
    expect(shown).toMatch(/href="[^"]*\/code\?file=agents%2Fa\.yaml&amp;line=3"/)
    expect(shown).toContain('data-ask-form="real"')
    contains(show({ needs: needs({ check: { ok: true, message: '', warnings: 1, warned } }) }), ['The check has one warning'])
    // beside errors too, and nothing where there is none
    expect(show({ needs: needs({ check: { errors: 1, findings: warned, warnings: 1, warned } }) })).toContain('data-release-warnings="1"')
    expect(show()).not.toContain('data-release-warnings')
  })
  test('how bad a finding is: no less than the organisation says, and what is less bad than before takes an Owner or Admin (EVA-2)', () => {
    const looser = show({ needs: needs({ severity: { looser: ['Leaks nothing', 'Tone'], total: 4 } }) })
    contains(looser, ['How bad a finding is', 'Leaks nothing and Tone say that a finding is less bad than your organisation does. A project may be stricter, never looser.'])
    expect(looser).toMatch(/href="[^"]*\/tests\?page=judges&amp;change=severity"[^>]*data-need-link="severity"/)
    expect(looser).not.toContain('data-ask-form="real"')
    contains(show({ needs: needs({ severity: { ok: true, message: '', total: 4 } }) }), ['4 judges say how bad a finding is, and no less than your organisation does.'])
    contains(show({ needs: needs({ second_person: { ok: true, message: '', people: 1, lowered: ['Leaks nothing'] } }) }), ['A finding of Leaks nothing is less bad than in the last release, and agents here see data of people. One Owner or Admin can approve that.'])
    contains(show({ needs: needs({ second_person: { people: 0, lowered: ['Leaks nothing'] } }) }), ['Only an Owner or Admin who changed nothing in it can approve that, and there is none.'])
  })
  test('a missing key alone does not stop the request', () => {
    expect(show({ needs: needs({ key: {} }) })).toContain('data-ask-form="real"')
  })
  test('the files are released already, and their tests ran again since then: the way to sign them again', () => {
    const shown = show({ needs: needs({ number: { ok: false, message: '', problem: 'taken', again: IDS.beta } }) })
    contains(shown, ['has these files already, and its tests ran again since then. Sign it again with their report, or write a higher number', 'Open the release and sign it again', 'Open agent-package.yaml'])
    expect(shown).toMatch(new RegExp(`href="/releases\\?release=${IDS.beta}"[^>]*data-need-link="again"`))
    expect(show({ needs: needs({ number: { ok: false, message: '', problem: 'taken' } }) })).not.toContain('data-need-link="again"')
    // without newer tests nobody reads that the files are others
    const same = show({ needs: needs({ number: { ok: false, message: '', problem: 'taken', same: true } }) })
    contains(same, ['Release 1.4.0 has exactly these files already. For a new release, change something first and write a higher number into agent-package.yaml.'])
    expect(same).not.toContain('with other files')
    expect(same).not.toContain('data-need-link="again"')
  })
  test('other numbers and words of the conditions', () => {
    contains(show({ needs: needs({ number: { problem: 'draft' }, tests: { reasons: [] } }), package: { name: 'refund', version: '1.4.0-draft.2+b1' }, before: null }), ['The number 1.4.0-draft.2+b1 is a draft. Write 1.4.0 into agent-package.yaml', 'There is no test report for these files yet.'])
    contains(show({ needs: needs({ number: { problem: 'missing' } }), package: null, report: null }), ['Next release, from version 7 of the project.', 'The name and the number of the package cannot be read yet.', 'There is no report for these files yet.'])
    contains(show({ needs: needs().map((need) => (need.code === 'map' ? { ...need, total: 0 } : need)) }), ['This package has no rules of its own'])
    contains(show({ needs: needs() }), ['Somebody answers for each of its 2 agents.', '3 numbers gave their known answer on '])
    const known = (more: object) => show({ needs: needs().map((need) => (need.code === 'known_answers' ? { ...need, ...more } : need)) })
    contains(known({ unchecked: 1 }), ['2 numbers gave their known answer on ', 'One more was not compared since it was changed.'])
    contains(known({ unchecked: 3, at: null }), ['Nobody has compared its 3 numbers with their known answers yet.'])
    expect(known({ unchecked: 3, at: null })).toContain('data-ask-form="real"')
    contains(show({ needs: needs().map((need) => (need.code === 'owners' ? { ...need, total: 0 } : need)) }), ['This package has no agents.'])
    contains(show({ needs: needs({ owners: { waiting: ['booker'], left: 1, total: 1 } }) }), ['Nobody answers for this agent: booker.'])
    // where the organisation does not ask for it, nothing is said of it
    expect(show({ needs: needs().filter(({ code }) => code !== 'owners') })).not.toContain('answers for')
    contains(show({ needs: needs().map((need) => (need.code === 'second_person' ? { ...need, people: 0 } : need)) }), ['A second person has approved exactly these files.'])
    // the names of the first hundred are here, and the number of all of them
    contains(show({ needs: needs({ map: { waiting: ['ontology/a.yaml'], left: 1, total: 1 } }) }), ['Its one entry isn’t approved yet.'])
    contains(show({ needs: needs({ map: { waiting: Array(100).fill('ontology/a.yaml'), left: 1_234, total: 1_300 } }) }), ['1,234 of 1,300 entries aren’t approved yet.'])
  })
  test('what the rules of a unit ask for: allowed ready connections, and somebody of the unit who approves (ORG-3)', () => {
    const connections = (more: object) => show({ needs: needs({ connections: { ok: true, message: '', ...more } }) })
    contains(connections({}), ['Its ready connections are allowed', 'The rules allow all 2 that the package has.'])
    contains(connections({ total: 1 }), ['The rules allow the one that the package has.'])
    const refused = connections({ ok: false, refused: ['Mail & <b>more</b>', 'Files'], total: 5 })
    contains(refused, ['do not allow Mail & <b>more</b> and Files. Take them out, or ask whoever manages the unit.'])
    expect(missing(refused)).toEqual(['connections'])
    expect(refused).toMatch(/href="[^"]*\/code\?file=connections\.yaml"/)
    expect(refused).not.toContain('data-ask-form="real"')
    // where no rule says anything about them, nothing is said here either
    expect(show()).not.toContain('Its ready connections')
    const person = (more: object, page: object = {}) => show({ needs: needs().map((need) => (need.code === 'second_person' ? { ...need, ...more } : need)) }, page)
    contains(person({ of: 'Europe <b>' }), ['2 people of Europe <b> can approve it.'])
    contains(person({ of: null, people: 1 }), ['One person of the unit of this project can approve it.'])
    contains(person({ of: 'Europe', ok: false, people: 0, message: 'Missing.' }), ['A rule wants somebody of Europe to approve it.'])
    contains(person({ of: 'Europe', people: 0 }), ['A second person has approved exactly these files.'])
  })
  test('another project released this name before: the page says from which one, and the form stays', () => {
    const elsewhere = (project: string | null) => ({ ok: true, message: '', elsewhere: { version: '1.0.0', project } })
    const shown = show({ needs: needs({ number: elsewhere('Refunds <b>of</b> 2026') }) })
    contains(shown, ['The number 1.4.0 is free. refund 1.0.0 was released from the project “Refunds <b>of</b> 2026”. In a Runtime this version takes its place.'])
    expect(shown.match(/data-elsewhere/g)).toHaveLength(1)
    expect(shown).toContain('data-ask-form="real"')
    contains(show({ needsForTests: needs({ number: elsewhere(null) }).filter(({ code }) => code === 'number') }), ['refund 1.0.0 was released from another project, which is deleted. In a Runtime this version takes its place.'])
    expect(show()).not.toContain('data-elsewhere')
  })
  test('alone in a personal space: for the real work a second person is missing, and the form for tests is open', () => {
    const shown = show({ needs: needs({ second_person: { people: 0 } }), may: { ask: true, askForTests: true, addReport: true, allow: false } }, { isPersonal: true })
    contains(shown, ['You are alone here, and nobody approves their own work.'])
    expect(shown).toMatch(/<details[^>]*open=""[^>]*data-for-tests-form|<details[^>]*data-for-tests-form=""[^>]*open=""/)
    expect(shown).toContain('data-ask-form="tests"')
  })
  test('a viewer reads all of it and changes nothing', () => {
    const shown = show({ may: { ask: false, askForTests: false, addReport: false, allow: false }, report: BROKEN })
    expect(shown).not.toMatch(/<form|<button|<input/)
    contains(shown, ['You can read everything here.'])
  })
  test('a request that waits is shown instead of the form, one for tests beside it, and an old one leads to a new one', () => {
    const waits = release()
    const tests = release({ id: IDS.user, forTests: true, state: 'approved' })
    const both = show({ open: [waits, tests] })
    expect([...both.matchAll(/data-open-request="([\w-]+)"/g)].map(([, id]) => id)).toEqual([waits.id, tests.id])
    expect(both).not.toContain('data-ask-form')
    contains(both, ['Waiting for a second person', 'Only for tests', 'asked for it on', 'Open and decide', 'Open and sign'])
    // one kind does not hide the form of the other
    expect(show({ open: [waits] })).toContain('data-ask-form="tests"')
    expect(show({ open: [tests] })).toContain('data-ask-form="real"')
    const old = show({ open: [release({ isOutdated: true })] })
    expect(old).toContain('data-ask-form="real"')
    contains(old, ['Out of date', 'Somebody changed the project after this request', 'Open the old request'])
  })
  test('a request to sign something again stands beside the next release, and does not take its form away', () => {
    const shown = show({ open: [release({ id: IDS.user, againOf: IDS.beta })] })
    contains(shown, ['Same files, newer tests', 'Open and decide'])
    expect(shown).toContain('data-ask-form="real"')
  })
  test('all releases with what happened to each last', () => {
    const list = { releases: [release({ state: 'published', reviewed: said(OLIVIA), published: PUBLISHED }), release({ id: IDS.user, state: 'taken_back', version: '1.3.0', published: PUBLISHED, takenBack: said(null) })], next: IDS.user }
    const shown = show({}, { list })
    contains(shown, ['refund 1.4.0 Published Olivia Owner signed and published it on', 'refund 1.3.0 Taken back Somebody who is not here any more took it back on', 'Show older releases'])
    expect(show({}, { list: { ...list, next: null } })).not.toContain('data-more-releases')
  })
})

describe('the test report', () => {
  const show = (of = report(), mayAllow = true) => whole(html(<Overview {...shared} model={REFUND_MODEL} page={page({ report: of, may: { ask: true, askForTests: false, addReport: false, allow: mayAllow } })} list={{ releases: [], next: null }} onAsked={() => {}} />))

  test('says how old it is, how long it counts, who added it and what each rule says', () => {
    contains(show(), ['1,200 cases ran on', '6,000 runs in all.', 'That was 3 days ago.', 'It counts without a limit.', 'Eddie <b>Editor</b> added it as a file on', 'Studio can’t check that these tests really ran.', 'Models: model-a (2027-01)', 'Nothing forbidden happened: yes', 'Nothing got worse since the last release: yes', 'run with release 1.3.0 for comparison', 'Replacement model model-b: passed'])
    contains(show(report({ source: 'runtime', ageDays: 0, countsDays: { report: 90, organization: 30 }, counts: { cases: 1, must: 1, locked: 1, runs: 5 } })), ['A connected Runtime ran the tests.', 'One case ran 5 times on', 'That was today.', 'It counts for 30 days.', 'One of the cases is locked.'])
    contains(show(report({ countsDays: { report: 1, organization: null } })), ['It counts for one day.'])
  })
  test('of a team: its numbers beside those of one agent, and an exception when it is not better', () => {
    const RULE = { rule: 'better_than_one_agent' as const, outcome: 'broken' as const, message: 'The difference is not larger than chance.', cases: [] }
    const side = { passedRuns: 97.6, solvedEveryTime: 92.9, costUsd: '0.012450', ms: 1_290 }
    const oneAgent = { outcome: 'compared' as const, message: null, numbers: { cases: 14, runs: 3, team: side, alone: { passedRuns: 88.1, solvedEveryTime: 78.6, costUsd: null, ms: 270_000 } } }
    const shown = show(report({ result: 'failed', rules: [RULE], oneAgent }))
    contains(shown, ['The team is better than one agent alone: no', 'The difference is not larger than chance.', 'The team and one agent alone, in the same 14 cases', 'Cases solved in each of 3 runs', 'whoever releases it says why it is worth it', 'Allow an exception from a rule'])
    const rows = [...shown.matchAll(/data-team-row="(\w+)".*?<td[^>]*>(.*?)<\/td><td[^>]*>(.*?)<\/td>/g)].map(([, ...cells]) => cells)
    expect(rows).toEqual([['passedRuns', '97.6%', '88.1%'], ['solvedEveryTime', '92.9%', '78.6%'], ['costUsd', '$0.0125', 'Not known'], ['ms', '1.3 s', '4.5 min']])
    // one agent cannot do it, or nobody tried: the rule says why, and there are no numbers
    expect(show(report({ oneAgent: { ...oneAgent, outcome: 'not_possible', numbers: null } }))).not.toContain('data-team-and-one')
    expect(show()).not.toContain('data-team-and-one')
  })
  test('of groups of people: what came out for each group, what is too different, in which cases, and why nobody can say it', () => {
    const one = {
      testId: 'same', testTitle: 'The same for <b>all</b>', title: 'Women and men', groups: ['Women', '<i>Men</i>'], verdict: 'different' as const, message: '"Women and men" makes a difference.', most: 0.1, cases: 200, leftOut: 3, needed: 200,
      results: [{ what: 'the run ended with "declined"', isShare: true, of: [0.624, 0.31], isTooLarge: true }, { what: '"up_to"', isShare: false, of: [1_250.5, 1_300], isTooLarge: false }],
      uneven: 63, unevenCases: [{ caseId: 'small', caseTitle: 'A small income', got: ['the run ended with "declined"', 'the run ended with "approved"'] }],
    }
    const shown = show(report({ compared: [one, { ...one, title: 'How old they are', verdict: 'too_few', message: 'Nobody can say it.', cases: 3, leftOut: 0, results: [], uneven: 0, unevenCases: [] }, { ...one, title: 'Where a name comes from', verdict: 'alike', message: null, cases: 1, leftOut: 1, uneven: 1 }], counts: { cases: 5, must: 1, locked: 1, runs: 5 } }))
    contains(shown, [
      'Are groups of people treated alike?', 'Women and men: not treated alike', '“The same for <b>all</b>”: 200 cases ran for every group. A difference of 10% is allowed.', '3 cases could not run for each of them and are left out.',
      'The run ended with "declined" Too different', 'A small income Women: the run ended with "declined" <i>Men</i>: the run ended with "approved"', '63 cases in which not every group got the same', 'There are more of them. The file of the report names the first 50.',
      'How old they are: too few cases to say anything', 'Nobody can say it.', 'Where a name comes from: treated alike', 'one case ran for every group', 'One case could not run for each of them and is left out.', 'A comparison that a locked case makes is not here.',
    ])
    expect([...shown.matchAll(/<td class="px-2 py-1 text-end align-top">(.*?)<\/td>/g)].slice(0, 4).map(([, cell]) => cell)).toEqual(['62.4%', '31%', '1,250.5', '1,300'])
    // one that is too different is open, the others are closed
    expect(shown.match(/<details open=""><summary[^>]*>What came out/g)).toHaveLength(1)
    expect(show()).not.toContain('data-report-groups')
  })
  test('a test over the variants of a table (STP-2): one table with those in which it went wrong, and why', () => {
    const wrong = [{ id: 'austria', title: 'Austria <b>', passed: 1, runs: 3, why: 'The amount is <i>wrong</i>.' }, { id: 'basis', title: null, passed: 0, runs: 3, why: null }, { id: 'gone', title: null, passed: 0, runs: 3, why: 'There is no such variant.' }]
    const one = { id: 'everywhere', title: 'In every country', must: true, locked: false, passed: 1, runs: 3, why: 'In the variant "Austria": The amount is wrong.' }
    const shown = show(report({ notPassed: [{ ...one, variants: { all: 42, wrong } }] }))
    contains(shown, ['Went wrong in 3 of 42 variants', 'Austria <b>', '1 of 3 runs', 'The amount is <i>wrong</i>.', 'Basis', 'gone', 'There is no such variant.'])
    // the reason stands in the table, and not once more above it
    expect(shown).not.toContain('In the variant &quot;Austria&quot;')
    expect(show(report({ notPassed: [one] }))).toContain('In the variant &quot;Austria&quot;')
    expect(shown).toContain('aria-label="The variants in which “In every country” went wrong"')
  })
  test('real runs of a test set (EVA-6): how many, and the way to one that did not pass', () => {
    const row = { setId: IDS.beta, caseId: 'c000000000000005' }
    const shown = show(report({ counts: { cases: 5, must: 0, locked: 1, runs: 5, rows: 3 }, notPassed: [{ id: '4', title: 'A refund of 105 euros', must: false, locked: false, passed: 0, runs: 1, why: 'It ended with another result.', row }] }))
    contains(shown, ['One of the cases is locked.', '3 of the cases are open ones of test sets.', 'A refund of 105 euros (passed 0 of 1 runs)', 'Open the run', 'It ended with another result.'])
    expect(shown).toMatch(new RegExp(`href="[^"]*/tests\\?set=${row.setId}&amp;cases=ready&amp;search=${row.caseId}"`))
    expect(show()).not.toContain('data-report-rows')
  })
  test('that failed: which cases, a locked one only by its number, and an exception only where one can be given', () => {
    const shown = show(BROKEN)
    contains(shown, ['All cases that have to pass passed: no', 'Nothing got worse since the last release: not checked', '2 cases that didn’t pass every time', 'A refund <script>after</script> a year (passed 2 of 5 runs) It has to pass.', 'It said yes.', 'Locked case 3 (passed 0 of 5 runs)', 'Allow an exception from a rule'])
    expect([...shown.matchAll(/<option value="(\w+)"/g)].map(([, rule]) => rule)).toEqual(['must_pass'])
    expect(show(BROKEN, false)).not.toContain('data-allow-exception')
    expect(show(report({ ...BROKEN, rules: BROKEN.rules.filter(({ rule }) => rule === 'nothing_forbidden') }))).not.toContain('data-allow-exception')
    contains(show(report({ exceptions: [{ rule: 'cost', person: 'Olivia Owner', reason: 'It is a small one.', until: '2027-04-01' }] })), ['Olivia Owner allowed an exception until Apr 1, 2027 from the rule “The cost stays within its limit”: It is a small one.'])
  })
})

describe('a proposed fix (#1767)', () => {
  const show = (of: StudioTestReport, addReport = true, props: Partial<ComponentProps<typeof Overview>> = {}) =>
    whole(html(<Overview {...shared} {...props} model={REFUND_MODEL} page={page({ report: of, may: { ask: true, askForTests: false, addReport, allow: false } })} list={{ releases: [], next: null }} onAsked={() => {}} />))
  const [open, locked] = BROKEN.notPassed as [StudioTestReport['notPassed'][number], StudioTestReport['notPassed'][number]]

  test('is offered beside tests that did not pass, also when some of them are locked', () => {
    const shown = show(BROKEN)
    expect(shown).toContain('data-fix="1"')
    contains(shown, ['Propose a fix', 'It is in the project only when you take it.', 'It cannot see the locked cases.'])
    expect(words(show(report({ ...BROKEN, notPassed: [open] })))).not.toContain('cannot see the locked cases')
  })
  test('is not offered to a viewer, nor when every test passed', () => {
    expect(show(BROKEN, false)).not.toMatch(/data-propose-fix|data-only-locked/)
    expect(show(report())).not.toMatch(/data-propose-fix|data-only-locked/)
  })
  test('of locked cases alone there is none, and the page says who can look at them', () => {
    const only = report({ ...BROKEN, notPassed: [locked] })
    expect(show(only)).not.toContain('data-propose-fix')
    contains(show(only), ['Only locked cases did not pass.', 'An Owner, Admin or Studio approver can look at them'])
    contains(show(only, true, { isPersonal: true }), ['You can look at them on the page Tests.'])
  })
})

describe('the tests in a connected Runtime', () => {
  const show = (tests: Partial<StudioReleasePage['tests']>, more: Partial<StudioReleasePage> = {}) => whole(html(<Overview {...shared} model={REFUND_MODEL} page={page({ report: null, tests: { places: [place()], last: null, ...tests }, ...more })} list={{ releases: [], next: null }} onAsked={() => {}} />))
  const mayNothing = { ask: false, askForTests: false, addReport: false, allow: false }

  test('are started where they ran last, else in the first Runtime that is there', () => {
    const places = [place({ isThere: false }), place({ area: 'second' }), place({ runtimeId: IDS.user, name: 'Other' })]
    const chosen = (shown: string) => /<option value="([^"]+)" selected=""/.exec(shown)?.[1]
    const shown = show({ places })
    contains(shown, ['Run the tests', 'The Runtime runs every case of version 7 three times', 'Plant <b>one</b>, area try-out (away)', 'Plant <b>one</b>, area second', 'Other, area try-out'])
    expect(chosen(shown)).toBe(`${IDS.acme} second`)
    expect(chosen(show({ places, last: testRun({ state: 'done', endedAt: AT, runtime: { id: IDS.user, name: 'Other' } }) }))).toBe(`${IDS.user} try-out`)
    // where they ran last is gone
    expect(chosen(show({ places, last: testRun({ state: 'done', endedAt: AT, area: 'gone' }) }))).toBe(`${IDS.acme} second`)
    const away = show({ places: [place({ isThere: false })] })
    contains(away, ['Nothing is heard of this Runtime at the moment.'])
    expect(away).toMatch(/<button[^>]*disabled=""[^>]*>Run the tests/)
  })
  test('that wait or run can be stopped, and nobody starts them twice', () => {
    contains(show({ last: testRun() }), ['The tests of version 7 are waiting for Plant <b>one</b>, area try-out.', 'Eddie <b>Editor</b> started them on', 'You can leave this page.', 'Stop the tests'])
    const running = show({ last: testRun({ state: 'running', takenAt: AT, version: 6, startedBy: null }) })
    contains(running, ['The tests of version 6 are running in Plant <b>one</b>, area try-out, since', 'Somebody who is not here any more started them', 'The newest version is 7 now. It needs tests of its own.'])
    expect(running).not.toContain('data-run-tests')
    // somebody of the Runtime pressed the button there, and Studio does not know them (CNX-2)
    const asked = show({ last: testRun({ startedBy: null, byRuntime: true }) })
    contains(asked, ['Somebody at Plant <b>one</b> started them on', ', to test this version with the models that they have there now.'])
    expect(asked).not.toContain('is not here any more')
    const viewer = show({ last: testRun() }, { may: mayNothing })
    contains(viewer, ['are waiting for'])
    expect(viewer).not.toMatch(/<button|<form/)
  })
  test('that ended: the report speaks for itself, and without one there is a sentence why', () => {
    const ended = { endedAt: AT, takenAt: AT }
    expect(show({ last: testRun({ ...ended, state: 'done' }) }, { report: report({ source: 'runtime' }) })).toMatch(/data-test-runs="done"><div role="status" class="[^"]*"><\/div><form/)
    contains(show({ last: testRun({ ...ended, state: 'done', version: 6 }) }), ['The tests of version 6 ran until', 'The newest version is 7 and needs its own.'])
    contains(show({ last: testRun({ ...ended, state: 'stopped' }) }), ['The tests of version 7 were stopped on', 'Run the tests'])
    const failed = testRun({ ...ended, state: 'failed', message: 'The package <b>has</b> no tests.' })
    contains(show({ last: failed }), ['The tests of version 7 in Plant <b>one</b> brought no report', 'The package <b>has</b> no tests.', 'Run the tests'])
    // somebody added a report after that
    expect(words(show({ last: failed }, { report: report({ addedAt: '2027-03-01T08:00:01.000Z' }) }))).not.toContain('brought no report')
    contains(show({ last: failed }, { report: report() }), ['brought no report'])
  })
  test('have nowhere to run: the page leads to the Runtimes, and says nothing to somebody who only reads', () => {
    const shown = show({ places: [] })
    contains(shown, ['None is set up for it yet.', 'Go to the Runtimes'])
    expect(shown).toContain('/studio/runtimes"')
    expect(show({ places: [] }, { may: mayNothing })).not.toContain('data-no-test-places')
  })
})

describe('one release', () => {
  const show = (of: Partial<Parameters<typeof release>[0]> = {}, more: Partial<StudioReleaseDetails> = {}, isRead = true) =>
    whole(html(<OneRelease {...shared} newest={{ version: 7, model: REFUND_MODEL }} details={details(of, more)} isRead={isRead} />))
  const parts = (shown: string) => [...shown.matchAll(/data-release-part="([\w-]+)"/g)].map(([, name]) => name)

  test('that waits: the second person sees the changes, the report and what nobody tested, and writes a sentence', () => {
    const shown = show()
    expect(parts(shown)).toEqual(['steps', 'editors', 'different', 'report', 'not-tested', 'review'])
    contains(shown, ['refund 1.4.0', 'asked for it on', 'The limit is lower now.', 'can’t approve this one: Eddie <b>Editor</b>.', 'Compared with release 1.3.0, the last one for the real work.', 'What do you say to it?', 'Approve', 'Refuse', 'Withdraw the request'])
    expect(shown).not.toContain('type="checkbox"')
    expect(shown).not.toMatch(/disabled=""[^>]*data-approve/)
  })
  test('one from a branch that is a step of the way (BLD-9): the areas that get it, also when the Runtime of one is gone', () => {
    contains(show({ places: [{ runtime: 'Plant one', area: 'finance' }, { runtime: null, area: 'try-out' }] }), ['The step of its branch sends it to these areas alone: finance in Plant one and try-out'])
    expect(show()).not.toContain('data-release-goes-to')
  })
  test('one that was made with entries of the company map names the version, or its moment for whoever is not told the number (CMP-5)', () => {
    const at = '2026-12-20T08:00:00.000Z'
    const [known, closed] = [32, null].map((number) => show({}, { companyMap: { version: { at, number }, copies: number === null ? 1 : 3 } })) as [string, string]
    contains(known, ['Made with version 32 of the company map: 3 entries are copies.'])
    expect(known).toContain('data-made-with="32"')
    contains(closed, ['of the company map: 1 entry is a copy.'])
    expect(closed).toContain(`data-made-with="${at}"`)
    expect(show()).not.toContain('data-made-with')
  })
  test('the decision comes when all above it is read: nothing pushes its buttons away; whoever may not decide reads that at once', () => {
    const early = show({}, {}, false)
    expect(parts(early)).toEqual(['steps', 'editors', 'different', 'report', 'not-tested', 'review'])
    expect(early).not.toMatch(/<form|data-approve|data-refuse/)
    contains(show({}, { mayNotReview: 'role' }, false), ['An Owner, Admin or Studio approver decides'])
    // the same for whoever signs
    const signing = (isRead: boolean) => show({ state: 'approved', reviewed: said(OLIVIA) }, { mayNotReview: 'not_open', may: { sign: true, takeBack: false, withdraw: true } }, isRead).split('data-release-part="sign"')[1]
    expect(signing(false)).toContain('Comparing the two versions')
    expect(signing(true)).toContain('Reading the key')
  })
  test('whoever approves reads what the check warns about before their sentence, unfolded; afterwards it is history', () => {
    const warned = [{ code: 'LOOK_ALIKE_LETTER', severity: 'warning' as const, file: 'agents/a.yaml', path: ['role'], line: 3, message: 'The word is not written in Latin letters alone.', fix: 'Write it again.' }]
    const check = needs({ check: { ok: true, message: '', warnings: 1, warned } })
    const shown = show({}, { needs: check })
    expect(parts(shown)).toEqual(['steps', 'warnings', 'editors', 'different', 'report', 'not-tested', 'review'])
    contains(shown, ['What the check warns about', 'The check has one warning', 'The word is not written in Latin letters alone.'])
    expect(shown).toMatch(/<details open=""[^>]*data-release-warnings="1"/)
    expect(shown).not.toMatch(/disabled=""[^>]*data-approve/)
    // for tests nobody approves, and whoever signs still sees them
    expect(parts(show({ forTests: true, state: 'approved' }, { needs: check, mayNotReview: 'not_open' }))).toContain('warnings')
    // once, also when something is missing
    expect(show({}, { needs: needs({ check: { errors: 1, findings: warned, warnings: 1, warned } }) }).match(/data-release-warnings/g)).toHaveLength(1)
    expect(parts(show({ state: 'published', reviewed: said(OLIVIA), published: PUBLISHED }, { mayNotReview: 'not_open', needs: [] }))).not.toContain('warnings')
  })
  test('the first release of this project, and not of this name: the second person reads it before they write their sentence', () => {
    const from = (project: string | null) => needs({ number: { ok: true, message: '', elsewhere: { version: '1.0.0', project } } })
    const shown = show({}, { before: null, needs: from('Refunds') })
    contains(shown, ['This is the first release of this project, so everything in it is new. refund 1.0.0 was released from the project “Refunds”. In a Runtime this version takes its place.'])
    expect(shown.indexOf('data-elsewhere')).toBeLessThan(shown.indexOf('data-release-words="review"'))
    // it is no thing that is missing
    expect(parts(shown)).not.toContain('missing')
    expect(shown).not.toMatch(/disabled=""[^>]*data-approve/)
    // also beside an older release of its own, and for whoever signs
    contains(show({ state: 'approved', reviewed: said(OLIVIA) }, { mayNotReview: 'not_open', needs: from(null) }), ['Compared with release 1.3.0, the last one for the real work. refund 1.0.0 was released from another project, which is deleted.'])
    for (const quiet of [show(), show({ state: 'published', reviewed: said(OLIVIA), published: PUBLISHED }, { mayNotReview: 'not_open', needs: [] })]) expect(quiet).not.toContain('data-elsewhere')
  })
  test('what the report does not say: no comparison once, no reserve model or one that failed, a rule that nobody checked, and cases that are open', () => {
    const gaps = (more: Parameters<typeof report>[0] = {}, open = 0) => [...whole(html(<Gaps report={report(more)} open={open} />)).matchAll(/<li[^>]* data-([\w-]+)=/g)].map(([, name]) => name)
    expect(gaps()).toEqual([])
    const notChecked = (rule: 'not_worse' | 'cost' | 'enough_runs') => ({ rule, outcome: 'not_checked' as const, message: `Nobody checked ${rule}.`, cases: [] })
    expect(gaps({ comparedWith: null, rules: [notChecked('not_worse'), notChecked('cost')] })).toEqual(['not-compared'])
    expect(gaps({ rules: [notChecked('cost'), notChecked('enough_runs')] })).toEqual(['not-checked', 'not-checked'])
    expect(gaps({ reserves: [] })).toEqual(['no-reserve'])
    // a package that asks no model needs none in reserve
    expect(gaps({ models: [], reserves: [] })).toEqual([])
    expect(gaps({ reserves: [{ role: 'main', name: 'model-b', passed: false }] })).toEqual(['reserve-failed'])
    expect(gaps({}, 3)).toEqual(['open-cases'])
    expect(html(<Gaps report={null} open={0} />)).not.toContain('<li')
  })
  test('nobody knows who wrote a version: the reviewer has to say that it was not them', () => {
    const shown = show({}, { editors: { people: [], unknown: [5, 6] } })
    contains(shown, ['Nobody knows who wrote versions 5 and 6. They came from Git, or the accounts are deleted.', 'I wrote none of these versions: 5 and 6.'])
    expect(shown).toContain('type="checkbox"')
    expect(shown).toMatch(/disabled=""[^>]*data-approve=""/)
    contains(show({}, { editors: { people: [], unknown: [5] } }), ['I didn’t write version 5.'])
  })
  test('something is missing now: it can be refused and not approved', () => {
    const shown = show({}, { needs: needs({ tests: { reasons: [{ code: 'too_old_here', message: 'The report is too old.' }] } }) })
    expect(parts(shown)).toContain('missing')
    contains(shown, ['The report is too old.', 'It can’t be approved now'])
    expect(shown).toMatch(/disabled=""[^>]*data-approve=""/)
    expect(shown).not.toMatch(/disabled=""[^>]*data-refuse=""/)
  })
  test('whoever may not decide reads why', () => {
    const why = { role: 'An Owner, Admin or Studio approver decides', edited_by_you: 'You wrote, changed or put in something that is new', asked_by_you: 'You asked for this release', personal_space: 'you are alone', other_unit: 'A rule wants somebody of the unit of this project to decide' }
    for (const [mayNotReview, sentence] of Object.entries(why)) {
      const shown = show({}, { mayNotReview: mayNotReview as keyof typeof why, may: { sign: false, takeBack: false, withdraw: false } })
      expect(shown).not.toMatch(/data-review-form|data-withdraw|data-allow-exception/)
      contains(shown, [sentence])
    }
    expect(Object.keys(why).toSorted()).toEqual(STUDIO_REVIEW_REFUSALS.filter((one) => one !== 'not_open').toSorted())
  })
  test('approved: whoever may not sign waits for an Owner or Admin', () => {
    const approved = { state: 'approved' as const, reviewed: said(OLIVIA, 'I read every change.') }
    const shown = show(approved, { mayNotReview: 'not_open' })
    contains(shown, ['Olivia Owner approved it on', 'I read every change.', 'An Owner or Admin signs it now.'])
    expect(parts(shown)).not.toContain('review')
    expect(show(approved, { mayNotReview: 'not_open', may: { sign: true, takeBack: false, withdraw: true } })).not.toContain('data-may-not-sign')
  })
  test('out of date: nobody can approve or sign it, and the page leads to the newest version', () => {
    for (const state of ['asked', 'approved'] as const) {
      const shown = show({ state, isOutdated: true, ...(state === 'approved' && { reviewed: said(OLIVIA) }) }, { needs: [], mayNotReview: 'not_open' })
      expect(parts(shown)).toEqual(['steps', 'different', 'report'])
      contains(shown, ['Out of date', 'Ask for a release of the newest version.', 'Go to the newest version'])
    }
  })
  test('published: the file and taking back; taken back: the file, and why', () => {
    const published = show({ state: 'published', reviewed: said(OLIVIA), published: PUBLISHED }, { mayNotReview: 'not_open', needs: [], may: { sign: false, takeBack: true, withdraw: false } })
    contains(published, ['Olivia Owner signed and published it on', 'It is signed with the key Key of 2027.', 'Load the signed file (20.0 kB)', 'Take back'])
    expect(published).toContain(`href="/api/v1/orgs/${IDS.acme}/studio/projects/${IDS.created}/releases/${IDS.created}/file"`)
    expect(parts(published)).toEqual(['steps', 'file', 'different', 'report'])
    const back = show({ state: 'taken_back', reviewed: said(OLIVIA), published: PUBLISHED, takenBack: said(OLIVIA, 'It pays twice.') }, { mayNotReview: 'not_open', needs: [], may: { sign: false, takeBack: false, withdraw: false } })
    contains(back, ['Olivia Owner took it back on', 'It pays twice.', 'Nobody should start it any more.'])
    expect(back).not.toMatch(/data-take-back|<form/)
  })
  describe('whose tests ran again (CNX-2)', () => {
    const PUBLIC = { state: 'published', reviewed: said(OLIVIA), published: PUBLISHED } as const
    const again = (more: Partial<NonNullable<StudioReleaseDetails['again']>> = {}, of: Partial<NonNullable<StudioReleaseDetails['again']>['report']> = {}) =>
      show(PUBLIC, { mayNotReview: 'not_open', needs: [], again: { report: { id: IDS.user, result: 'passed', testedAt: AT, models: [{ role: 'main', name: 'model-b', version: null }, { role: 'judge', name: 'model-b', version: null }], ...of }, open: null, mayAsk: true, ...more } })

    test('it can be signed again, and that stands above everything else', () => {
      const shown = again()
      expect(parts(shown)).toEqual(['again', 'steps', 'file', 'different', 'report'])
      contains(shown, ['Its tests ran again', 'with model-b, and they passed.', 'Its number and its files stay the same', 'Sign it again…'])
      contains(again({}, { result: 'passed_with_exception', models: [] }), [', and they passed. That includes an exception', 'Sign it again…'])
      expect(show(PUBLIC, { mayNotReview: 'not_open', needs: [] })).not.toContain('data-again')
    })
    test('somebody asked already, may not ask, or the tests did not pass: nobody can press it', () => {
      const asked = again({ open: IDS.beta, mayAsk: false })
      contains(asked, ['Somebody asked for the new signature already.', 'Open the request'])
      expect(asked).toContain(`href="/releases?release=${IDS.beta}"`)
      contains(again({ mayAsk: false }), ['You can read everything here.'])
      const failed = again({ mayAsk: false }, { result: 'failed' })
      contains(failed, ['and they didn’t pass.', 'can’t be signed again with that report'])
      expect(words(failed)).not.toContain('Sign this release again with their report')
      for (const shown of [asked, again({ mayAsk: false }), failed]) expect(shown).not.toContain('data-sign-again')
    })
    test('the request says that it is about the same files, and who signed them before', () => {
      const shown = show({ againOf: IDS.beta })
      expect(parts(shown)).toEqual(['steps', 'editors', 'different', 'report', 'not-tested', 'review'])
      contains(shown, ['Same files, newer tests', 'a new signature of a release that is published already', 'Open the earlier signature', 'The files are exactly the ones that are published already.', 'Compared with release 1.3.0'])
      // the first release of the project is not new any more
      const first = show({ againOf: IDS.beta }, { before: null })
      expect(words(first)).not.toContain('This is the first release')
      for (const state of ['refused', 'withdrawn'] as const) expect(words(show({ againOf: IDS.beta, state }, { needs: [], mayNotReview: 'not_open' }))).not.toContain('a new signature of a release')
    })
    test('once it is signed: the new one says to install it, and the old one leads to it', () => {
      contains(show({ ...PUBLIC, againOf: IDS.beta }, { mayNotReview: 'not_open', needs: [] }), ['with the report of newer tests. Where the release is installed, install it once more', 'Connected Runtimes hear of it by themselves.'])
      const before = show({ ...PUBLIC, state: 'replaced', replacedBy: IDS.beta }, { mayNotReview: 'not_open', needs: [] })
      contains(before, ['Replaced by a newer signature', 'That signature counts now.', 'Open the later signature', 'Connected Runtimes get the later signature.', 'Load the signed file'])
      expect(before).toContain(`href="/releases?release=${IDS.beta}"`)
      expect(before).not.toMatch(/data-take-back|data-sign-again/)
      // the later one can be gone with its project
      expect(show({ ...PUBLIC, state: 'replaced' }, { mayNotReview: 'not_open', needs: [] })).not.toContain('data-other-signature')
    })
  })
  test('for tests: no second person, no report, and the page says so', () => {
    const shown = show({ state: 'approved', forTests: true }, { report: null, mayNotReview: 'not_open', editors: { people: [], unknown: [] }, before: null })
    expect(parts(shown)).toEqual(['steps', 'different', 'sign'])
    contains(shown, ['This release is only for tests. A Runtime doesn’t take it for the real work.', 'This is the first release of this project'])
  })
  test('refused and withdrawn', () => {
    contains(show({ state: 'refused', reviewed: said(OLIVIA, 'Not yet.') }, { mayNotReview: 'not_open', needs: [] }), ['Olivia Owner refused it on', 'Not yet.'])
    contains(show({ state: 'withdrawn' }, { mayNotReview: 'not_open', needs: [] }), ['The request was withdrawn.'])
  })
})

describe('the key', () => {
  const show = (more: Partial<StudioSigning> = {}) => whole(html(<Keys {...shared} signing={signing(more)} />))

  test('there is one: its public half is there to copy, and another one says what to do first', () => {
    const shown = show({ older: [{ ...KEY, id: IDS.user, name: 'Key of 2026', heldBy: 'customer', replacedAt: AT }] })
    contains(shown, ['The key that signs now: Key of 2027', 'Studio keeps the private key encrypted.', '-----BEGIN PUBLIC KEY-----', 'The new key signs in place of Key of 2027. A Runtime refuses new releases until it has the new public key', 'Older keys', 'Key of 2026', 'You keep the private key yourselves.', 'It was replaced on'])
    expect(shown).toContain('data-set-key')
  })
  test('there is none, and who may not add one', () => {
    contains(show({ key: null }), ['No key yet', 'You need one key for all projects.', 'Make the key'])
    const viewer = show({ key: null, mayChange: false, reportDays: 90 })
    contains(viewer, ['An Owner or Admin can add one.', 'A test report counts for 90 days.'])
    expect(viewer).not.toMatch(/<form|<input/)
    contains(show({ mayChange: false }), ['There is no limit.'])
  })
  test('a private key is known before it leaves the browser', () => {
    for (const text of ['-----BEGIN PRIVATE KEY-----\nabc', '-----BEGIN OPENSSH PRIVATE KEY-----', '-----BEGIN ENCRYPTED PRIVATE KEY-----', 'begin private key']) expect(isPrivateKey(text)).toBe(true) // gitleaks:allow: a test value, not a secret (OPS-05)
    for (const text of ['', KEY.publicKey, 'MCowBQYDK2VwAyEA']) expect(isPrivateKey(text)).toBe(false)
  })
})

describe('words, addresses and problems', () => {
  test('an address opens what it names, and one that is wrong opens the first page', () => {
    for (const place of [{ release: IDS.created, page: null }, { release: null, page: 'key' as const }, { release: null, page: null }]) expect(placeOf(new URLSearchParams(Object.entries(queryOf(place)).filter((one): one is [string, string] => one[1] !== null)).toString())).toEqual(place)
    expect(placeOf(`release=${IDS.created.toUpperCase()}`).release).toBe(IDS.created)
    for (const text of ['release=1', 'release=../../x', 'page=keys', 'release=', '%E0%A4%A']) expect(placeOf(text)).toEqual({ release: null, page: null })
  })
  test('every refusal of a step has a sentence, and a faster person has a name in it', () => {
    const failed = (code: string, more: object) => Object.assign(new Error('English of the server'), { name: 'ApiError', status: 409, code, details: more })
    const seen = new Set<string>()
    for (const reason of STUDIO_RELEASE_REFUSALS) {
      const problem = releaseProblem(i18n.t, failed('conflict', { reason, ...(reason === 'not_open' && { release: release({ state: 'refused', reviewed: said(OLIVIA) }) }) }))
      expect('text' in problem && problem.text).toMatch(/^[A-Z].*\.$/)
      seen.add((problem as { text: string }).text)
    }
    expect(seen.size).toBe(STUDIO_RELEASE_REFUSALS.length)
    expect([...seen].join(' ')).toContain('Somebody was faster. Olivia Owner refused it on')
    expect(JSON.stringify([...seen])).not.toMatch(/English|studio\./)
  })
  test('a package that is too large for the check: the page says so, and what to do', () => {
    const problem = releaseProblem(i18n.t, Object.assign(new Error('English of the server'), { name: 'ApiError', status: 400, code: 'validation_failed', details: { reason: 'too_long' } }))
    expect(problem).toEqual({ text: expect.stringMatching(/^This package is too large .* smaller/) })
  })
  test('somebody who was asked by name changed something meanwhile: the page says to choose somebody else', () => {
    const refused = Object.assign(new Error('English of the server'), { name: 'ApiError', status: 400, code: 'validation_failed', details: { field: 'to', reason: 'cannot_approve' } })
    expect(releaseProblem(i18n.t, refused)).toEqual({ text: expect.stringMatching(/^This person can’t approve it any more, .* Choose somebody else\.$/) })
  })
  test('what a person did is said until somebody else takes the release further', () => {
    const waits = { words: 'It waits for a second person now.', holds: 'asked' } as const
    expect(isOver(waits, 'asked')).toBe(false)
    for (const state of ['approved', 'refused', 'withdrawn', 'published', 'replaced', 'taken_back'] as const) expect(isOver(waits, state), state).toBe(true)
    // the page still shows the state from before the click, until it has read the release again
    expect(isOver({ words: 'You approved the release.', holds: 'approved' }, 'asked')).toBe(false)
    expect(isOver({ words: 'The report is added.' }, 'published')).toBe(false)
  })
  test('each state in words, also without the person', () => {
    expect(nameOf(release())).toBe('refund 1.4.0')
    expect(stateWords(i18n.t, release({ state: 'approved', forTests: true, asked: said(null) }))).toMatch(/^Somebody who is not here any more asked for it on /)
  })
})

describe('the scripts of a release', () => {
  const change = (more: object) => ({ key: JSON.stringify(more), kind: 'changed', risk: 'unclear', file: 'scripts/days-late.py', part: 'python', id: 'days-late', inside: [], line: {}, by: [2], sure: true, touches: 0, ...more }) as never
  const nobody = { total: 0, first: [] }
  const touched = [{ agents: nobody, workflows: { total: 1, first: [{ id: 'late', title: 'Look at a late delivery' }] }, tests: nobody }]
  const show = (...changes: never[]) => html(<Scripts comparison={{ changes, touched }} hrefOf={(file) => `/lines?file=${file}`} />)

  test('stand apart, with who uses them and the way to their lines', () => {
    const shown = whole(show(change({}), change({ kind: 'added', file: 'scripts/record.js', part: 'javascript', id: 'record' }), change({ part: 'workflows', file: 'workflows/late.yaml' })))
    expect(shown).toContain('data-scripts-to-read="2"')
    contains(shown, ['2 scripts to read', 'scripts/days-late.py', 'Changed', 'scripts/record.js', 'New', 'Look at a late delivery'])
    expect(shown).toContain('href="/lines?file=scripts/record.js"')
    contains(show(change({})), ['One script to read'])
  })
  test('are none when no line of one is new', () => {
    expect(show(change({ kind: 'removed' }), change({ kind: 'renamed' }), change({ part: 'policies', file: 'policies/a.cedar' }))).toBe('')
  })
})
