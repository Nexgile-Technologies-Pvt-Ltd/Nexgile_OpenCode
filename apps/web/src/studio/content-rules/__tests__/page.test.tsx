/** The page "Content rules" (SAF-1) as HTML, for each kind of person and state. In the browser: apps/web/e2e/studio/content-rules.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { CONTENT_PLACES, type ContentPlace } from '@nexgile/agent-spec/content'
import { changesOfRules, NOTHING_SEEN, type OrganizationRules, withoutSecrets } from '@nexgile/agent-spec/content-rules'
import { StudioContentRulesPage, type StudioContentRulesVersion } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { formatBytes } from '../../../format'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { ContentRulesView } from '../ContentRulesPage'
import { rulesOf } from '../rules'
import type { RulesPage } from '../use-rules'

setupI18n()
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()
/** Every text of the page is a text, and none is the name of one. */
const whole = (node: ReactNode) => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.|undefined|\[object|NaN/)
  expect(shown).not.toMatch(/<script|<b>/)
  return shown
}
const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })

const [ADAM, OLIVIA] = [{ id: IDS.user, name: 'Adam Admin' }, { id: IDS.acme, name: 'Olivia Owner' }]
const at = '2026-12-28T10:00:00.000Z'
const version = (number: number, state: StudioContentRulesVersion['state'], more: Partial<StudioContentRulesVersion> = {}): StudioContentRulesVersion => ({
  id: IDS.acme, number, state, revision: 1, backTo: null, writers: [ADAM], changed: { by: ADAM, at }, asked: state === 'draft' ? null : { by: ADAM, at, words: 'The works council asked for it.' }, refused: null,
  approved: state === 'signed' || state === 'approved' ? { by: OLIVIA, at, words: 'Read, and right.', examples: null } : null, signed: state === 'signed' ? { by: OLIVIA, at, key: 'Key of 2027', digest: 'a'.repeat(64), bytes: 2_500 } : null, ...more,
})
const at_ = (of: StudioContentRulesVersion, rules: OrganizationRules, before: OrganizationRules | null, isShown = true) => {
  const changes = changesOfRules(before ?? {}, rules)
  return { version: of, rules: isShown ? rules : withoutSecrets(rules), hasHidden: !isShown, since: before === null ? null : of.number - 1, changes: changes.slice(0, 500), moreChanges: Math.max(0, changes.length - 500) }
}
const EIGHT: OrganizationRules = {
  content: {
    places: { input: { iban: 'hide' }, from_outside: { iban: 'hide' }, to_model: { iban: 'hide', name: 'hide' }, to_system: { iban: 'hide' } }, own: [{ name: 'Projects', words: ['Bluebird', 'Kingfisher'], secret: true }, { name: 'Contracts', pattern: 'K-[0-9]{6}', then: 'note' }],
    harm: { places: { input: { hate: { medium: 'refuse' } } }, says: { refused: { en: 'Ask the works council about this text.' } } }, topics: [{ name: 'Prices', about: 'Prices that are not public.' }], readable: ['Example Corp'], shownToPeople: ['email'],
  },
  checks: { 'azure-content-safety': { places: ['input'], away: 'stop', found: 'refuse' }, 'valid-sql': { places: ['to_system'], away: 'ask' } }, models: { names: ['claude-*'], labels: ['eu'] }, memory: { services: ['agentcore', 'house'] }, outside: { places: ['e2b'] },
}
const NINE: OrganizationRules = { ...EIGHT, content: { ...EIGHT.content, places: { ...EIGHT.content!.places, input: { iban: 'hide', birth_date: 'hide' } } } }
const runtime = (name: string, more: object = {}) => ({ id: IDS.user, name, state: 'connected', lastSeenAt: at, areas: ['finance'], number: 8, reach: 'holds', problem: null, notHeld: [], ...more })
const page = (more: object = {}): StudioContentRulesPage =>
  StudioContentRulesPage.parse({ newest: null, draft: null, runtimes: [], key: { id: IDS.acme, name: 'Key of 2027', heldBy: 'studio' }, approvers: 1, mayNotReview: null, isPersonal: false, mayWrite: true, ...more })
const newest = at_(version(8, 'signed'), EIGHT, {})
const draft = (state: 'draft' | 'asked' | 'approved', more: Partial<StudioContentRulesVersion> = {}, rules = NINE) => at_(version(9, state, more), rules, EIGHT)

