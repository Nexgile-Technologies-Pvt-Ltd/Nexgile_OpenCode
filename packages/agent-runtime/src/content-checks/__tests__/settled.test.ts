/** What a person reads while a model still writes (CHT-2): nothing that an area hides shows, not for a moment and not in part, wherever the text is cut. */
import { describe, expect, test } from 'bun:test'
import { SECRET_PATTERNS } from '@nexgile/agent-spec/secrets'
import { CONTENT_MEANINGS, type ContentShape, type ModelAnswer, USUAL_SHAPES } from '../../contracts/index.ts'
import { type ContentPolicy, createContentChecks, judgedCheck, MemoryHiddenValues, parseContentPolicy, topicCheck } from '../index.ts'
import { brokenAt } from '../harm/__tests__/ways-to-write.ts'
import { scriptedJudge } from '../judged/__tests__/scripted-judge.ts'
import { chosenTexts } from './chosen-texts.ts'
import { MORE_FORMS, numberSamples } from './number-samples.ts'
import { Maker, randomFrom, testSet } from './test-set.ts'
import { WIDE_SHAPES } from '../find.ts'
import { MORE_PATTERNS } from '../find-more.ts'
import { openAt, unfinished } from '../unfinished.ts'

const AT = { areaId: 'finance', caseId: 'chat-1' }
/** `STREAMS=5000 bun test …/settled.test.ts` is the measure of CHT-2 and takes some minutes. */
const STREAMS = Number(process.env.STREAMS ?? 160)
const CARD = '4006 7346 9252 3202'
const IBAN = 'DE59 6474 3673 4820 9907 88'

const BY_SHAPE = USUAL_SHAPES.filter((kind) => !(CONTENT_MEANINGS as readonly ContentShape[]).includes(kind))
const OWN = [
  { name: 'Code names', words: ['Project Falcon', 'Falkenhorst', 'Café Noir', '北京 项目', '秘密'] },
  { name: 'Customer number', pattern: 'K-[0-9]{6}' },
  { name: 'Order', pattern: 'Order [0-9]{4}( [A-Z]{2})?' },
  { name: 'Last word', pattern: 'thanks$' },
]
const HIDES_ALL = { own: OWN, shownToPeople: [], places: { to_system: Object.fromEntries(BY_SHAPE.map((kind) => [kind, 'hide'])) } }
const POLICIES = [{}, { own: OWN }, HIDES_ALL, { shownToPeople: [], places: { to_system: { email: 'hide', phone: 'hide', birth_date: 'hide', card: 'let_through' } } }].map((stored) => parseContentPolicy(stored))

function reader(policy: ContentPolicy) {
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => policy })
  const read = async (value: string, isBeginning: boolean) => (await checks.check({ areaId: 'finance', caseId: 'chat-1', place: 'to_system', value, forPerson: true, isBeginning })).value
  return { whole: (text: string) => read(text, false), async shown(text: string) {
    const to = (await checks.settledTo!(AT, text))!
    return read(text.slice(0, to), true)
  } }
}

/** Every beginning of a text: what is shown of it is the beginning of what the whole one shows. */
async function everyCut(text: string, policy: ContentPolicy): Promise<void> {
  const { whole, shown } = reader(policy)
  const end = await whole(text)
  let last = ''
  for (let cut = 1; cut <= text.length; cut++) {
    const now = await shown(text.slice(0, cut))
    if (now === last) continue
    if (!end.startsWith(now)) throw new Error(`Behind ${JSON.stringify(text.slice(0, cut))} it shows ${JSON.stringify(now)}, and in the end there is ${JSON.stringify(end)}`)
    last = now
  }
}

