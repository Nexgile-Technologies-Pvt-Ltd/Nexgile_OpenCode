/** The ready sets of rules for laws (SAF-8) as HTML: the card beside the rules, the page of one set, and what a change of a person writes. In the browser: apps/web/e2e/studio/rule-sets.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { findLawSet, LAW_SET_IDS, NOTHING_SEEN, seenOutside, switchedOn, withoutSecrets, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { StudioContentRulesPage, StudioRuleSetsSeen } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { type Rules, withAnswer, withLawyer, withSet } from '../rules'
import { today } from '../RuleParts'
import { SetPage } from '../SetPage'
import { setIn, Sets, SetsAdd } from '../Sets'
import { openQuestions, type SetsSeen } from '../use-sets'

setupI18n()
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').replaceAll(' .', '.').trim()
const whole = (node: ReactNode) => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.|undefined|\[object|NaN|Invalid/)
  expect(shown).not.toMatch(/<script|<b>/)
  return shown
}
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch: fakeFetch(() => errorAnswer(500, 'internal')).fetch })
const at = '2026-12-28T10:00:00.000Z'
const OLIVIA = { id: IDS.acme, name: 'Olivia Owner' }
const on = (rules: WrittenRules, ...ids: Array<(typeof LAW_SET_IDS)[number]>) => ids.reduce((all, id) => switchedOn(all, findLawSet(id)), rules) as Rules
const area = (name: string, more: object = {}) => ({ runtime: { id: IDS.user, name: 'Kiel', console: null }, area: name, number: 8, why: null, proofs: { at, keepsDays: 365, deletedRuns: 0, list: { number: 12, digest: 'a'.repeat(64), at }, events: [{ type: 'content.checked', count: 1_204, first: '2026-11-03T08:00:00.000Z', last: at }] }, facts: null, takesRules: null, silentSince: null, ...more })
const seenAs = (of: object): SetsSeen => {
  const seen = StudioRuleSetsSeen.parse({ people: [OLIVIA], areas: [], projects: [], ...of })
  return { seen, outside: seenOutside({ ...seen, now: at }), error: null, again: () => {} }
}
const NOBODY: SetsSeen = { seen: null, outside: NOTHING_SEEN, error: null, again: () => {} }
const page = (rules: Rules, more: object = {}) => StudioContentRulesPage.parse({
  newest: null, runtimes: [], key: null, approvers: 1, mayNotReview: null, isPersonal: false, mayWrite: true,
  draft: { version: { id: IDS.acme, number: 9, state: 'draft', revision: 1, backTo: null, writers: [], changed: { by: OLIVIA, at }, asked: null, refused: null, approved: null, signed: null }, rules, hasHidden: false, since: null, changes: [], moreChanges: 0 }, ...more,
})
const EDIT = { save: async () => {}, choose: () => {}, orgId: IDS.acme }
const row = (shown: string, id: string) => shown.split('<li').find((part) => part.includes(`data-rules-set="${id}"`))!
const rule = (shown: string, id: string) => shown.split('data-set-rule="').find((part) => part.startsWith(`${id}"`))!
const setPage = (id: ComponentProps<typeof SetPage>['id'], rules: Rules, sets = NOBODY, edit: ComponentProps<typeof SetPage>['edit'] = EDIT, more: object = {}) =>
  whole(<SetPage id={id} rules={rules} edit={edit} client={client} orgId={IDS.acme} slug="acme" page={page(rules, more)} sets={sets} />)

describe('the card with the sets', () => {
  const card = (rules: Rules, edit: ComponentProps<typeof Sets>['edit'] = EDIT, sets = NOBODY) => whole(<Sets rules={rules} edit={edit} page={page(rules)} slug="acme" sets={sets} />)
  test('each set has its switch, how many rules it has and how many wait for an answer', () => {
    const shown = card(on({}, 'gdpr'))
    expect(plain(row(shown, 'gdpr'))).toEndWith('GDPR 9 rules, 3 need your answer')
    expect(plain(row(shown, 'eu-ai-act'))).toMatch(/EU AI Act 12 rules, \d need your answer$/)
    expect(plain(row(shown, 'hipaa'))).toEndWith('HIPAA 11 rules, 3 need your answer')
    expect(plain(row(shown, 'fair'))).toContain('Fair treatment Compares groups of people in tests')
    expect(shown.match(/role="switch"/g)).toHaveLength(LAW_SET_IDS.length)
    expect(shown.match(/aria-checked="true"/g)).toHaveLength(1)
    expect(plain(shown)).toEndWith('A set helps you to keep a law or a standard. It is no legal advice and no approval.')
  })
  test('with every question answered it is in use, as in the picture of the task', () => {
    const answered = ['special', 'automated', 'processors'].reduce<Rules>((all, id) => withAnswer('gdpr', id, { says: 'yes' })(all), on({}, 'gdpr'))
    expect(plain(row(card(answered), 'gdpr'))).toEndWith('GDPR 9 rules, in use')
  })
  test('whoever only reads turns nothing, and opens each set', () => {
    const shown = card(on({}, 'gdpr'), null)
    expect(shown.match(/role="switch"[^>]*(?:aria-disabled="true"|disabled="")/g)).toHaveLength(LAW_SET_IDS.length)
    for (const id of LAW_SET_IDS) expect(row(shown, id)).toContain(`?set=${id}`)
  })
  test('the address names a set that there is', () => {
    expect(setIn(new URLSearchParams('set=gdpr'))).toBe('gdpr')
    for (const wrong of ['', 'set=', 'set=constructor', 'set=GDPR', 'set=%00']) expect(setIn(new URLSearchParams(wrong)), wrong).toBeNull()
  })
})

describe('above the own rules', () => {
  const above = (rules: Rules) => plain(whole(<SetsAdd rules={rules} />))
  test('it is said that a set adds to them, and only when one does', () => {
    expect(above({})).toBe('')
    expect(above(on({}, 'gdpr'))).toStartWith('“GDPR” adds to these rules.')
    expect(above(on({}, 'gdpr', 'hipaa'))).toStartWith('GDPR and HIPAA add to these rules.')
  })
})

describe('the page of a set', () => {
  const areas = [area('finance'), area('claims', { proofs: { at, keepsDays: null, deletedRuns: 3, list: null, events: [] } }), area('people', { proofs: null, why: 'kept_back' })]
  test('each rule has its place in the law, what is there for it, its state and its test', () => {
    for (const id of LAW_SET_IDS) {
      const shown = setPage(id, {})
      const { rules } = findLawSet(id)
      for (const { id: one, place, url, test: { file } } of rules) {
        const text = rule(shown, one)
        expect(text, `${id}/${one}`).toContain(`href="${url.replaceAll('&', '&amp;')}" target="_blank" rel="noreferrer noopener"`)
        for (const part of [place, file]) expect(plain(text), `${id}/${one}`).toContain(part)
        expect(text, `${id}/${one}`).toMatch(/data-set-state="(?:kept|not_kept|needs_answer|not_ours|not_known)"/)
      }
      expect(plain(shown)).toMatch(/Read on \w+ \d+, 2026 by the team of Nexgile OpenCode\. No lawyer and no auditor has checked it\./)
      expect(plain(shown)).toContain('It is no legal advice and no approval.')
      expect(shown.match(/data-set-rule=/g)).toHaveLength(rules.length)
    }
  })
  test('off: nothing can be answered, and what holds already is seen', () => {
    const shown = setPage('gdpr', {})
    expect(shown).not.toContain('data-rule-step="answer"')
    expect(shown).not.toContain('data-set-lawyer-open')
    expect(plain(shown)).toContain('This set is off.')
    expect(rule(shown, 'minimise')).toContain('data-set-state="not_kept"')
    expect(rule(setPage('gdpr', on({}, 'gdpr')), 'minimise')).toContain('data-set-state="kept"')
  })
  test('an answer shows with its words, who wrote it and when, and can be changed', () => {
    const rules = on({}, 'gdpr')
    rules.sets!.gdpr!.answers = { special: { says: 'no', words: 'Not yet:\nwe ask in <b>May</b>.', by: OLIVIA.id, at }, automated: { says: 'yes', by: IDS.user, at }, processors: { says: 'not_ours' } }
    const shown = setPage('gdpr', rules, seenAs({ areas }))
    expect(plain(rule(shown, 'special'))).toContain('Not yet: we ask in <b>May</b>. Written by Olivia Owner on Dec 28, 2026')
    expect(rule(shown, 'special')).toContain('data-set-state="not_kept"')
    expect(plain(rule(shown, 'automated'))).toContain('Written by Somebody who is not here any more on')
    expect(rule(shown, 'processors')).toContain('data-set-state="not_ours"')
    expect(shown.match(/data-rule-step="answer"/g)).toHaveLength(3)
    expect(setPage('gdpr', rules, seenAs({ areas }), null)).not.toContain('data-rule-step="answer"')
  })
  test('whoever has just written an answer has a name, although the names were read before', () => {
    const rules = on({}, 'gdpr')
    rules.sets!.gdpr!.answers = { special: { says: 'yes', by: IDS.user, at } }
    const now = page(rules)
    const writers = [{ id: IDS.user, name: 'Adam Admin' }]
    const shown = whole(<SetPage id="gdpr" rules={rules} edit={EDIT} client={client} orgId={IDS.acme} slug="acme" sets={NOBODY} page={{ ...now, draft: { ...now.draft!, version: { ...now.draft!.version, writers } } }} />)
    expect(plain(rule(shown, 'special'))).toContain('Written by Adam Admin on')
  })
  test('the record: what is there, what was deleted after its time, what is kept back, and an area that never deletes', () => {
    const shown = setPage('gdpr', on({}, 'gdpr'), seenAs({ areas }))
    const cells = (one: string) => rule(shown, one).split('data-set-proof-of=').slice(1).map((cell) => plain(`<${cell.split('</td>')[0]!}`))
    expect(cells('minimise')).toEqual(['1,204, from Nov 3, 2026 to Dec 28, 2026', 'Deleted after its time', 'The Runtime keeps it back'])
    expect(rule(shown, 'ends')).toContain('data-set-why="for_ever"')
    expect(plain(rule(shown, 'ends'))).toContain('Kiel, claims')
  })
  test('from a proof to its cases: in the Console of the Runtime, when Studio may know where it is', () => {
    const console = { id: IDS.user, name: 'Kiel', console: 'https://agents.kiel.example.com/console/' }
    const told = (events: string[]) => ({ runtime: console, proofs: { ...area('x').proofs, events: events.map((type) => ({ type, count: 3, first: at, last: at })) } })
    const links = (rules: string, areas: object[]) => [...rule(setPage(rules === 'record' ? 'hipaa' : 'gdpr', on({}, 'gdpr', 'hipaa'), seenAs({ areas })), rules).matchAll(/href="([^"]*)" target="_blank" rel="noopener noreferrer"[^>]*data-set-cases="([a-z]+)"/g)].map(([, to, kind]) => [kind, to])
    const at_ = 'https://agents.kiel.example.com/console/areas'
    expect(links('minimise', [area('finance', told(['content.checked'])), area('old claims', told(['content.checked'])), area('sales', told([])), area('hidden')])).toEqual([['texts', `${at_}/finance/runs?proof=texts`], ['texts', `${at_}/old%20claims/runs?proof=texts`]])
    expect(links('automated', [area('finance', told(['approval.said', 'rule.decided']))])).toEqual([['approvals', `${at_}/finance/runs?proof=approvals`], ['decisions', `${at_}/finance/runs?proof=decisions`]])
    // a list over the whole record and what belongs to no run lead nowhere
    expect([links('ends', [area('finance', told([]))]), links('erase', [area('finance', told(['case.forgotten']))])]).toEqual([[], []])
    expect(plain(rule(setPage('gdpr', on({}, 'gdpr'), seenAs({ areas: [area('finance', told(['content.checked']))] })), 'minimise'))).toContain('You need a role there to see it.')
    expect(plain(rule(setPage('gdpr', on({}, 'gdpr'), seenAs({ areas: [area('finance')] })), 'minimise'))).not.toContain('You need a role there to see it.')
  })
  test('many areas: the first ten, and a button for the others', () => {
    const shown = setPage('gdpr', on({}, 'gdpr'), seenAs({ areas: Array.from({ length: 40 }, (_, i) => area(`area-${i}`)) }))
    expect(rule(shown, 'minimise').match(/data-set-area=/g)).toHaveLength(10)
    expect(plain(rule(shown, 'minimise'))).toContain('Show all 40 areas')
  })
  test('a project whose tests treat a group differently is named, and no answer of a person changes that', () => {
    const projects = [{ id: IDS.user, title: 'Claims', version: '1.4.0', alike: 1, different: 1, notKnown: 0 }]
    const rules = withAnswer('fair', 'groups', { says: 'yes' })(on({}, 'fair'))
    const shown = rule(setPage('fair', rules, seenAs({ projects })), 'groups')
    expect(shown).toContain('data-set-state="not_kept"')
    expect(plain(shown)).toContain('Claims')
  })
  test('where another set asks for more, that holds and the page names it', () => {
    const own: WrittenRules = { content: { places: { to_model: { name: 'refuse' } } } }
    const shown = rule(setPage('gdpr', on(own, 'gdpr')), 'minimise')
    expect(plain(shown)).toMatch(/Something stricter holds here: Names of people, what models read: \S.* in place of \S.*, because of your own rules/)
    expect(rule(setPage('gdpr', on({}, 'gdpr')), 'minimise')).not.toContain('data-set-stricter')
  })
  test('the report is of a version that somebody approved, never of a draft', () => {
    const rules = on({}, 'gdpr')
    expect(plain(setPage('gdpr', rules))).toContain('A report is there as soon as a version with this set is approved.')
    const signed = { version: { id: IDS.acme, number: 8, state: 'signed', revision: 1, backTo: null, writers: [], changed: { by: OLIVIA, at }, asked: { by: OLIVIA, at, words: 'Because.' }, refused: null, approved: { by: OLIVIA, at, words: 'Because.', examples: null }, signed: { by: OLIVIA, at, key: 'Key', digest: 'a'.repeat(64), bytes: 9 } }, hasHidden: false, since: null, changes: [], moreChanges: 0 }
    const shown = setPage('gdpr', rules, NOBODY, null, { newest: { ...signed, rules } })
    expect(plain(shown)).toContain('Of version 8, signed on')
    expect(shown.match(/data-set-report="(?:pdf|json)"/g)).toHaveLength(2)
    expect(setPage('hipaa', rules, NOBODY, EDIT, { newest: { ...signed, rules } })).not.toMatch(/data-set-report="/)
  })
  test('somebody who may not see the words of a secret list opens it too', () => {
    const own: WrittenRules = { content: { own: [{ name: 'Projects', words: ['Bluebird'], secret: true }] } }
    const shown = setPage('gdpr', { ...(withoutSecrets(own) as Rules), sets: on({}, 'gdpr').sets }, seenAs({ areas }), null)
    expect(shown).not.toContain('Bluebird')
    expect(rule(shown, 'minimise')).toContain('data-set-state="kept"')
  })
  test('a set of an older program shows with what it added then, and offers the newer one', () => {
    const rules = on({}, 'gdpr')
    rules.sets!.gdpr = { edition: 0 as 1, adds: { content: { places: { to_model: { iban: 'hide' } } } } }
    expect(setPage('gdpr', rules)).toContain('data-set-newer')
    expect(setPage('gdpr', on({}, 'gdpr'))).not.toContain('data-set-newer')
    expect(setPage('gdpr', rules, NOBODY, null)).not.toContain('data-set-newer')
  })
})

describe('a change of a person', () => {
  const own: Rules = { content: { readable: ['Example Corp'] } }
  test('switching on and off leaves the own rules and the other sets as they are', () => {
    const both = withSet('hipaa', true)(withSet('gdpr', true)(own))
    expect(both.content).toEqual(own.content!)
    expect(Object.keys(both.sets!).sort()).toEqual(['gdpr', 'hipaa'])
    expect(withSet('hipaa', false)(withSet('gdpr', false)(both))).toEqual(own)
  })
  test('an answer, another one, and none any more', () => {
    const is = withSet('gdpr', true)(own)
    const answered = withAnswer('gdpr', 'special', { says: 'yes', words: 'The consent form.' })(is)
    expect(openQuestions('gdpr', answered, NOTHING_SEEN)).toBe(openQuestions('gdpr', is, NOTHING_SEEN) - 1)
    expect(withAnswer('gdpr', 'special', null)(answered)).toEqual(is)
    // somebody else has switched it off meanwhile: the answer has no place any more
    expect(withAnswer('gdpr', 'special', { says: 'yes' })(own)).toEqual(own)
    expect(withLawyer('gdpr', { name: 'Nora Notary', on: '2026-12-01' })(own)).toEqual(own)
  })
  test('a lawyer, and none any more', () => {
    const is = withSet('gdpr', true)(own)
    const looked = withLawyer('gdpr', { name: 'Nora Notary', on: '2026-12-01' })(is)
    expect(looked.sets!.gdpr!.lawyer).toMatchObject({ name: 'Nora Notary', on: '2026-12-01' })
    expect(withLawyer('gdpr', null)(looked)).toEqual(is)
  })
})

test('the last day on which something can have been done is today where the person is, not in Greenwich', () => {
  const was = process.env.TZ
  try {
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
      process.env.TZ = zone
      const here = () => new Date().toLocaleDateString('en-CA', { timeZone: zone })
      const before = here()
      const said = today()
      expect([before, here()], zone).toContain(said)
    }
  } finally {
    if (was === undefined) delete process.env.TZ
    else process.env.TZ = was
  }
})
