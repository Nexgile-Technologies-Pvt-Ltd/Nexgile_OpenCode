/**
 * WEB-18 step 2: the usage page's units per meter (`runner.seconds` as hours and minutes, `ai.cost_estimate_microusd`
 * as US dollars, `storage.bytes` in MB or GB), plan limits by key, the 80% and 100% levels, prices in the currency's
 * own minor digits (USD 2, JPY 0, KWD 3), and the daily view's range and rows.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { USAGE_METERS } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { barWidth, currencyDigits, formatBytes, formatDay, formatDuration, formatLimitValue, formatMeterValue, formatMicroUsd, formatPrice, meterLevel } from '../usage-format'
import { chartValue, DAILY_GROUPS, dailyGroupsOf, dailyRangeProblem, dailyRows, dailyTotals, daysOf, defaultDailyRange, groupKeyWords, LIMIT_KEYS, METER_KEYS, meterNoteKey, REST_KEY, restKeyOf, shownInSpace, SWITCH_OF_LIMIT, usageExportFileName, withRest } from '../pages/usage-model'

const words = en as Record<string, string>
const { METERS } = (await import(join(import.meta.dir, '../../../../platform-api/src/modules/usage/meters.ts'))) as { METERS: Record<string, { rollups: readonly string[] }> }

test("the AI cost says what counts towards its limit, and only when it has one: use of the organisation's own keys does not", () => {
  expect(words[meterNoteKey({ meter: 'ai.cost_estimate_microusd', limit: 1_000_000 })!]).toContain('Use of your own keys is never limited')
  expect(meterNoteKey({ meter: 'ai.cost_estimate_microusd', limit: null })).toBeNull()
  expect(meterNoteKey({ meter: 'runner.seconds', limit: 360_000 })).toBeNull()
  // The jobs' limit is a day's, beside what the whole period used
  expect(words[meterNoteKey({ meter: 'specs.agent_jobs', limit: 60 })!]).toContain('for one day')
  expect(meterNoteKey({ meter: 'specs.agent_jobs', limit: null })).toBeNull()
})

describe('formatMeterValue', () => {
  test('runner.seconds: hours and minutes, seconds under a minute', () => {
    expect(formatMeterValue('runner.seconds', 0, 'en')).toBe('0 min')
    expect(formatMeterValue('runner.seconds', 45, 'en')).toBe('45 sec')
    expect(formatMeterValue('runner.seconds', 60, 'en')).toBe('1 min')
    expect(formatMeterValue('runner.seconds', 3600, 'en')).toBe('1 hr')
    expect(formatMeterValue('runner.seconds', 12 * 3600 + 5 * 60 + 59, 'en')).toBe('12 hr 5 min')
    expect(formatMeterValue('runner.seconds', 360_000, 'en')).toBe('100 hr')
    expect(formatDuration(-5, 'en')).toBe('0 min')
  })

  test('ai.cost_estimate_microusd: US dollars; under a cent is "< $0.01"', () => {
    expect(formatMeterValue('ai.cost_estimate_microusd', 1_234_567, 'en')).toBe('$1.23')
    expect(formatMicroUsd(0, 'en')).toBe('$0.00')
    expect(formatMicroUsd(4_200, 'en')).toBe('$0.0042')
    expect(formatMicroUsd(1, 'en')).toBe('$0.0001')
    expect(formatMicroUsd(10_000, 'en')).toBe('$0.01')
    expect(formatMicroUsd(25_000_000_000, 'en')).toBe('$25,000.00')
  })

  test('storage.bytes: MB below 1 GB, GB from there (1024-based, so 10 GiB reads "10 GB")', () => {
    expect(formatMeterValue('storage.bytes', 0, 'en')).toBe('0 MB')
    expect(formatBytes(1536 * 1024, 'en')).toBe('1.5 MB')
    // Little is not nothing.
    expect(formatBytes(22 * 1024, 'en')).toBe('22 kB')
    expect(formatBytes(3, 'en')).toBe('1 kB')
    expect(formatBytes(104858, 'en')).toBe('0.1 MB')
    expect(formatBytes(512 * 1024 ** 2, 'en')).toBe('512 MB')
    expect(formatBytes(1024 ** 3, 'en')).toBe('1 GB')
    expect(formatBytes(1.5 * 1024 ** 3, 'en')).toBe('1.5 GB')
    expect(formatBytes(10 * 1024 ** 3, 'en')).toBe('10 GB')
    expect(formatBytes(250 * 1024 ** 3, 'en')).toBe('250 GB')
  })

  test('counts in the person\'s language', () => {
    expect(formatMeterValue('ai.tokens.input', 1_234_567, 'en')).toBe('1,234,567')
    expect(formatMeterValue('members', 3, 'en')).toBe('3')
    expect(formatMeterValue('ai.tokens.output', 1_234_567, 'de')).toBe('1.234.567')
  })

  test('every PLT-11 meter and limit has its words in en.json', () => {
    for (const meter of USAGE_METERS) expect(words[METER_KEYS[meter]!], meter).toBeString()
    for (const key of Object.values(LIMIT_KEYS)) expect(words[key], key).toBeString()
  })
})

describe('shownInSpace', () => {
  test('a personal space lists no limit of members or guests and no members meter; an organisation lists every one', () => {
    const keys = [...Object.keys(LIMIT_KEYS), ...USAGE_METERS]
    expect(keys.filter(key => !shownInSpace(key, false))).toEqual([])
    expect(keys.filter(key => !shownInSpace(key, true))).toEqual(['members.max', 'guests.max', 'members'])
  })

  test('LST: a limit of a part that can be off has its words and its switch', () => {
    expect(SWITCH_OF_LIMIT).toEqual({ 'code_index.repositories.max': 'cloud.platform_code_index' })
    for (const key of Object.keys(SWITCH_OF_LIMIT)) expect(LIMIT_KEYS[key]).toBeString()
  })

  test('the daily view offers the splits a meter is recorded by, and only those; a personal space none by member', () => {
    const dimension: Record<string, string> = { workspace: 'workspaceId', user: 'userId', project: 'projectId', resourceClass: 'resourceClass', model: 'model' }
    for (const meter of USAGE_METERS) {
      const offered = dailyGroupsOf(meter, false)
      expect(offered[0], meter).toBe('')
      for (const group of offered.slice(1)) expect(METERS[meter]!.rollups, `${meter} by ${group}`).toContain(dimension[group]!)
      // What is recorded and has a name here is offered: the Studio's projects are not known on this page
      const named = METERS[meter]!.rollups.filter(name => Object.values(dimension).includes(name) && !(meter === 'studio.assistant_answers' && name === 'projectId'))
      expect(offered.slice(1).map(group => dimension[group]!).sort(), meter).toEqual([...named].sort())
    }
    expect(new Set(USAGE_METERS.flatMap(meter => dailyGroupsOf(meter, false)))).toEqual(new Set(DAILY_GROUPS))
    expect(dailyGroupsOf('members', false)).toEqual([''])
    expect(dailyGroupsOf('storage.bytes', false)).toEqual([''])
    expect(dailyGroupsOf('ai.cost_estimate_microusd', true)).toEqual(['', 'workspace', 'model'])
    expect(dailyGroupsOf('specs.agent_jobs', true)).toEqual(['', 'project'])
  })
})

describe('formatLimitValue', () => {
  test('in the meter\'s unit, a list joined, a percent, null as no limit', () => {
    expect(formatLimitValue('runner.seconds.monthly', 360_000, 'en')).toBe('100 hr')
    expect(formatLimitValue('ai.cost_estimate_microusd.monthly', 50_000_000, 'en')).toBe('$50.00')
    expect(formatLimitValue('storage.bytes.max', 10 * 1024 ** 3, 'en')).toBe('10 GB')
    expect(formatLimitValue('members.max', 10, 'en')).toBe('10')
    expect(formatLimitValue('runner.resource_classes', ['small', 'medium'], 'en')).toBe('small & medium')
    expect(formatLimitValue('quota.grace_percent', 10, 'en')).toBe('10%')
    expect(formatLimitValue('members.max', null, 'en')).toBeNull()
  })
})

describe('meterLevel and barWidth', () => {
  test('PLT-11 warns at 80% and 100%', () => {
    expect(meterLevel(null)).toBe('none')
    expect(meterLevel(0)).toBe('ok')
    expect(meterLevel(79)).toBe('ok')
    expect(meterLevel(80)).toBe('warning')
    expect(meterLevel(99)).toBe('warning')
    expect(meterLevel(100)).toBe('reached')
    expect(meterLevel(250)).toBe('reached')
  })

  test('the bar stays between 0 and 100', () => {
    expect([barWidth(null), barWidth(-1), barWidth(45), barWidth(180), barWidth(Number.NaN)]).toEqual([0, 0, 45, 100, 0])
  })
})

describe('formatPrice (C3)', () => {
  test('the currency\'s own minor digits: USD 2, JPY 0, KWD 3', () => {
    expect([currencyDigits('USD'), currencyDigits('JPY'), currencyDigits('KWD'), currencyDigits('EUR')]).toEqual([2, 0, 3, 2])
    expect(formatPrice({ amountMinor: 2000, currency: 'USD' }, 'en')).toBe('$20.00')
    expect(formatPrice({ amountMinor: 2000, currency: 'JPY' }, 'en')).toBe('¥2,000')
    // Intl puts a no-break space between a code and the amount
    expect(formatPrice({ amountMinor: 1500, currency: 'KWD' }, 'en')?.replace(/\u00a0/g, ' ')).toBe('KWD 1.500')
    expect(formatPrice({ amountMinor: 1999, currency: 'EUR' }, 'de')?.replace(/\u00a0/g, ' ')).toBe('19,99 €')
    expect(formatPrice({ amountMinor: 0, currency: 'USD' }, 'en')).toBe('$0.00')
  })

  test('a currency Intl does not know is not shown as a price', () => {
    expect(formatPrice({ amountMinor: 100, currency: 'XX' }, 'en')).toBeNull()
  })
})

describe('the daily view', () => {
  test('a row of a split has its name; what is gone is said to be, never as a bare id, and not before the names are known', () => {
    const gone = '01a2a7b0-07ba-7336-944b-e132ce7d427c'
    const names = new Map([['w1', 'Firmware contracts']])
    expect(groupKeyWords('workspace', 'w1', names)).toEqual({ text: 'Firmware contracts' })
    expect(groupKeyWords('workspace', gone, names)).toEqual({ key: 'web.settings.usage.daily.deletedWorkspace', values: { id: '7d427c' } })
    expect(groupKeyWords('user', gone, names)).toEqual({ key: 'web.settings.usage.daily.formerMember', values: { id: '7d427c' } })
    expect(groupKeyWords('project', gone, names)).toEqual({ key: 'web.settings.usage.daily.deletedProject', values: { id: '7d427c' } })
    expect(groupKeyWords('workspace', gone, null)).toEqual({ text: gone })
    // a model and a size are their own names
    expect(groupKeyWords('model', 'some-model', names)).toEqual({ text: 'some-model' })
    expect([groupKeyWords('', 'total', null), groupKeyWords('user', REST_KEY, names)]).toEqual([{ key: 'web.settings.usage.daily.total' }, { key: 'web.settings.usage.daily.noMember' }])
    // the time of a workspace, storage and members are never one person's: they are not split by member at all
    for (const meter of ['runner.seconds', 'storage.bytes', 'members']) expect(dailyGroupsOf(meter, false)).not.toContain('user')
    expect(groupKeyWords('workspace', REST_KEY, names)).toEqual({ key: 'web.settings.usage.daily.notRecorded' })
    for (const key of ['deletedWorkspace', 'deletedProject', 'formerMember']) expect((en as Record<string, string>)[`web.settings.usage.daily.${key}`]).toContain('{{id}}')
  })

  const NOW = Date.UTC(2026, 11, 1, 15, 0)

  test('the last 30 UTC days by default; at most 400, the end not before the start', () => {
    expect(defaultDailyRange(NOW)).toEqual({ from: '2026-11-02', to: '2026-12-01' })
    expect(dailyRangeProblem({ from: '2026-11-02', to: '2026-12-01' })).toBeNull()
    expect(dailyRangeProblem({ from: '2026-12-01', to: '2026-12-01' })).toBeNull()
    expect(dailyRangeProblem({ from: '2026-12-02', to: '2026-12-01' })).toBe('web.settings.usage.daily.rangeOrder')
    expect(dailyRangeProblem({ from: '2025-10-28', to: '2026-12-01' })).toBeNull()
    expect(dailyRangeProblem({ from: '2025-10-27', to: '2026-12-01' })).toBe('web.settings.usage.daily.rangeTooLong')
    expect(dailyRangeProblem({ from: '', to: '2026-12-01' })).toBe('web.settings.usage.daily.dateInvalid')
    expect(dailyRangeProblem({ from: '2026-02-30', to: '2026-12-01' })).toBe('web.settings.usage.daily.dateInvalid')
    expect(daysOf({ from: '2025-10-28', to: '2026-12-01' })).toHaveLength(400)
  })

  test('rows newest first without empty days; totals fill every day; chart units', () => {
    const answer = {
      series: [
        { key: 'ws-a', points: [{ day: '2026-11-29', quantity: 60 }, { day: '2026-11-30', quantity: 0 }, { day: '2026-12-01', quantity: 7200 }] },
        { key: 'ws-b', points: [{ day: '2026-12-01', quantity: 3600 }] },
      ],
    }
    expect(dailyRows(answer)).toEqual([
      { day: '2026-12-01', key: 'ws-a', quantity: 7200 },
      { day: '2026-12-01', key: 'ws-b', quantity: 3600 },
      { day: '2026-11-29', key: 'ws-a', quantity: 60 },
    ])
    expect(dailyTotals(answer, { from: '2026-11-28', to: '2026-12-01' })).toEqual([
      { day: '2026-11-28', quantity: 0 },
      { day: '2026-11-29', quantity: 60 },
      { day: '2026-11-30', quantity: 0 },
      { day: '2026-12-01', quantity: 10800 },
    ])
    expect([chartValue('runner.seconds', 10800), chartValue('ai.cost_estimate_microusd', 1_234_567), chartValue('storage.bytes', 1024 ** 3), chartValue('members', 4)]).toEqual([3, 1.23, 1, 4])
  })

  test('a split says how much is in no group, so that its rows add up to the total', () => {
    const split = { series: [{ key: 'ann', points: [{ day: '2026-12-01', quantity: 7 }, { day: '2026-12-02', quantity: 5 }] }, { key: 'bob', points: [{ day: '2026-12-01', quantity: 3 }] }] }
    const total = { series: [{ key: 'total', points: [{ day: '2026-12-01', quantity: 100 }, { day: '2026-12-02', quantity: 5 }, { day: '2026-12-03', quantity: 4 }] }] }
    expect(dailyRows(withRest(split, total)).map(row => [row.day, row.key, row.quantity])).toEqual([
      ['2026-12-03', REST_KEY, 4],
      ['2026-12-02', 'ann', 5],
      ['2026-12-01', REST_KEY, 90],
      ['2026-12-01', 'ann', 7],
      ['2026-12-01', 'bob', 3],
    ])
    expect(withRest(split, { series: [] })).toBe(split)
    expect(DAILY_GROUPS.map(group => words[restKeyOf(group)])).toEqual(DAILY_GROUPS.map(group => (group === 'user' ? 'Nobody by name: automatic work and answers in Specs' : 'Not recorded')))
  })

  test('a UTC day reads the same in every time zone; the export\'s file name', () => {
    expect(formatDay('2026-12-01', 'en')).toBe('Dec 1, 2026')
    expect(formatDay('not a day', 'en')).toBe('not a day')
    expect(usageExportFileName('acme-dev', { from: '2026-11-02', to: '2026-12-01' })).toBe('usage-acme-dev-2026-11-02-2026-12-01.csv')
    expect(usageExportFileName('../x', { from: 'a', to: 'b' })).toBe('usage-x-a-b.csv')
  })
})