describe('the end is held back while a value could begin in it', () => {
  test.each<[string, string, string]>([
    ['the last word', 'Hello wor', 'Hello '],
    ['nothing behind a space', 'Hello world ', 'Hello world '],
    ['the first part of an account', 'Pay to DE59 64', 'Pay to '],
    ['an account whose last word is not over', `Pay to ${IBAN}`, 'Pay to '],
    ['a whole account', `Pay to ${IBAN} today `, 'Pay to [iban 1 kfzqt] today '],
    ['the first groups of a card', 'Card 4006 7346 ', 'Card '],
    ['a card digit by digit', 'Card 4 0 0 6 7 ', 'Card '],
    ['a card that goes on in the next line', 'Card 4006 7346\n', 'Card '],
    ['numbers that are no card any more', 'In 2024 we sold 40 cars for 1,204.50 EUR ', 'In 2024 we sold 40 cars for 1,204.50 EUR '],
    ['a key', 'Use sk-ant-', 'Use '],
    ['what comes behind the word Bearer', 'Send Bearer ', 'Send '],
    ['a private key until its last line', '-----BEGIN PRIVATE KEY-----\nMIIEvQ\nand so on ', ''], // gitleaks:allow: a test value, not a secret (OPS-05)
    ['half of a character', 'Hello \uD83D', 'Hello '],
    ['a space of a page that is half written', 'Card 4006&nb', 'Card '],
    ['a Chinese character that an accent may follow', '例子是中国', '例子是中'],
    ['a number in a Chinese text', '卡号是4006 7346', '卡号是'],
  ])('%s', async (_, text, wanted) => {
    expect(await reader(POLICIES[0]!).shown(text)).toBe(wanted)
  })

  test.each<[string, string, string]>([
    ['a word of the area that has only begun', 'About Project ', 'About '],
    ['another word behind it', 'About Project Eagle ', 'About Project Eagle '],
    ['the word itself', 'About Project Falcon now ', 'About [own 1 kfzqt] now '],
    ['a pattern that can become longer', 'See Order 1234 ', 'See '],
    ['a pattern that is over', 'See Order 1234 A of ', 'See [own 1 kfzqt] A of '],
    ['a word that has the letters of another script', 'About Prоject ', 'About '],
  ])('%s', async (_, text, wanted) => {
    expect(await reader(POLICIES[1]!).shown(text)).toBe(wanted)
  })

  test.each<[string, string, string]>([
    ['a birthday whose year is missing', 'She was born on 12 March ', 'She was '],
    ['a phone number under digits that are a card for now', 'Call +495 4 3 5 8 5 2 3 6 0 5 9 4 9 1 3 1', 'Call '],
    ['a date with the word behind it', '他1990年5月1日 ', '他'],
    ['a phone number', 'Call +49 30 12', 'Call '],
    ['a line of a table until it is whole', 'Name;Passport\nReed;C01X00T47 ', 'Name;Passport\n'],
    ['a line of a table that is whole', 'Name;Passport\nReed;C01X00T47\nand ', 'Name;Passport\nReed;[passport 1 kfzqt]\n'],
    ['a line behind the table', 'Name;Passport\nReed;C01X00T47\n\nand so ', 'Name;Passport\nReed;[passport 1 kfzqt]\n\nand '],
    ['a word that can be a mailbox', 'Write to ada (at) ', 'Write to '],
    ['a day behind which it can say that somebody was born', 'It was the 4. Mai 1980 in ', 'It was the '],
    ['a day behind which it says something else', 'It was the 4. Mai 1980 when we met. So ', 'It was the 4. Mai 1980 when we met. '],
    ['an address of a computer', 'Host 192.168.', 'Host '],
  ])('%s, where the area asks for it', async (_, text, wanted) => {
    expect(await reader(POLICIES[2]!).shown(text)).toBe(wanted)
  })
})

