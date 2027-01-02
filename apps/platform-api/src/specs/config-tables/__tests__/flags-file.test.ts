/** DBR-5: the file that says which feature flags are on: a table, JSON and the exports of two tools. All of it is made up. */
import { describe, expect, test } from 'bun:test'
import { CONFIG_TABLE_LIMITS as L } from '@nexgile/platform-client'
import { FLAGS_SHOP_FILE } from '../../../../../../packages/code-graph/src/__tests__/flags-shop.ts'
import { ConfigTableRefused } from '../file.ts'
import { dayOfWord, orderOfDays, readFlagFile, stateOfWord, type FlagFileOptions } from '../flags-file.ts'
import { bytesOf, csv, xlsx } from './made-up-tables.ts'

const NOW = new Date('2026-12-23T12:00:00Z')
const readBytes = (bytes: Uint8Array, options: Partial<FlagFileOptions> = {}) => readFlagFile(bytes, { now: NOW, ...options })
const readText = (text: string, options?: Partial<FlagFileOptions>) => readBytes(bytesOf(text), options)
const readJson = (json: unknown, options?: Partial<FlagFileOptions>) => readText(JSON.stringify(json), options)
const cells = (file: ReturnType<typeof readFlagFile>) => file.table.rows.map((row) => row.cells)
const refusal = (read: () => unknown): [string, object] | null => {
  try {
    read()
    return null
  } catch (err) {
    if (!(err instanceof ConfigTableRefused)) throw err
    return [err.reason, err.at]
  }
}

describe('words', () => {
  test('on, off, a share and a rule, in English and German; everything else is unknown and kept', () => {
    for (const word of ['on', 'ON', 'true', 'yes', '1', 'enabled', 'active', 'an', 'ein', 'aktiv', ' on ']) expect([word, stateOfWord(word)]).toEqual([word, { state: { state: 'on' }, detail: '' }])
    for (const word of ['off', 'FALSE', 'no', '0', 'disabled', 'aus', 'deaktiviert']) expect([word, stateOfWord(word)]).toEqual([word, { state: { state: 'off' }, detail: '' }])
    for (const word of ['20%', '20 %', 'on for 20 %', '20 percent', '20,0 %', '20 % of the customers', 'an für 20 Prozent']) expect([word, stateOfWord(word)]).toEqual([word, { state: { state: 'share', percent: 20 }, detail: '' }])
    expect(stateOfWord('0 %').state).toEqual({ state: 'off' })
    expect(stateOfWord('100 %').state).toEqual({ state: 'on' })
    expect(stateOfWord('partial').state).toEqual({ state: 'share', percent: null })
    expect(stateOfWord('rule: country = AT')).toEqual({ state: { state: 'rule' }, detail: 'country = AT' })
    expect(stateOfWord('targeted')).toEqual({ state: { state: 'rule' }, detail: '' })
    // As the page itself calls it
    for (const word of ['by a rule', 'By rule']) expect(stateOfWord(word)).toEqual({ state: { state: 'rule' }, detail: '' })
    for (const word of ['see the wiki', '?', 'maybe', '120 %', '-1', 'on hold', 'official', 'online soon', '20', 'ruler', 'not on']) expect([word, stateOfWord(word)]).toEqual([word, { state: { state: 'unknown' }, detail: word }])
    expect(stateOfWord('')).toEqual({ state: { state: 'unknown' }, detail: '' })
  })

  test('a day that reads in one way only', () => {
    for (const word of ['2026-03-04', '2026-03-04T10:00:00Z', '2026/3/4', '4.3.2026', '04.03.2026 10:15', '4 March 2026', '4 Mar 2026', 'March 4, 2026', 'Mar 4 2026', '1772582400', '1772582400000']) expect([word, dayOfWord(word)]).toEqual([word, '2026-03-04'])
    expect(dayOfWord('13/03/2026')).toBe('2026-03-13')
    expect(dayOfWord('03/13/2026')).toBe('2026-03-13')
    expect(dayOfWord('03/03/2026')).toBe('2026-03-03')
    for (const word of ['04/03/2026', '2026-02-30', '31.02.2026', '32/13/2026', 'March', '4 Foo 2026', 'yesterday', '0000-00-00', '1899-12-30', '']) expect([word, dayOfWord(word)]).toEqual([word, null])
  })

  test('the other days of the column say which number is the month', () => {
    const [american, english] = [orderOfDays(['04/03/2026', ' 12/30/2026 10:15:00 PM']), orderOfDays(['04/03/2026', '30-12-2026'])]
    expect([dayOfWord('04/03/2026', american), dayOfWord('04/03/2026', english), dayOfWord('04-03-2026 10:15', american)]).toEqual(['2026-04-03', '2026-03-04', '2026-04-03'])
    // neither says it, or both do
    for (const words of [['04/03/2026', '05/05/2026'], ['30/12/2026', '12/30/2026'], []]) expect([words, orderOfDays(words)]).toEqual([words, null])
    const file = (last: string) => readText(`flag,env,enabled,changed at\na,prod,on,04/03/2026\nb,prod,on,${last}\n`)
    expect([cells(file('03/31/2026')).map((row) => row[3]), file('03/31/2026').facts.unreadDays]).toEqual([['2026-04-03', '2026-03-31'], 0])
    expect([cells(file('05/05/2026')).map((row) => row[3]), file('05/05/2026').facts.unreadDays]).toEqual([['', '2026-05-05'], 1])
  })
})

