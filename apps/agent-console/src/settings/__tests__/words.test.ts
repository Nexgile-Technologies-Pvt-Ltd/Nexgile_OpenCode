import { describe, expect, test } from 'bun:test'
import { makeTexts } from '../../i18n/index.ts'
import { LOCALES } from '../../i18n/all.ts'
import { listChanges, nameInQuotes, readableValue, readValue, settingName, shortValue, writtenValue } from '../words.ts'

const en = makeTexts('en', LOCALES.en)
const de = makeTexts('de', LOCALES.de)

describe('the name of a setting', () => {
  test('has what stands behind the dot, and an unknown one stands there as it is', () => {
    expect([settingName(en, 'models.main'), settingName(de, 'models.judge')]).toEqual(['Model “main”', 'Modell „judge“'])
    expect([settingName(en, 'colours.main'), settingName(en, 'constructor'), settingName(en, 'x\u202Ey')]).toEqual(['colours.main', 'constructor', 'x[U+202E]y'])
  })

  test('is another one for each of many: two alerts in the list of changes do not look the same', () => {
    const many = ['alerts', 'budgets', 'channels', 'connections', 'eventAddresses', 'memoryServices', 'modelConnections', 'modelFacts', 'models', 'outsidePlaces', 'pageServices', 'quality', 'schedules', 'secrets']
    for (const texts of [en, de]) for (const one of many) expect(settingName(texts, `${one}.runs-fail`)).toContain('runs-fail')
    expect(settingName(en, 'alerts.runs-fail')).toBe('Alert “runs-fail”')
  })

  test('has other quotation marks where there are some around it', () => {
    expect([nameInQuotes(en, 'models.main'), nameInQuotes(de, 'models.judge'), nameInQuotes(en, 'files'), nameInQuotes(en, 'colours.main')]).toEqual(['Model ‘main’', 'Modell ‚judge‘', settingName(en, 'files'), 'colours.main'])
  })
})