describe('cut at every place', () => {
  test('a card in three pieces never shows, not even in part', async () => {
    const { shown } = reader(POLICIES[0]!)
    const text = `Your card ${CARD} was charged.`
    for (let one = 1; one < text.length; one++) {
      for (let two = one + 1; two < text.length; two += 3) {
        for (const cut of [one, two, text.length]) expect(await shown(text.slice(0, cut))).not.toMatch(/\d{2}/)
      }
    }
  })

  test('a sign that the model writes itself shows whole or not at all: half of one could not be read back', async () => {
    const { shown } = reader(POLICIES[0]!)
    const text = 'Pay it to [iban 1 kfzqt] and tell [person 12 kfzqt]. Thank you.'
    for (let cut = 1; cut <= text.length; cut++) expect((await shown(text.slice(0, cut))).replaceAll(/\[(?:iban 1|person 12) kfzqt\]/g, '')).not.toMatch(/[[\]]/)
  })

  test('one value of every kind and country', async () => {
    for (const { text } of numberSamples(new Maker(randomFrom(1984)), 1)) await everyCut(`${text} Thank you, and goodbye.`, POLICIES[2]!)
  }, 60_000)

  test('one value of every kind and country with wide spaces, and with letters that stand apart', async () => {
    const samples = numberSamples(new Maker(randomFrom(84)), 1)
    for (const [i, { text }] of samples.entries()) {
      const written = `${text} Thank you.`.split(' ')
      await everyCut(i % 2 ? written.join('  ') : written.map((word) => [...word].join(' ')).join('  '), POLICIES[2]!)
    }
    for (const text of ['D E 8 9  3 7 0 4  0 0 4 4  0 5 3 2  0 1 3 0  0 0  i s  t h e  a c c o u n t .', 'P a y  4 1 1 1  1 1 1 1  1 1 1 1  1 1 1 1  n o w .', 'I  a m  a  b  c .  a n a @ e x a m p l e . o r g  h a s  i t .']) for (const policy of POLICIES) await everyCut(text, policy)
  }, 60_000)

  test('one value of every kind and country in a narrow column', async () => {
    for (const [i, { text }] of numberSamples(new Maker(randomFrom(48)), 1).entries()) {
      await everyCut(`Dear customer, thank you for the letter.\n\n${text} Thank you.`.split('\n').map(brokenAt(16 + (i * 7) % 25)).join('\n'), POLICIES[2]!)
    }
  }, 60_000)

  test(`${STREAMS} made-up answers, with values beside each other and in each other`, async () => {
    const make = new Maker(randomFrom(Number(process.env.SEED ?? 1984)))
    const texts = testSet().map(({ text }) => text)
    const between = ['Pay to', 'and', 'the', '\n', ' ', ' ', '  ', '   ', 'P a y  t o  A n a  ', 'D E 8 9  3 7 ', ', ', '. ', '|', ';', '\t', '\r\n> ', 'in 2024', 'is 20', '4 1 1 1', '12', '3.5', '-', '/', '+49', '(', ')', 'born', 'geboren am', 'May', '出生', '1990年5月1日', '在北京', '😀', '\u200b', '\u00a0', '&nbsp;', '&#160;', '\\n', '\\u00a0', '\\textcolor{red}', 'Project', 'Falcon', 'Falkenhorst', 'Cafe\u0301', 'Noir', 'K-1234', '56', 'Order 1234', 'AB', '北京 项目', '秘密', '项', 'thanks', '[source 1]', '[', ']', 'Bearer', 'sk-ant-', '-----BEGIN PRIVATE KEY-----', '-----END PRIVATE KEY-----', 'Passport;Name', 'IP', '192.168.', '10.0.0.1', 'IBAN', 'DE', 'tel', '手机']
    const value = () => make.pick([
      () => make.cardWritten(), () => make.card().replace(/(.)/g, '$1 ').trim(), () => make.iban(), () => make.iban().replace(/(.{4})/g, '$1 ').trim(), () => `K-${make.digits(6)}`,
      () => `${make.int(100, 899)}-${make.int(10, 99)}-${make.int(1000, 9999)}`, () => `+49 30 ${make.digits(7)}`, () => `0${make.digits(3)} ${make.digits(6)}`, () => `ana.${make.digits(2)}@example.org`,
      () => `12 March 19${make.digits(2)}`, () => `sk-ant-${make.chars(40)}`, () => `eyJ${make.chars(12)}.eyJ${make.chars(20)}.${make.chars(24)}`, () => make.digits(make.int(1, 9)),
    ])()
    const mixed = () => Array.from({ length: make.int(2, 8) }, () => (make.random() < 0.5 ? value() : make.pick(between)) + (make.random() < 0.6 ? ' ' : '')).join('')
    for (let n = 0; n < STREAMS; n++) {
      const text = make.random() < 0.3 ? make.pick(texts).slice(0, 400) : mixed()
      await everyCut(make.random() < 0.3 ? text.split('\n').map(brokenAt(make.int(14, 60))).join('\n') : text, POLICIES[n % POLICIES.length]!)
    }
  }, 20_000 + STREAMS * 200)
})