const view = (of: StudioContentRulesPage | null, more: Partial<RulesPage> = {}, props: Partial<ComponentProps<typeof ContentRulesView>> = {}) => whole(
  <ContentRulesView
    client={client} orgId={IDS.acme} slug="acme" older={null} isKeyOpen={false} set={null} sets={{ seen: null, outside: NOTHING_SEEN, error: null, again: () => {} }}
    of={{ page: of, error: null, again: () => {}, rules: rulesOf(of?.draft ?? of?.newest ?? null), notSaved: null, isSaving: false, save: async () => {}, choose: () => {}, take: () => {}, ...more } as RulesPage} {...props}
  />,
)
const has = (shown: string, parts: readonly string[], not: readonly string[] = []) => {
  for (const part of parts) expect(plain(shown), part).toContain(part)
  for (const part of not) expect(plain(shown), part).not.toContain(part)
}
/** The controls that change something. */
const controls = (shown: string) => (shown.match(/<select|<textarea|data-rules-(?:change|add|remove|ask|discard|withdraw|approve|refuse|sign-now|back)=|role="switch"(?![^>]*(?:disabled|aria-disabled="true"))/g) ?? []).length

describe('for somebody who may write', () => {
  test('nobody has written anything yet: each area decides, and the page says where a change goes', () => {
    const shown = view(page())
    has(shown, ['Nobody has written rules yet. What you change here goes into version 1, a draft.', '29 kinds', 'Each area decides', 'No Runtime is connected.', 'No topics.', 'Every model is allowed.', 'Nothing stays readable.', 'Where agents remember'], ['Ask for approval', 'Versions', 'works everywhere'])
    expect(controls(shown)).toBeGreaterThan(10)
  })
  test('a version works, and nobody has begun the next', () => {
    const shown = view(page({ newest, runtimes: [runtime('Kiel'), runtime('Austin', { areas: ['claims'] })] }))
    has(shown, ['Version 8 works everywhere', 'Where version 8 works', 'Kiel, finance', 'Austin, claims', 'What you change here goes into version 9', 'Version 8 was approved by Olivia Owner', 'Why: “The works council asked for it.”', `Signed file (${formatBytes(2_500)})`, 'Hidden from models', 'Hidden everywhere', 'Stop from', 'Ask the works council about this text.'], ['Ask for approval'])
    expect(shown).toContain(`/api/v1/orgs/${IDS.acme}/studio/content-rules/versions/8/file`)
  })
  test('a topic without a place counts only in what goes out, as in a Runtime, and one with all of them says so', () => {
    const topic = { name: 'Prices', about: 'Prices that are not public.' }
    const shown = (places?: ContentPlace[]) => plain(view(page({ newest: at_(version(8, 'signed'), { content: { topics: [{ ...topic, ...(places && { places }) }] } }, {}) })))
    expect(shown()).toContain('Refused · What goes out')
    expect(shown([...CONTENT_PLACES])).toContain('Refused · All texts')
  })
  test('classes of information: which there are, what each rule asks for, and what a case without one counts as', () => {
    const card = (shown: string) => plain(shown.split('data-rules-card="classes"')[1]!.split('data-rules-card=')[0]!).replaceAll(/\s+/g, ' ')
    const empty = view(page({ newest }))
    has(card(empty), ['Class of a case or a file UNOFFICIAL OFFICIAL OFFICIAL: Sensitive PROTECTED SECRET TOP SECRET', 'No class has a rule yet, so nobody looks for one.', 'Add a rule for a class'], ['Class of a case in which nothing names one'])
    const rules: OrganizationRules = { content: { classes: { scheme: 'pspf', unmarked: 'official', rules: [
      { from: 'official', systems: ['registry', 'mail'] }, { from: 'protected', models: { connections: ['own-au'] }, roles: ['case-officer'] }, { from: 'top-secret', models: { connections: ['own-au', 'own-nz'], labels: ['australia', 'sealed'] }, systems: [], roles: ['approver', 'case-officer'] },
    ] } } }
    const shown = view(page({ newest: at_(version(8, 'signed'), rules, {}) }))
    has(card(shown), [
      'OFFICIAL and higher: of the systems only “registry” and “mail”.', 'PROTECTED and higher: only the model “own-au”, only the role case-officer.',
      'TOP SECRET: only the models “own-au” and “own-nz”, only models with the labels “australia” and “sealed”, no other system, only the roles Approvers and case-officer.', 'Class of a case in which nothing names one',
    ], ['nobody looks for one'])
    expect(shown).toMatch(/<option value="official" selected="">OFFICIAL</)
    // whoever only reads has no button
    const read = view(page({ mayWrite: false, newest: at_(version(8, 'signed'), rules, {}) }))
    has(card(read), ['PROTECTED and higher: only the model “own-au”, only the role case-officer.', 'Class of a case in which nothing names one OFFICIAL'], ['Add a rule', 'Change', 'To the content rules'])
  })
  test('a draft: what is different, the way to the approval, and what it lacks', () => {
    const of = { newest, draft: draft('draft') }
    has(view(page(of)), ['Ask for approval of version 9', 'Version 9, a draft', 'Changed by Adam Admin: “Dates of birth” now hidden.', 'See the difference', 'Throw it away', 'Somebody else has to approve it. Going back to version 8 takes one press then.'], ['Nobody else here may approve it', 'There is no key yet'])
    has(view(page({ ...of, approvers: 0, key: null })), ['Nobody else here may approve it.', 'There is no key yet that signs a version. Make the signing key'])
    has(view(page({ ...of, draft: draft('draft', { refused: { by: OLIVIA, at, words: 'Dates of birth\nare needed.' }, backTo: 3 }) })), ['Olivia Owner said no', 'are needed.', 'It has the content of version 3.'])
  })
  test('a draft that says the same as the version before it cannot be sent', () => {
    has(view(page({ newest, draft: draft('draft', {}, EIGHT) })), ['Adam Admin changed it, and it says the same as version 8.'], ['Ask for approval', 'See the difference'])
  })
  test('a page of its own says that there is a draft and where to ask for it, and the page itself has the button', () => {
    const shown = view(page({ newest, draft: draft('draft') }), {}, { view: 'sets' })
    has(shown, ['Your changes stand in version 9, a draft. It works nowhere until somebody else approves it.', 'To the content rules, where you ask for approval'])
    expect(shown).toContain('href="/o/acme/studio/content-rules"')
    has(view(page({ newest }), {}, { view: 'sets' }), ['What you change here goes into version 9, a draft.'], ['Your changes stand'])
    has(view(page({ newest, draft: draft('draft'), mayWrite: false, mayNotReview: 'role' }), {}, { view: 'sets' }), [], ['Your changes stand'])
    has(view(page({ newest, draft: draft('draft') })), ['Ask for approval of version 9'], ['Your changes stand'])
  })
  test('while it waits nobody changes a rule, and whoever wrote it can take it back but not approve it', () => {
    const shown = view(page({ newest, draft: draft('asked'), mayNotReview: 'edited_by_you' }))
    has(shown, ['Version 9 waits, so nobody can change it.', 'Version 9 waits for approval', 'Adam Admin asked for the approval', 'You wrote something in it, so somebody else has to decide.', 'Take it back', 'Dates of birth, what comes in'], ['Approve version 9', 'Decide about version 9', 'Throw it away'])
    expect(controls(shown)).toBe(1)
  })
  test('the second person decides: the button at the head leads to the form', () => {
    const shown = view(page({ newest, draft: draft('asked') }))
    has(shown, ['Decide about version 9', 'What do you say to it?', 'Approve version 9', 'After your yes it goes to every connected Runtime'], [])
    expect(shown).toContain('data-rules-review')
  })
  test('approved, and the key is not in Studio: it waits for its signature', () => {
    has(view(page({ newest, draft: draft('approved'), key: { id: IDS.acme, name: 'Key of 2027', heldBy: 'customer' }, mayNotReview: 'not_open' })), ['Version 9 waits for its signature', 'Olivia Owner approved it'], ['Approve version 9', 'somebody else has to decide'])
  })
  test('in a personal space nobody can approve a version, so nothing can be changed', () => {
    const shown = view(page({ isPersonal: true, approvers: 0, mayNotReview: 'personal_space' }))
    has(shown, ['You are alone here, so nobody else could approve a version.'], ['What you change here'])
    expect(controls(shown)).toBe(0)
  })
})