describe('a value', () => {
  test('in one line, in the language of the person', () => {
    expect([shortValue(en, 'a', 12345), shortValue(de, 'a', 12345), shortValue(en, 'a', null), shortValue(en, 'a', undefined), shortValue(en, 'a', false), shortValue(en, 'testsFromCases', false), shortValue(de, 'testsFromCases', true), shortValue(en, 'a', 'x\u200By')]).toEqual(['12,345', '12.345', 'Nothing', 'Nothing', 'false', 'No', 'Ja', 'x[U+200B]y'])
    expect([shortValue(en, 'pageOwners', []), shortValue(en, 'pageOwners', ['a', 'b']), shortValue(de, 'pageOwners', ['1', '2', '3', '4', '5', '6'])]).toEqual(['An empty list', 'a, b', '6 Einträge'])
    expect(shortValue(en, 'models.main', { model: 'large', connection: 'house', prices: {} })).toBe('large, over the connection house')
    expect(shortValue(en, 'connections.tools', { kind: 'mcp', settings: { url: 'https://tools.example.com/mcp\u202E' } })).toBe('https://tools.example.com/mcp[U+202E]')
    expect(shortValue(en, 'models.main', { model: 'large', connection: 'house', next: [{}, {}] })).toBe('large, over the connection house, and 2 models that step in')
    expect(shortValue(en, 'channels.teams', { name: 'Finance agents', agents: ['finance.helpdesk'] })).toBe('The bot “Finance agents”')
    expect([settingName(de, 'memoryServices.mem0'), shortValue(en, 'memoryServices.mem0', { address: 'https://api.mem0.ai\u202E', key: 'stored', textsLeaveTheNetwork: true })]).toEqual(['Gedächtnis-Dienst „mem0“', 'https://api.mem0.ai[U+202E]'])
    expect([settingName(de, 'pageServices.azure-document-intelligence'), settingName(en, 'pageServices.another')]).toEqual(['Dienst, der Seiten liest „Azure Document Intelligence“', 'Service that reads pages “another”'])
    expect([{ address: 'https://pages.example.com\u202E', place: {} }, { place: { region: 'eu-central-1' } }, { place: { project: 'house', location: 'eu', processor: 'x' } }, { place: {} }].map((value) => shortValue(en, 'pageServices.amazon-textract', value)))
      .toEqual(['https://pages.example.com[U+202E]', 'eu-central-1', 'house, eu', null])
    expect([settingName(de, 'outsidePlaces.e2b'), settingName(en, 'outsidePlaces.another')]).toEqual(['Ort außerhalb dieses Netzes „E2B“', 'Place outside of this network “another”'])
    expect([{ address: 'https://code.example.com\u202E', template: 'box' }, { template: 'box' }, { region: 'eu-central-1', project: 'house' }, { uses: 'first' }].map((value) => shortValue(en, 'outsidePlaces.e2b', value))).toEqual(['https://code.example.com[U+202E], box', 'box', 'house, eu-central-1', null])
    expect([settingName(de, 'secrets.shop-key'), shortValue(en, 'secrets.shop-key', { title: 'Shop key\u202E', place: 'stored' })]).toEqual(['Geheimnis „shop-key“', 'Shop key[U+202E]'])
    // only its JSON says these
    for (const value of [{ places: {} }, [{ name: 'x' }]]) expect(shortValue(en, 'content', value)).toBeNull()
    expect([shortValue(en, 'models.main', { model: 1 }), shortValue(en, 'connections.tools', {}), shortValue(en, 'connections.tools', { settings: {} }), shortValue(en, 'channels.teams', {})]).toEqual([null, null, null, null])
  })
  test('how the pages for employees look, and a picture without its thousands of letters', () => {
    const sign = `data:image/png;base64,${'A'.repeat(4000)}`
    expect([shortValue(en, 'work', { name: 'Acme\u202E', colour: '#00857a', sign }), shortValue(en, 'work', { colour: '#00857a' }), shortValue(en, 'work', {}), shortValue(en, 'work', { sign })]).toEqual(['Acme[U+202E], #00857a', '#00857a', en.t('changes.value.look.nothing'), null])
    for (const texts of [en, de]) expect(shortValue(texts, 'work', sign)).toMatch(/3(\.0)? (kB|KB)/)
    expect(readableValue({ name: 'Acme', sign })).toBe('{\n  "name": "Acme",\n  "sign": "data:image/png;base64,…"\n}')
    // whoever changes it gets all of it
    expect(readValue(en, writtenValue({ sign }), false)).toEqual({ ok: true, value: { sign } })
  })
  test('what went out of a list and what came in', () => {
    expect(listChanges({ before: ['a', 'b'], after: ['b', 'c'] })).toEqual({ added: ['c'], removed: ['a'] })
    for (const sides of [{ before: ['a', 'b'], after: ['b', 'a'] }, { after: ['a'] }, { before: 1, after: ['a'] }, { before: [{}], after: ['a'] }]) expect(listChanges(sides)).toBeNull()
  })
  test('what a person writes: a number is a whole one, everything else is JSON, and the page says what is wrong', () => {
    expect(['45', ' 7 ', '0'].map((text) => readValue(en, text, true))).toEqual([45, 7, 0].map((value) => ({ ok: true, value })))
    for (const text of ['1.5', '-1', '1e3', '0x10', 'x', '１２', '9999999999']) expect([text, readValue(en, text, true)]).toEqual([text, { ok: false, problem: 'Write a whole number.' }])
    for (const isNumber of [true, false]) expect(readValue(en, ' \n', isNumber)).toEqual({ ok: false, problem: 'Write a value first.' })
    expect(readValue(en, 'null', false)).toEqual({ ok: false, problem: 'Write a value first.' })
    expect(readValue(en, writtenValue({ a: ['ü🗓️'] }), false)).toEqual({ ok: true, value: { a: ['ü🗓️'] } })
    // a number of a customer with 19 digits is not another customer after it was saved
    expect(readValue(en, '{"customer": 1234567890123456789}', false)).toEqual({ ok: true, value: { customer: '1234567890123456789' } })
    expect(readValue(en, '{"a": }', false)).toMatchObject({ ok: false, problem: expect.stringMatching(/^This is not JSON\./) })
  })
})