describe('what a person may read', () => {
  const answered = { kind: 'answer', ended: 'finished', message: { role: 'assistant', text: '{"subjects": []}', toolCalls: [] }, usage: null, costUsd: '0', model: null, tries: [] } as unknown as ModelAnswer
  function withTopic(stored: object) {
    const policy = parseContentPolicy(stored)
    let asked = 0
    const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => policy, outside: [topicCheck({ models: { call: async () => (asked++, answered) } })] })
    return { checks, asked: () => asked }
  }
  const LAW = { name: 'Law', about: 'Advice about a lawsuit.' }

  test('kinds that the area shows to people stay in an answer, and go to no system', async () => {
    const { checks } = withTopic({ shownToPeople: ['email'], places: { to_system: { email: 'hide', phone: 'refuse' } } })
    const at = { areaId: 'finance', caseId: 'chat-1', place: 'to_system', value: `ada@example.org, ${CARD}` } as const
    expect((await checks.check({ ...at, forPerson: true })).value).toBe('ada@example.org, [card 1 kfzqt]')
    expect((await checks.check(at)).value).toBe('[email 1 kfzqt], [card 1 kfzqt]')
    // the last word can still become `mailbox (at) example.org`
    expect(await checks.settledTo!(AT, 'ada@example.org writes ')).toBe(16)
    // what is refused is refused also in an answer
    expect(await checks.check({ ...at, value: 'Call +49 30 1234567', forPerson: true })).toMatchObject({ verdict: 'refuse', value: 'Call [phone 1 kfzqt]' })
  })

  test('nothing before the end, where the area hides names from people too', async () => {
    const names = { places: { to_system: { name: 'hide' } } }
    expect(await withTopic({ ...names, shownToPeople: [] }).checks.settledTo!(AT, 'Hello all ')).toBeNull()
    expect(await withTopic({ ...names, shownToPeople: ['name'] }).checks.settledTo!(AT, 'Hello all ')).toBe(10)
  })

  test('nothing before the end, where a topic can take all of it back', async () => {
    const refuses = { topics: [{ ...LAW, then: 'refuse' }] }
    expect(await withTopic(refuses).checks.settledTo!(AT, 'Hello all ')).toBeNull()
    expect(await withTopic({ topics: [{ ...LAW, then: 'refuse', places: ['input'] }] }).checks.settledTo!(AT, 'Hello all ')).toBe(10)
    expect(await withTopic({ topics: [{ ...LAW, then: 'note' }], outsideCheckFails: 'refuse' }).checks.settledTo!(AT, 'Hello all ')).toBeNull()
    expect(await withTopic({ topics: [{ ...LAW, then: 'approval' }] }).checks.settledTo!(AT, 'Hello all ')).toBe(10)
  })

  test('nothing before the end, where a rule in words can stop the answer or let a person decide (GRD-4)', async () => {
    const own = (severity: string, more: object = {}) => ({ judged: { own: [{ name: 'Discounts', rule: 'Nobody names a discount.', severity }], ...more } })
    const readTo = (stored: object): Promise<number | null> => {
      const { models, requests } = scriptedJudge({})
      const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => parseContentPolicy(stored), outside: [judgedCheck({ models })] })
      return checks.settledTo!(AT, 'Hello all ').then((to) => (expect(requests).toHaveLength(0), to))
    }
    for (const severity of ['critical', 'high']) expect([severity, await readTo(own(severity, { away: 'go_on' }))]).toEqual([severity, null])
    // a warning takes nothing back. But where a person decides while the model is away, nobody reads what they have not seen
    expect(await readTo(own('medium', { away: 'go_on' }))).toBe(10)
    expect(await readTo(own('medium'))).toBeNull()
    expect(await readTo({ ...own('medium', { away: 'go_on' }), severity: { then: { medium: 'refuse' } } })).toBeNull()
    expect(await readTo(own('critical', { places: ['input'] }))).toBe(10)
  })

  test('no model is asked about a beginning, and once about the whole answer', async () => {
    const { checks, asked } = withTopic({ topics: [{ ...LAW, then: 'note' }] })
    const at = { areaId: 'finance', caseId: 'chat-1', place: 'to_system', value: 'Hello all', forPerson: true } as const
    await checks.check({ ...at, isBeginning: true })
    expect(asked()).toBe(0)
    await checks.check(at)
    expect(asked()).toBe(1)
  })
})

describe('kinds that are found by choice (GRD-7)', () => {
  const by = (...kinds: ContentShape[]): ContentPolicy => parseContentPolicy({ shownToPeople: [], places: { to_system: Object.fromEntries(kinds.map((kind) => [kind, 'hide'])) } })

  test.each(['time', 'age', 'link'] as const)('%s: cut at every place, nothing shows that is hidden in the end', async (kind) => {
    for (const { text } of chosenTexts().filter((one, i) => one.kind === kind && i % 5 === 0)) await everyCut(`${text} And so on.`, by(kind))
  }, 60_000)

  test('numbers of devices, and those of the countries that came with them', async () => {
    const kinds = by('device_number', 'tax_id', 'national_id', 'health_id', 'passport', 'driving_licence')
    for (const { text } of numberSamples(new Maker(randomFrom(7)), 1, MORE_FORMS)) await everyCut(`${text} And so on.`, kinds)
  }, 60_000)

  test('a time that goes on in words waits for the last of them', async () => {
    expect(await reader(by('time')).shown('Come at half past ')).toBe('')
    expect(await reader(by('time')).shown('Come to our office in the town, where many people work each day, at half past ten and ')).toStartWith('Come to our office in the town')
  })

  test('nothing before the end where days are hidden or moved: one that a model has worked out is known when the answer is whole', async () => {
    const at = async (policy: ContentPolicy) => createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => policy }).settledTo!(AT, 'Hello all ')
    expect(await at(by('date'))).toBeNull()
    expect(await at(parseContentPolicy({ places: { to_model: { date: 'hide' } }, hiddenAs: { date: 'moved' } }))).toBeNull()
    // the sign of a hidden day says nothing, so nobody works another one out
    expect(await at(parseContentPolicy({ places: { to_model: { date: 'hide' } } }))).toBe(10)
  })
})