describe('for somebody who only reads', () => {
  const sight = { newest: at_(version(8, 'signed'), EIGHT, {}, false), mayWrite: false, mayNotReview: 'role' }
  test('sees every rule and no control, and of a secret list only how long it is', () => {
    const shown = view(page(sight))
    has(shown, ['Projects', 'Secret', '2 secret words.', 'Pattern: K-[0-9]{6}', 'Azure AI Content Safety', 'What comes in. What it finds: Stop. Away: stop.', 'valid-sql', 'What goes out. Away: ask a person.', 'claude-*'], ['Bluebird', 'Kingfisher', 'Signed file', 'What you change here'])
    expect(controls(shown)).toBe(0)
  })
  test('nothing is there: who can begin', () => has(view(page({ ...sight, newest: null })), ['Nobody has written rules yet. An Owner or Admin can begin.']))
  test('a draft of others: who decides, and no button', () => {
    const shown = view(page({ ...sight, draft: draft('asked') }))
    has(shown, ['An Owner, Admin or Studio approver decides who wrote nothing in it.'], ['Take it back', 'Decide about'])
    expect(controls(shown)).toBe(0)
  })
})

describe('where it works', () => {
  test('what needs somebody stands first, with its reason', () => {
    const shown = view(page({ newest, runtimes: [
      runtime('Alicante'), runtime('Bilbao', { number: 7, reach: 'silent', lastSeenAt: '2026-12-01T02:10:00.000Z' }), runtime('Cadiz', { number: null, reach: 'undecided' }), runtime('Dover', { number: 7, reach: 'refused', problem: 'unknown_key' }),
      runtime('Essen', { notHeld: [{ what: 'checks.azure-content-safety', why: 'no_server', area: 'finance' }] }), runtime('Faro', { number: null, reach: 'too_old' }), runtime('Graz', { number: null, reach: 'not_wanted' }),
    ] }))
    has(shown, ['Version 8 works in 1 of 7 Runtimes', '7 · not reached since', 'None · nobody has decided there yet', '7 · refused: it does not know the key', 'Does not hold there: Azure AI Content Safety. It is not set up.', 'None · its program is too old for these rules', 'None · it does not take rules from Studio', 'Whoever administers every area of a Runtime decides there once'])
    expect(plain(shown).indexOf('Alicante, finance')).toBeGreaterThan(plain(shown).indexOf('Graz, finance'))
    expect(shown.match(/data-dot="good"/g)).toHaveLength(1)
  })
  test('a Runtime with 50 areas: six of them and a button, and never one behind it where something does not hold', () => {
    const areas = Array.from({ length: 50 }, (_, i) => `area-${i + 1}`)
    const shown = view(page({ newest, runtimes: [runtime('Kiel', { areas, notHeld: [{ what: 'content.topics', why: 'no_judge', area: 'area-48' }] })] }))
    has(shown, ['Kiel, area-48', 'Topics. The area has no model that looks for them.', '44 more areas of Kiel'], ['area-47'])
    expect(shown.match(/data-rules-area/g)).toHaveLength(6)
  })
})