describe('a table', () => {
  test('the made-up shop: a row for each flag and environment', () => {
    const file = readText(FLAGS_SHOP_FILE)
    expect(file.table.columns).toEqual(['flag', 'environment', 'state', 'since', 'detail'])
    expect(file.facts).toMatchObject({ format: 'rows', flags: 5, needsEnvironment: false, live: ['production'], unreadDays: 0 })
    const production = Object.fromEntries(cells(file).filter((row) => row[1] === 'production').map((row) => [row[0], row.slice(2)]))
    expect(production).toMatchObject({ 'new-pricing': ['on', '2026-03-03', ''], 'loyalty-points': ['off', expect.any(String), ''], 'express-delivery': ['20 %', expect.any(String), ''], 'gift-wrap': ['unknown', expect.any(String), 'see the wiki'] })
  })

  test('a column for each environment; what describes a flag is none', () => {
    const file = readText('Feature;Description;Owner;production;test;Ticket\nnew-pricing;on since spring;Team A;on;on;SHOP-1\nbeta;;Team B;?;on;SHOP-2\n')
    expect(cells(file)).toEqual([
      ['new-pricing', 'production', 'on', '', ''],
      ['new-pricing', 'test', 'on', '', ''],
      ['beta', 'production', 'unknown', '', '?'],
      ['beta', 'test', 'on', '', ''],
    ])
    expect(file.facts).toMatchObject({ format: 'columns', flags: 2, environments: ['production', 'test'], live: ['production'], states: { on: 3, off: 0, share: 0, rule: 0, unknown: 1 } })
    // the day of the row is that of its only environment, and of none in particular when there are several
    expect(cells(readText('flag,production,since\na,on,2026-03-03\n'))).toEqual([['a', 'production', 'on', '2026-03-03', '']])
    expect(cells(readText('flag,production,test,since\na,on,off,2026-03-03\n'))).toEqual([['a', 'production', 'on', '', ''], ['a', 'test', 'off', '', '']])
    // and it is said how many were left out for that
    expect(readText('flag,production,test,since\na,on,off,2026-03-03\nb,on,off,\n').facts.unreadDays).toBe(1)
    expect(readText('flag,production,since\na,on,2026-03-03\n').facts.unreadDays).toBe(0)
  })

  test('a file without environments: the person names one', () => {
    const file = readText('name,enabled\na,true\nb,false\n')
    expect(file.facts).toMatchObject({ needsEnvironment: true, environments: [], live: [] })
    expect(cells(file).map((row) => row[1])).toEqual(['', ''])
    const named = readText('name,enabled\na,true\nb,false\n', { environment: 'EU shop' })
    expect(cells(named)).toEqual([['a', 'EU shop', 'on', '', ''], ['b', 'EU shop', 'off', '', '']])
    // it is the only one, so customers use it unless somebody says otherwise
    expect(named.facts).toMatchObject({ needsEnvironment: true, environments: ['EU shop'], live: ['EU shop'] })
    // only where the file names none
    expect(cells(readText('name,env,enabled\na,test,true\nb,,false\n', { environment: 'production' })).map((row) => row[1])).toEqual(['test', 'production'])
  })

  test('a share, a rule and a day beside the state', () => {
    const file = readText('flag,env,enabled,rollout,rule,changed at\na,prod,true,20,,2026-03-03\nb,prod,false,20,,\nc,prod,true,,country = AT,\nd,prod,,50 %,,\ne,prod,true,0,,\nf,prod,true,most,,\ng,prod,,,,\nh,prod,true,100,,04/03/2026\ni,prod,on,,,2031-01-01\n')
    expect(cells(file).map(([flag, , ...rest]) => [flag, ...rest])).toEqual([
      ['a', '20 %', '2026-03-03', ''],
      // off is off, whatever share stands beside it
      ['b', 'off', '', ''],
      ['c', 'rule', '', 'country = AT'],
      ['d', '50 %', '', ''],
      // on for nobody, and on for "most": what holds is not known
      ['e', 'unknown', '', '0'],
      ['f', 'unknown', '', 'most'],
      ['g', 'unknown', '', ''],
      ['h', 'on', '', ''],
      ['i', 'on', '', ''],
    ])
    // the day that reads in two ways, and the one that is still to come
    expect(file.facts.unreadDays).toBe(2)
  })

  test('Excel, with the sheet that is named', () => {
    const file = xlsx({ Notes: [['x'], ['y']], Flags: [['Flag', 'Environment', 'State'], ['a', 'prod', 'on']] })
    expect(cells(readBytes(file, { sheet: 'Flags' }))).toEqual([['a', 'prod', 'on', '', '']])
    expect(readBytes(file, { sheet: 'Flags' }).table).toMatchObject({ sheets: ['Notes', 'Flags'], sheet: 'Flags' })
    // without a name, the first sheet with flags
    expect(readBytes(file).table).toMatchObject({ sheets: ['Notes', 'Flags'], sheet: 'Flags' })
    expect(refusal(() => readBytes(file, { sheet: 'Gone' }))).toEqual(['no_sheet', {}])
  })

  test('what cannot be read as flags is refused with its reason', () => {
    expect(refusal(() => readText('CODE,MAX\nNEW,5000\n'))).toEqual(['flags_no_name', {}])
    expect(refusal(() => readText('flag,description\na,the new one\n'))).toEqual(['flags_no_state', {}])
    expect(refusal(() => readText('flag,state\n'))?.[0]).toBe('no_rows')
    expect(refusal(() => readText('flag,env,state\n,prod,on\n'))).toEqual(['flags_no_name', {}])
    expect(refusal(() => readText(''))?.[0]).toBe('empty')
    // one flag with two states in one environment: which one holds is not ours to say
    expect(refusal(() => readText('flag,env,state\na,prod,on\nb,prod,on\na,prod,off\n'))).toEqual(['key_not_unique', { rows: [2, 4] }])
    // the same twice is once enough
    expect(cells(readText('flag,env,state\na,prod,on\na,prod,on\n'))).toHaveLength(1)
    expect(refusal(() => readText(`flag,env,state\n${'x'.repeat(L.flagChars + 1)},prod,on\n`))).toEqual(['cell_too_long', { row: 2, column: 'flag', max: L.flagChars }])
    expect(refusal(() => readText(`flag,env,state\na,${'x'.repeat(L.environmentChars + 1)},on\n`))).toEqual(['cell_too_long', { row: 2, column: 'environment', max: L.environmentChars }])
    expect(refusal(() => readText(csv([['flag', 'env', 'state'], ...Array.from({ length: L.environments + 1 }, (_, i) => ['a', `e${i}`, 'on'])])))).toEqual(['flags_environments', { count: L.environments + 1, max: L.environments }])
    expect(refusal(() => readBytes(new Uint8Array(L.fileBytes + 1).fill(97)))).toEqual(['too_large', {}])
  })

  test('the longest names, other scripts and emoji are kept', () => {
    const name = '新'.repeat(L.flagChars - 1) + '🚀'
    expect(cells(readText(`flag,env,state\n${name},本番,on\n`))).toEqual([[name, '本番', 'on', '', '']])
    // a long remark is cut, with a sign of it
    expect(Array.from(cells(readText(`flag,env,state\na,prod,${'?'.repeat(400)}\n`))[0]![4]!)).toHaveLength(300)
  })
})