describe('a pattern whose text goes on', () => {
  test.each<[RegExp, string, number]>([
    [/abc/, 'xa', 1], [/abc/, 'xab', 1], [/abc/, 'xabd ', 5], [/abc/, 'xabc', 1], [/abc/, 'xabc ', 5],
    [/a{3}b/, 'aa', 0], [/a{3}b/, 'aac ', 4], [/(?:ab|cd)+e/, 'zabc', 1], [/a(?=b{2})b+c/, 'ab', 0], [/a(?!b)./, 'ab', 0], [/(?<=x)yz/, 'xy', 1], [/(?<=x)yz/, 'ay ', 3],
    [/(?<first>a)-\k<first>b/, 'a-', 0], [/( ?)1\1 2/, ' 1', 0], [/[\]a]b/u, ']', 0], [/\p{Lu}\d/u, 'É', 0], [/\u{1F600}!/u, '😀', 0], [/x$/, 'x', 0], [/\bcat\b/i, 'the CA', 4],
  ])('%s in "%s"', (pattern, text, wanted) => {
    expect(openAt(unfinished(pattern), text, 0)).toBe(wanted)
  })

  test('where a pattern says that no try is worth it, a try finds nothing', () => {
    const patterns = [...Object.values(WIDE_SHAPES).flat(), ...SECRET_PATTERNS, ...MORE_PATTERNS.map(({ pattern }) => pattern)].map(unfinished)
    const make = new Maker(randomFrom(Number(process.env.SEED ?? 1984)))
    const values = [
      ...numberSamples(make, 1).map(({ text }) => text), ...testSet().slice(0, 200).map(({ text }) => text.slice(0, 60)), CARD, IBAN, 'ana at example dot org', 'ana [at] example.org', 'ana.12@example.org', `sk-ant-${make.chars(40)}`,
      'Bearer eyJhbGciOi.eyJzdWIi', 'half past ten', 'twenty-first of May', '1990年3月12日', '10:30 pm', 'her age, 42', 'in May 2020', '192.168.0.1', 'tel=%2B4930123', '😀', '\u0301', '\u00a0', '\u3000', '\n', '| ', '**', '-', '/', ',',
    ]
    let found = 0
    for (let n = 0; n < 400; n++) {
      const text = Array.from({ length: make.int(1, 6) }, () => make.pick(values).slice(0, make.int(1, 60)) + make.pick(['', ' ', ' ', '\n', ', '])).join('').toWellFormed()
      for (const pattern of patterns) {
        const at = openAt(pattern, text, 0)
        if (at < text.length) found++
        expect(at, `${pattern.whole.source} in ${JSON.stringify(text)}`).toBe(openAt({ whole: pattern.whole, start: null, isInWord: false }, text, 0))
      }
    }
    expect(found).toBeGreaterThan(1_000)
  }, 60_000)
})

test('a long answer is looked at in some milliseconds, whatever stands in it', async () => {
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => POLICIES[2]! })
  for (const part of ['The invoice 2024-118 from 12 March has 14 lines. ', '-eyJ1', '\\', '4 ', '4111 ', 'Bearer a', 'a@', 'born in a ', 'a|b;', '1,2\n', '-----BEGIN PRIVATE KEY-----\n', '生日1990年', '\u0301', '+49 ', 'aa://a:', '1:2:', '😀', '[source 1']) {
    const text = part.repeat(Math.ceil(20_000 / part.length))
    const began = performance.now()
    for (let less = 0; less < 5; less++) await checks.settledTo!(AT, text.slice(0, text.length - less))
    expect((performance.now() - began) / 5, part).toBeLessThan(150)
  }
}, 60_000)