describe('names that nobody expects', () => {
  const NAMES = ['x'.repeat(200), '<b>bold</b>', 'القاهرة', '🚢🚢', 'a\u202Eb', 'line\nbreak']
  test('stand as text, wherever somebody can write one', () => {
    const rules = { content: { own: NAMES.map((name) => ({ name, words: NAMES })), topics: NAMES.map((name) => ({ name, about: name })), readable: NAMES }, checks: {}, models: { names: NAMES, labels: ['eu'] } } as unknown as OrganizationRules
    const shown = view(page({ newest: at_(version(8, 'signed', { approved: { by: { id: IDS.user, name: '<b>bold</b>' }, at, words: '<b>bold</b>', examples: { of: 2, broken: 1, notRun: 0, words: '<b>bold</b>' } } }), rules, {}), runtimes: NAMES.map((name) => runtime(name, { areas: [name] })) }))
    has(shown, ['<b>bold</b>', 'القاهرة', '🚢🚢'])
    // a sign that turns the order of the letters around is written out
    expect(shown.replaceAll(/ data-[\w-]+="[^"]*"/g, '')).not.toContain('\u202E')
  })
  test('1,000 words: five of them, and all behind a button', () => {
    const words = Array.from({ length: 1_000 }, (_, i) => `word-${i + 1}`)
    const shown = view(page({ newest: at_(version(8, 'signed'), { content: { own: [{ name: 'Many', words }], readable: words } }, {}) }))
    has(shown, ['word-5', 'Show all 1,000'], ['word-999'])
  })
})

test('reading it, and not being able to', () => {
  has(view(null), ['Content rules', 'What no agent of the company may take in or give out.'])
  has(view(null, { error: new Error('away') }), ['Try again'])
  has(view(page({ newest }), { notSaved: new Error('away') }), ['Version 8'])
})