describe('JSON', () => {
  const expected = [['a', 'production', 'on', '2026-03-03', ''], ['a', 'test', 'off', '', '']]
  test('a list or a map of flags, each with its environments in one of the usual forms', () => {
    expect(cells(readJson([{ name: 'a', environments: { production: { enabled: true, since: '2026-03-03' }, test: false } }]))).toEqual(expected)
    expect(cells(readJson({ flags: [{ key: 'a', name: 'The new one', environments: [{ name: 'production', state: 'on', date: '2026-03-03' }, { name: 'test', state: 'off' }] }] }))).toEqual(expected)
    expect(cells(readJson({ a: { production: { on: true, since: '2026-03-03' }, test: 'off' } }))).toEqual(expected)
    expect(cells(readJson({ production: { a: { on: true, since: '2026-03-03' } }, test: { a: false } }))).toEqual(expected)
    expect(cells(readJson([{ flag: 'a', environment: 'production', state: 'on', since: '2026-03-03' }, { flag: 'a', environment: 'test', state: 'off' }]))).toEqual(expected)
    const plain = readJson({ a: true, b: false, c: '20 %' })
    expect(cells(plain).map((row) => [row[0], row[2]])).toEqual([['a', 'on'], ['b', 'off'], ['c', '20 %']])
    expect(plain.facts).toMatchObject({ format: 'json', needsEnvironment: true })
  })

  test('what else the file says beside an on is not left out: a share, a rule, or something that is not known', () => {
    const file = readJson({ flags: [
      { name: 'share', production: { enabled: true, rollout: { percentage: 20 } } },
      { name: 'rules', production: { enabled: true, rules: [{ country: 'AT' }, { country: 'DE' }] } },
      { name: 'norules', production: { enabled: true, rules: [] } },
      { name: 'strategies', production: { enabled: true, strategies: [{ name: 'x' }] } },
      { name: 'owner', production: { enabled: true, updatedBy: { name: 'someone' } } },
    ] })
    expect(cells(file).map((row) => [row[0], row[2], row[4]])).toEqual([
      ['share', '20 %', ''],
      ['rules', 'rule', '2 rules'],
      ['norules', 'on', ''],
      ['strategies', 'unknown', 'on, and the file says more of it under strategies'],
      ['owner', 'on', ''],
    ])
  })

  test('environments beside the name: fields called like one, and those that hold states', () => {
    const file = readJson([
      { key: 'a', name: 'The new one', ticket: 'SHOP-1', production: '?', AT: true, tags: ['x'] },
      { key: 'b', name: 'Another', ticket: 'SHOP-2', production: true, AT: 'see the wiki' },
    ])
    expect(cells(file).map((row) => [row[0], row[1], row[2], row[4]])).toEqual([
      ['a', 'production', 'unknown', '?'],
      ['a', 'AT', 'on', ''],
      ['b', 'production', 'on', ''],
      ['b', 'AT', 'unknown', 'see the wiki'],
    ])
  })

  test('an export of Unleash: who is on is said by the strategies', () => {
    const strategy = (featureName: string, name: string, parameters: object = {}, more: object = {}) => ({ featureName, environment: 'production', name, parameters, constraints: [], ...more })
    const file = readJson({
      features: [{ name: 'a' }],
      featureEnvironments: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((featureName) => ({ featureName, environment: 'production', enabled: featureName !== 'b' })),
      featureStrategies: [
        strategy('a', 'default'),
        strategy('b', 'default'),
        strategy('c', 'flexibleRollout', { rollout: '20', stickiness: 'default' }),
        strategy('d', 'flexibleRollout', { rollout: '100' }, { constraints: [{ contextName: 'country', operator: 'IN', values: ['AT'] }] }),
        strategy('e', 'default', {}, { disabled: true }),
        strategy('f', 'userWithId', { userIds: '1,2' }),
        strategy('g', 'flexibleRollout', {}),
      ],
    })
    expect(file.facts.format).toBe('unleash')
    expect(cells(file).map((row) => [row[0], row[2], row[4]])).toEqual([
      ['a', 'on', ''],
      ['b', 'off', ''],
      ['c', '20 %', ''],
      ['d', 'rule', 'strategies: flexibleRollout'],
      ['e', 'unknown', 'on, but each of its strategies is disabled'],
      ['f', 'rule', 'strategies: userWithId'],
      ['g', 'unknown', 'a rollout without a share'],
    ])
  })

  test("LaunchDarkly's list: what everybody gets while it is off, and by the fallthrough while it is on", () => {
    const flag = (key: string, production: object, variations: object[] = [{ value: true }, { value: false }]) => ({ key, name: `The ${key}`, variations, environments: { production: { lastModified: Date.UTC(2026, 2, 3), ...production } } })
    const file = readJson({ items: [
      flag('on', { on: true, fallthrough: { variation: 0 }, offVariation: 1 }),
      flag('off', { on: false, fallthrough: { variation: 0 }, offVariation: 1 }),
      // turned off, everybody gets true
      flag('inverted', { on: false, offVariation: 0 }),
      // turned on, everybody gets false
      flag('on-for-nobody', { on: true, fallthrough: { variation: 1 } }),
      flag('share', { on: true, fallthrough: { rollout: { variations: [{ variation: 0, weight: 20_000 }, { variation: 1, weight: 80_000 }] } } }),
      flag('targets', { on: true, fallthrough: { variation: 1 }, targets: [{ values: ['u1'], variation: 0 }] }),
      flag('rules', { on: true, fallthrough: { variation: 1 }, rules: [{ clauses: [], variation: 0 }] }),
      flag('words', { on: true, fallthrough: { variation: 1 } }, [{ value: 'blue' }, { value: 'green', name: 'Green' }]),
      flag('summary', { on: true, _summary: { variations: { 0: { rules: 0, targets: 0, isFallthrough: true }, 1: { rules: 0, targets: 0, isOff: true } } } }),
      flag('nothing', { on: true }),
    ] })
    expect(file.facts).toMatchObject({ format: 'launchdarkly', live: ['production'] })
    expect(cells(file).map((row) => [row[0], row[2]])).toEqual([
      ['on', 'on'], ['off', 'off'], ['inverted', 'on'], ['on-for-nobody', 'off'], ['share', '20 %'], ['targets', 'rule'], ['rules', 'rule'], ['words', 'unknown'], ['summary', 'on'], ['nothing', 'unknown'],
    ])
    expect(cells(file)[0]![3]).toBe('2026-03-03')
    expect(cells(file)[7]![4]).toBe('everybody gets the variation Green')
  })

  test('the definitions of flagd: what everybody gets is the default variant, and `state` does not say it', () => {
    const flag = (defaultVariant: string | null | undefined, more: object = {}, variants: object = { on: true, off: false }) => ({ state: 'ENABLED', variants, ...(defaultVariant === undefined ? {} : { defaultVariant }), description: 'About it', ...more })
    const definitions = {
      $schema: 'https://flagd.dev/schema/v0/flags.json',
      flags: {
        adFailure: flag('off'),
        newCheckout: flag('on'),
        slowImages: flag('off', {}, { off: 0, '5sec': 5000 }),
        slowNow: flag('5sec', {}, { off: 0, '5sec': 5000 }),
        forSome: flag('off', { targeting: { if: [{ '==': [{ var: 'product_id' }, 'A1'] }, 'on', 'off'] } }),
        tenth: flag('off', { targeting: { fractional: [{ var: 'user' }, ['on', 10], ['off', 90]] } }),
        half: flag('off', { targeting: { fractional: [['on'], ['off']] } }),
        plain: flag('off', { targeting: {} }),
        disabled: flag('on', { state: 'DISABLED' }),
        none: flag(null),
        missing: flag(undefined),
        wrong: flag('constructor'),
      },
    }
    const file = readJson(definitions)
    expect(file.facts).toMatchObject({ format: 'flagd', flags: 12, environments: [], needsEnvironment: true })
    expect(cells(file).map((row) => [row[0], row[2]])).toEqual([
      ['adFailure', 'off'], ['newCheckout', 'on'], ['slowImages', 'off'], ['slowNow', 'unknown'], ['forSome', 'rule'], ['tenth', '10 %'], ['half', '50 %'], ['plain', 'off'],
      ['disabled', 'unknown'], ['none', 'unknown'], ['missing', 'unknown'], ['wrong', 'unknown'],
    ])
    expect(cells(file)[3]![4]).toBe('everybody gets the variant 5sec')
  })

  test('JSON that is broken, empty, or says nothing of flags', () => {
    expect(refusal(() => readText('{"a": '))).toEqual(['unreadable', {}])
    expect(refusal(() => readJson([]))).toEqual(['empty', {}])
    expect(refusal(() => readJson({}))).toEqual(['empty', {}])
    expect(refusal(() => readJson([{ size: 1 }]))).toEqual(['flags_no_name', {}])
    expect(refusal(() => readJson({ version: 'abc', about: 'something' }))).toEqual(['flags_no_state', {}])
    expect(refusal(() => readJson({ a: { size: 'large' } }))?.[0]).toBe('flags_no_state')
    // a deep one, and names that JavaScript has for itself
    expect(cells(readText('{"flags":{"constructor":true,"__proto__":{"production":true},"toString":false}}')).map((row) => row[0])).toEqual(['constructor', '__proto__', 'toString'])
  })
})
