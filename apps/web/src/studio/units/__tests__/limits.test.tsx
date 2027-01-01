/** Limits over several Runtimes on the page of a unit (BLD-10): the words, what somebody types, and the card. In the browser: apps/web/e2e/studio/unit-limits.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { PlatformApiError, STUDIO_UNIT_LIMIT_END, STUDIO_UNIT_LIMIT_PER, STUDIO_UNIT_LIMIT_STATES, STUDIO_UNIT_LIMIT_WHAT, StudioUnitLimit, type StudioUnitLimitNow } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { LimitsCard } from '../LimitsCard'
import { closes, draftOf, endFault, endFor, inOrder, levelOf, limitOf, limitsOf, momentIn, percentOf, runtimesOf, typedAmount, usedSaid, wallOf, wholeName, withoutIt, type Draft, type OneLimit } from '../limits-words'
import { ruleProblem } from '../rules-words'
import { ASIA, EUROPE, FINANCE, NOTHING_HOLDS, rulesOf } from './made-up'

setupI18n()
const t = i18n.t.bind(i18n)
const words = en as Record<string, string>
const NOON = Date.parse('2026-12-30T12:00:00.000Z')
const europe = { id: EUROPE, name: 'Europe' }

const limit = (more: Partial<StudioUnitLimit> = {}): StudioUnitLimit => StudioUnitLimit.parse({ per: 'any_24_hours', what: 'tokens', amount: '500000', atEnd: 'slow', timeZone: null, ...more })
const DAY = limit({ per: 'day', what: 'money', amount: '200', atEnd: 'warn', timeZone: 'Europe/Berlin' })
const nowOf = (of: OneLimit['of'], one: StudioUnitLimit, more: Partial<StudioUnitLimitNow> = {}): StudioUnitLimitNow => ({ of, layer: 'given', per: one.per, what: one.what, amount: one.amount, used: '0', until: null, runtimes: [], others: { count: 0, share: '0', used: '0', unheard: 0 }, ...more })
const runtime = (last: number, name: string, more: Partial<StudioUnitLimitNow['runtimes'][number]> = {}): StudioUnitLimitNow['runtimes'][number] => ({ id: `0198a000-0000-7000-8002-${String(last).padStart(12, '0')}`, name, share: '100000', used: '40000', state: 'goes', toldAt: new Date(NOON).toISOString(), ...more })

describe('words', () => {
  test('every length, kind, end and state has its texts', () => {
    for (const per of STUDIO_UNIT_LIMIT_PER) for (const key of ['in', 'per', 'form.per']) expect(words[`studio.unit.limits.${key}.${per}`], `${key} ${per}`).toBeTruthy()
    for (const what of STUDIO_UNIT_LIMIT_WHAT) for (const key of ['what', 'more.amount']) expect(words[`studio.unit.limits.${key}.${what}`], `${key} ${what}`).toBeTruthy()
    for (const end of STUDIO_UNIT_LIMIT_END) for (const key of ['at', 'end', 'endMeans']) expect(words[`studio.unit.limits.${key}.${end}`], `${key} ${end}`).toBeTruthy()
    for (const state of STUDIO_UNIT_LIMIT_STATES) expect(words[`studio.unit.limits.state.${state}`], state).toBeTruthy()
    for (const deed of ['change', 'more', 'away']) for (const key of ['deed', 'deedOf', 'said']) expect(words[`studio.unit.limits.${key}.${deed}`], `${key} ${deed}`).toBeTruthy()
  })
  test('the name of a limit', () => {
    expect(wholeName(t, { of: europe, limit: limit() })).toBe('Unit Europe, 500,000 tokens in any 24 hours')
    expect(wholeName(t, { of: null, limit: { ...DAY, amount: '20.5' } })).toBe('The whole organisation, 20.50 USD a day')
    expect(wholeName(t, { of: europe, limit: limit({ what: 'runs', amount: '1', per: 'any_60_minutes' }) })).toBe('Unit Europe, 1 run in any 60 minutes')
  })
  test('how full: a part of nothing is nothing, and more than there is is full', () => {
    expect([percentOf('0', '0'), percentOf('5', '0'), percentOf('300', '200'), percentOf(null, '200'), percentOf('50', '200')]).toEqual([0, 100, 100, 0, 25])
    expect([levelOf('159', '200'), levelOf('160', '200'), levelOf('200', '200')]).toEqual(['free', 'near', 'full'])
  })
  test('what is used, and when there is room again', () => {
    const said = (one: StudioUnitLimit, more: Partial<StudioUnitLimitNow>) => usedSaid(t, { id: 'x', of: europe, layer: 'given', limit: one, now: nowOf(europe, one, more) }, NOON).text
    expect(said(limit(), { used: '410000' })).toBe('410,000')
    expect(said(limit(), { used: '410000', isUsedPartly: true })).toBe('410,000 or more: some Runtimes keep theirs back')
    expect(said(limit(), { used: '500001' })).toBe('500,001, room again bit by bit')
    expect(said({ ...DAY, atEnd: 'wait' }, { used: '200', until: new Date(NOON + 3_600_000).toISOString() })).toMatch(/^200, room again at \d+:\d0/)
    // nothing is held back, so there is no room to wait for
    expect(said(DAY, { used: '230.75', until: new Date(NOON + 3_600_000).toISOString() })).toBe('230.75, over the limit')
    expect(usedSaid(t, { id: 'x', of: europe, layer: 'given', limit: limit(), now: null }, NOON)).toEqual({ text: 'nothing used yet', level: 'free' })
  })
  test('a moment of today is a time, any other one has its day', () => {
    expect(momentIn(new Date(NOON + 60_000).toISOString(), NOON)).toMatch(/^\d+:\d1/)
    expect(momentIn(new Date(NOON + 48 * 3_600_000).toISOString(), NOON)).toContain('2027')
  })
  test('what the service refuses', () => {
    const said = (reason: string, names: readonly string[] = []) => {
      const problem = ruleProblem(t, new PlatformApiError({ status: 400, code: 'validation_failed', message: 'x', details: { reason, field: 'rules.limits', names } }))
      return t(problem.key, problem.values)
    }
    expect(said('looser', ['day tokens 1000'])).toBe('The limit above is 1,000 tokens a day. A limit for the same thing in the same time can be smaller here, never larger.')
    expect(said('looser', ['any_7_days money 20.5'])).toStartWith('The limit above is 20.50 USD in any 7 days.')
    expect(said('over_already')).toStartWith('The time until which there is more is over already.')
    expect(said('too_long')).toStartWith('More for once ends after 31 days at the latest.')
    expect(said('reason_missing')).toBe('Write why there is more for once.')
  })
})

describe('the list', () => {
  test('from the top down, what comes from above before its own, the shortest time first, each with where it stands', () => {
    const [hour, month] = [limit({ per: 'hour', timeZone: 'UTC' }), limit({ per: 'month', timeZone: 'UTC' })]
    const finance = { id: FINANCE, name: 'Finance' }
    const list = limitsOf(rulesOf({
      here: { ...NOTHING_HOLDS, limits: [{ of: null, layer: 'given', limit: month }, { of: null, layer: 'given', limit: hour }, { of: finance, layer: 'own', limit: hour }, { of: finance, layer: 'given', limit: month }] },
      limitsNow: [nowOf(finance, hour, { layer: 'own', used: '7' }), nowOf(null, hour, { used: '9' })],
    }))
    expect(list.map(({ of, layer, limit: { per }, now }) => [of?.name ?? null, layer, per, now?.used ?? null])).toEqual([[null, 'given', 'hour', '9'], [null, 'given', 'month', null], ['Finance', 'given', 'month', null], ['Finance', 'own', 'hour', '7']])
    expect(new Set(list.map(({ id }) => id)).size).toBe(4)
  })
  test('Runtimes: whoever works without the limit first, and those that the person does not see are counted', () => {
    const now = nowOf(europe, limit(), { runtimes: [runtime(1, 'Kiel', { used: '10' }), runtime(2, 'Lyon', { used: '20' }), runtime(3, 'Oslo', { state: 'away' }), runtime(4, 'Turin', { state: 'unheard', share: '0', used: null, toldAt: null })], others: { count: 3, share: '5', used: '1', unheard: 2 } })
    expect(inOrder(now.runtimes).map(({ name }) => name)).toEqual(['Turin', 'Oslo', 'Lyon', 'Kiel'])
    expect([withoutIt({ now }), runtimesOf({ now }), withoutIt({ now: null }), runtimesOf({ now: null })]).toEqual([3, 7, 0, 0])
  })
})

describe('what somebody types', () => {
  test('amounts', () => {
    const read = (what: StudioUnitLimit['what'], typed: readonly string[]) => typed.map((one) => typedAmount(what, one))
    expect(read('tokens', ['500,000', '500000', ' 1 000 000 ', '５00', '007', '0', '', '1.5', '-3', '5,00', '1e6', 'many', '1000000000000'])).toEqual(['500000', '500000', '1000000', '500', '7', '0', null, null, null, null, null, null, null])
    expect(read('money', ['200', '1,200.50', '0', '0.001', '$5'])).toEqual(['200', '1200.50', '0', null, null])
    expect(read('runs', ['1,000,000,000', '1,000,000,001'])).toEqual(['1000000000', null])
    expect([closes({ what: 'runs', amount: '0' }), closes({ what: 'money', amount: '0.00' }), closes({ what: 'money', amount: '' }), closes({ what: 'money', amount: '1' })]).toEqual([true, true, false, false])
  })
  const draft = (more: Partial<Draft> = {}): Draft => ({ what: 'tokens', per: 'day', amount: '5,000', atEnd: 'wait', says: '', timeZone: 'Europe/Berlin', ...more })
  const kept = (more: Partial<Draft>, others: readonly StudioUnitLimit[] = [], before: StudioUnitLimit | null = null) => limitOf(draft(more), others, before)
  test('becomes a limit that the service takes', () => {
    expect(kept({})).toEqual({ limit: { per: 'day', what: 'tokens', amount: '5000', atEnd: 'wait', timeZone: 'Europe/Berlin' } })
    expect(kept({ per: 'any_7_days', says: ' Ask your lead. ' })).toEqual({ limit: { per: 'any_7_days', what: 'tokens', amount: '5000', atEnd: 'wait', timeZone: null, says: 'Ask your lead.' } })
    // whoever only warns holds nobody back, so nobody reads it
    expect(kept({ atEnd: 'warn', says: 'Ask your lead.' })).toEqual({ limit: { per: 'day', what: 'tokens', amount: '5000', atEnd: 'warn', timeZone: 'Europe/Berlin' } })
    expect(kept({ amount: '0', says: 'Ask your lead for a room of your own.' })).toEqual({ limit: { per: 'day', what: 'tokens', amount: '0', atEnd: 'refuse', timeZone: 'Europe/Berlin', says: 'Ask your lead for a room of your own.' } })
    for (const per of STUDIO_UNIT_LIMIT_PER) for (const what of STUDIO_UNIT_LIMIT_WHAT) for (const atEnd of STUDIO_UNIT_LIMIT_END) for (const amount of ['0', '12']) {
      const read = kept({ per, what, atEnd, amount, says: 'Ask.' })
      expect('limit' in read && StudioUnitLimit.safeParse(read.limit).success, `${per} ${what} ${atEnd} ${amount}`).toBe(true)
    }
  })
  test('or says what is missing', () => {
    expect(kept({ amount: '' })).toEqual({ wrong: { amount: 'studio.unit.limits.wrong.missing' } })
    expect(kept({ amount: '1.5' })).toEqual({ wrong: { amount: 'studio.unit.limits.wrong.whole' } })
    expect(kept({ amount: 'a lot', what: 'money' })).toEqual({ wrong: { amount: 'studio.unit.rule.budget.wrong' } })
    expect(kept({ amount: '0' })).toEqual({ wrong: { says: 'studio.unit.limits.wrong.closed' } })
    expect(kept({}, [limit({ per: 'day', timeZone: 'UTC' })])).toEqual({ wrong: { per: 'studio.unit.limits.wrong.taken' } })
    expect(kept({}, [limit({ per: 'hour', timeZone: 'UTC' }), DAY])).toHaveProperty('limit')
  })
  test('what was given for once stays with another amount, and not with another kind', () => {
    const before = limit({ per: 'day', timeZone: 'UTC', more: { amount: '100', until: new Date(NOON).toISOString() } })
    expect(kept({}, [], before)).toMatchObject({ limit: { more: before.more } })
    expect(kept({ what: 'runs' }, [], before)).not.toMatchObject({ limit: { more: before.more } })
    expect(kept({ amount: '0', says: 'Closed.' }, [], before)).not.toMatchObject({ limit: { more: before.more } })
  })
  test('a draft begins as the limit is', () => {
    expect(draftOf(null, 'Europe/Berlin')).toEqual({ what: 'money', per: 'day', amount: '', atEnd: 'wait', says: '', timeZone: 'Europe/Berlin' })
    for (const one of [limit(), DAY, limit({ amount: '0', atEnd: 'refuse', says: 'Closed.' }), { ...DAY, amount: '1200.5' }]) {
      const read = limitOf(draftOf(one, 'UTC'), [], one)
      expect('limit' in read && Number(read.limit.amount)).toBe(Number(one.amount))
      expect(read).toMatchObject({ limit: { per: one.per, what: one.what, atEnd: one.atEnd, timeZone: one.timeZone } })
    }
  })
  test('until when more is there', () => {
    const at = Date.parse(new Date(NOON).toISOString())
    expect(new Date(wallOf(at)).getTime()).toBe(at)
    expect(new Date(endFor({ limit: limit(), now: null }, at)).getTime()).toBe(at + 86_400_000)
    expect(new Date(endFor({ limit: DAY, now: nowOf(null, DAY, { until: new Date(at + 3_600_000).toISOString() }) }, at)).getTime()).toBe(at + 3_600_000)
    expect([endFault('', at), endFault(wallOf(at - 60_000), at), endFault(wallOf(at + 60_000), at), endFault(wallOf(at + 32 * 86_400_000), at), endFault(wallOf(at + 31 * 86_400_000), at)]).toEqual(['past', 'past', null, 'far', null])
    for (const per of STUDIO_UNIT_LIMIT_PER) expect(endFault(endFor({ limit: limit({ per, timeZone: per.startsWith('any') ? null : 'UTC' }), now: null }, at), at), per).toBeNull()
  })
})

describe('the card', () => {
  const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()
  const card = (of: object = {}) => {
    const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}><LimitsCard client={client} orgId={IDS.acme} orgName="Acme <b>Group</b>" rules={rulesOf(of)} onChanged={() => {}} onRefused={() => {}} /></I18nextProvider>)
    expect(plain(shown)).not.toMatch(/\{\{|studio\.unit|undefined|\[object|NaN/)
    expect(shown).not.toMatch(/<script|<b>/)
    return shown
  }
  const rowsOf = (shown: string) => [...shown.matchAll(/<tr[^>]*data-limit="([^"]+)"(.*?)<\/tr>/g)].map(([, , row]) => plain(row!.slice(row!.indexOf('>') + 1)))
  test('none yet: whoever may make one reads why, and has the button', () => {
    expect(plain(card())).toContain('There is no limit here yet. A budget stops a loop at the end of the month, a limit for an hour stops it within the hour.')
    expect(card()).toContain('data-limit-new')
    const other = card({ writes: null })
    expect(plain(other)).toContain('Whoever manages this can make one.')
    expect(other).not.toContain('<button')
    // who looks after the people and the budget writes limits too
    expect(card({ writes: { layer: 'own', budgetOnly: true } })).toContain('data-limit-new')
  })
  test('the four of the drawing', () => {
    const shut = limit({ per: 'month', what: 'runs', amount: '0', atEnd: 'refuse', says: 'Ask your lead for a room of your own.', timeZone: 'UTC' })
    const [tokens, runs] = [limit(), limit({ per: 'any_60_minutes', what: 'runs', amount: '600', atEnd: 'refuse' })]
    const shown = card({
      here: { ...NOTHING_HOLDS, limits: [{ of: null, layer: 'given', limit: DAY }, ...[tokens, runs, shut].map((one) => ({ of: europe, layer: 'given' as const, limit: one }))] },
      limitsNow: [nowOf(null, DAY, { used: '68.1' }), nowOf(europe, tokens, { used: '410000', runtimes: [1, 2, 3].map((at) => runtime(at, `Runtime ${at}`)) }), nowOf(europe, runs, { used: '600' }), nowOf(europe, shut)],
      runtimes: { all: 3, take: 3, divides: 3 },
    })
    expect(rowsOf(shown)).toEqual([
      'The whole organisation 200 USD each day 68.10 At the limit: only warn',
      'Unit Europe 600 runs any 60 minutes 600, room again bit by bit At the limit: refuse',
      'Unit Europe 3 Runtimes share it 500,000 tokens any 24 hours 410,000 At the limit: one at a time',
      'Unit Europe 0 runs each month closed At the limit: “Ask your lead for a room of your own.”',
    ])
    expect(shown).not.toContain('data-limits-runtimes')
  })
  test('who works without it stands in the row, and old Runtimes below the list', () => {
    const shown = card({ here: { ...NOTHING_HOLDS, limits: [{ of: europe, layer: 'given', limit: limit() }] }, limitsNow: [nowOf(europe, limit(), { runtimes: [runtime(1, 'Kiel', { state: 'unheard', share: '0', used: null, toldAt: null }), runtime(2, 'Lyon')] })], runtimes: { all: 2, take: 1, divides: 1 } })
    expect(rowsOf(shown)[0]).toContain('1 Runtime works without it')
    expect(plain(shown)).toContain('1 of 2 Runtimes keep to limits.')
  })
  test('what is given from above and what is its own: only where both are there', () => {
    const one = (layer: 'given' | 'own', of = europe) => ({ of, layer, limit: limit({ per: layer === 'own' ? 'any_7_days' : 'any_24_hours' }) })
    const both = card({ writes: { layer: 'own', budgetOnly: false }, here: { ...NOTHING_HOLDS, limits: [one('given'), one('own')] } })
    expect(rowsOf(both).map((row) => /given from above|its own/.exec(row)?.[0])).toEqual(['given from above', 'its own'])
    expect(rowsOf(card({ here: { ...NOTHING_HOLDS, limits: [one('given')] } }))[0]).not.toContain('given from above')
    // of another unit above nobody asks here which of its sets it is
    expect(rowsOf(card({ writes: { layer: 'own', budgetOnly: false }, here: { ...NOTHING_HOLDS, limits: [one('given', { id: ASIA, name: 'Asia' }), one('own')] } }))[0]).not.toContain('given from above')
  })
  test('many: the first twelve, and a button for all', () => {
    const limits = STUDIO_UNIT_LIMIT_PER.flatMap((per) => STUDIO_UNIT_LIMIT_WHAT.map((what) => ({ of: null, layer: 'given' as const, limit: limit({ per, what, timeZone: per.startsWith('any') ? null : 'UTC' }) })))
    const shown = card({ unit: null, here: { ...NOTHING_HOLDS, limits } })
    expect(rowsOf(shown)).toHaveLength(12)
    expect(plain(shown)).toContain('Show all 21')
  })
})
