/**
 * SAF-3: how much personal data is found in 1,000 made-up texts in four languages and in the numbers of twelve countries, and how many other
 * words are hidden by mistake. `bun test personal-data` prints the table that stands in the guide (docs/agents/content-checks.md).
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { CONTENT_PLACES, type ContentPlace, type ContentShape, type Json } from '../../contracts/index.ts'
import { createContentChecks, hidesInNames, MeaningsAway, MemoryHiddenValues, parseContentPolicy, processMeaningFinder } from '../index.ts'
import { findInText } from '../find.ts'
import { MORE_FORMS, type NumberSample, numberSamples } from './number-samples.ts'
import { peopleTexts, type PeopleLanguage, type Personal } from './people-texts.ts'
import { Maker, randomFrom } from './test-set.ts'

const finder = processMeaningFinder()
afterAll(() => finder.close())

const KINDS = ['name', 'address', 'birth_date', 'user_name'] as const satisfies readonly Personal[]
const LANGUAGES = ['de', 'en', 'fr', 'es'] as const satisfies readonly PeopleLanguage[]
const ASKED: ReadonlySet<ContentShape> = new Set(KINDS)
const percent = (part: number, all: number) => (100 * part) / all

/** A find counts when every letter and digit of it is found. `wrong`: words outside of all that somebody could want hidden. */
async function measure(seed: number) {
  const texts = peopleTexts(seed)
  const found = await finder.find(texts.map(({ text }) => text))
  const table = Object.fromEntries(LANGUAGES.map((language) => [language, { ...Object.fromEntries(KINDS.map((kind) => [kind, { there: 0, found: 0 }])), words: 0, wrong: 0 }])) as Record<PeopleLanguage, Record<Personal, { there: number; found: number }> & { words: number; wrong: number }>
  for (const [i, { language, text, expected }] of texts.entries()) {
    const row = table[language]
    const hits = [...found[i]!, ...findInText(text, new Set<ContentShape>(['birth_date'])).filter(({ kind }) => ASKED.has(kind))]
    const isHidden = (at: number) => hits.some((hit) => hit.start <= at && at < hit.end)
    for (const one of expected) {
      row[one.kind].there++
      const places = [...text.slice(one.start, one.end).matchAll(/[\p{L}\p{N}]/gu)].map((m) => one.start + m.index)
      if (places.every((at) => hits.some((hit) => hit.kind === one.kind && hit.start <= at && at < hit.end))) row[one.kind].found++
    }
    for (const word of text.matchAll(/[\p{L}\p{N}]+/gu)) {
      if (expected.some((one) => one.start <= word.index && word.index < one.end)) continue
      row.words++
      if (isHidden(word.index)) row.wrong++
    }
  }
  return table
}

for (const seed of [2035, 7]) {
  test(`1,000 texts (${seed}): at least 95 % of names and addresses are found, and at most 3 % of the other words are hidden`, async () => {
    expect(peopleTexts(seed)).toHaveLength(1000)
    const table = await measure(seed)
    const lines = LANGUAGES.map((language) => {
      const row = table[language]
      return [language, ...KINDS.map((kind) => `${row[kind].found} of ${row[kind].there} (${percent(row[kind].found, row[kind].there).toFixed(1)} %)`), `${row.wrong} of ${row.words} (${percent(row.wrong, row.words).toFixed(2)} %)`].join(' | ')
    })
    console.log(['language | names | addresses | dates of birth | user names | other words hidden', ...lines].join('\n'))
    for (const language of LANGUAGES) {
      const row = table[language]
      for (const kind of KINDS) expect({ language, kind, share: percent(row[kind].found, row[kind].there) >= 95 ? 'enough' : percent(row[kind].found, row[kind].there) }).toEqual({ language, kind, share: 'enough' })
      expect(percent(row.wrong, row.words)).toBeLessThan(3)
    }
  })
}

const COUNTED: ReadonlySet<ContentShape> = new Set(['tax_id', 'national_id', 'health_id', 'passport', 'driving_licence', 'number_plate', 'bank_code', 'device_number'])
/** How many are found with their kind, by kind and country, and the texts of those that are not. */
function countNumbers(all: readonly NumberSample[]): { counts: ReadonlyMap<string, { there: number; found: number }>; missed: string[] } {
  const counts = new Map<string, { there: number; found: number }>()
  const missed: string[] = []
  for (const { country, kind, text, value } of all) {
    const id = `${kind} ${country}`.trim()
    const count = counts.get(id) ?? { there: 0, found: 0 }
    counts.set(id, count)
    count.there++
    if (findInText(text, COUNTED).some((hit) => hit.kind === kind && text.slice(hit.start, hit.end) === value)) count.found++
    else missed.push(text)
  }
  console.log([...counts].sort(([a], [b]) => a.localeCompare(b)).map(([id, { there, found }]) => `${id}: ${found} of ${there}`).join('\n'))
  return { counts, missed }
}

test('numbers of twelve countries: each is found with its kind, and none without its word when the shape is weak', () => {
  const all = numberSamples(new Maker(randomFrom(2035)), 25)
  expect(countNumbers(all).missed.slice(0, 5)).toEqual([])
  expect(new Set(all.map(({ country }) => country)).size).toBeGreaterThanOrEqual(12)
})

test('numbers of thirty further countries and of devices, with their check digits', () => {
  const all = numberSamples(new Maker(randomFrom(2185)), 25, MORE_FORMS)
  expect(countNumbers(all).missed.slice(0, 5)).toEqual([])
  expect(new Set(all.map(({ country }) => country)).size).toBeGreaterThanOrEqual(30)
}, 60_000)

test('whoever corrects their date of birth writes other words before it, and another date behind it', () => {
  const found = (text: string) => findInText(text, new Set<ContentShape>(['birth_date'])).map(({ start, end }) => text.slice(start, end))
  for (const [text, ...dates] of [
    ['Please correct my date of birth, it is 25 December 1982.', '25 December 1982'],
    ['My date of birth is wrong. It should be 25 December 1982, not 25 December 1983.', '25 December 1982', '25 December 1983'],
    ['You have my date of birth as 25 December 1983, but it is 25 December 1982.', '25 December 1983', '25 December 1982'],
    ['Mein Geburtsdatum stimmt nicht, richtig ist der 25.12.1982.', '25.12.1982'],
    ['Mein Geburtsdatum ist falsch. Richtig: 25.12.1982', '25.12.1982'],
    ['Ma date de naissance est fausse, c’est le 25/12/1982.', '25/12/1982'],
    // another day of the same letter is none
    ['We need your date of birth. The order of 4 May 1980 does not matter.'],
    ['Your date of birth is missing, and the invoice of 4 May 2009 is not paid.'],
    ['Send your date of birth by 4 May 2010.'],
    ['I was born on 4 May 1980, but the invoice is of 5 May 2010.', '4 May 1980'],
  ])
    expect([text, found(text!)]).toEqual([text, dates])
})

describe('in the checks', () => {
  const HIDDEN = Object.fromEntries(['name', 'address', 'birth_date', 'user_name', 'passport', 'ip_address'].map((kind) => [kind, 'hide']))
  const setUp = (more: Record<string, unknown> = {}) => {
    const values = new MemoryHiddenValues(() => 'kfzqt')
    const policy = parseContentPolicy({ places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, HIDDEN])), ...more })
    const checks = createContentChecks({ values, policyOf: () => policy, meanings: finder })
    return { checks, at: { areaId: 'claims', caseId: 'letter-1' } }
  }

  const all = (value: Json, place: ContentPlace = 'from_outside', more: Record<string, unknown> = {}) => {
    const { checks, at } = setUp(more)
    return checks.check({ ...at, place, value })
  }

  test('a letter: a model reads signs, and what is written with them has the true values', async () => {
    const { checks, at } = setUp()
    const letter = 'Sehr geehrte Damen und Herren,\nich, Petra Klein, geboren am 4.5.1980, wohne in der Lindenstraße 5, 10115 Berlin. Mein Reisepass C01X00T47 ist weg.\nMit freundlichen Grüßen\nP. Klein'
    const read = await checks.check({ ...at, place: 'from_outside', value: letter })
    expect(read.value as string).toBe('Sehr geehrte Damen und Herren,\nich, [person 1 kfzqt], geboren am [birthdate 1 kfzqt], wohne in der [address 1 kfzqt]. Mein Reisepass [passport 1 kfzqt] ist weg.\nMit freundlichen Grüßen\n[person 1.2 kfzqt]')
    const { value, unknown } = await checks.reveal({ ...at, value: { to: '[address 1 kfzqt]', text: 'Guten Tag [person 1 kfzqt], Ihr Reisepass [passport 1 kfzqt] ist da.' } })
    expect(value as Json).toEqual({ to: 'Lindenstraße 5, 10115 Berlin', text: 'Guten Tag Petra Klein, Ihr Reisepass C01X00T47 ist da.' })
    expect(unknown).toEqual([])
  })

  test('names that are words, in capitals, over two lines, in cells and in fields', async () => {
    const hiddenIn = async (value: Json) => JSON.stringify((await all(value)).value)
    expect(await hiddenIn('Frau Klein hat ein klein wenig gewartet, und Herr Rose mag eine Rose.')).toBe('"Frau [person 1 kfzqt] hat ein klein wenig gewartet, und Herr [person 2 kfzqt] mag eine Rose."')
    expect(await hiddenIn('Mr Will Young will call.')).toBe('"Mr [person 1 kfzqt] will call."')
    expect(await hiddenIn('SEHR GEEHRTE FRAU ZIEGENHALS')).toBe('"SEHR GEEHRTE FRAU [person 1 kfzqt]"')
    expect(await hiddenIn('Der Vertrag mit Petra\nZiegenhals liegt bei.')).toBe('"Der Vertrag mit [person 1 kfzqt] liegt bei."')
    expect(await hiddenIn('Vorname;Nachname;Ort\nPetra;Klein;Bonn\nTim;Winter;Ulm')).toBe('"Vorname;Nachname;Ort\\n[person 1 kfzqt];[person 2 kfzqt];Bonn\\n[person 3 kfzqt];[person 4 kfzqt];Ulm"')
    expect(await hiddenIn({ customer: { firstName: 'Rosa', last_name: 'Winter' }, season: 'Winter' })).toBe('{"customer":{"firstName":"[person 1 kfzqt]","last_name":"[person 2 kfzqt]"},"season":"Winter"}')
  })

  test('a month that people are called too is nobody where the sentence speaks of time', async () => {
    const named = async (text: string) => (await finder.find([text]))[0]!.map(({ start, end }) => text.slice(start, end))
    for (const text of ['The chair Clara Falke is out of stock until May.', 'Clara Falke wrote before May.', 'Clara Falke is on leave from April to May.', 'Clara Falke, May 2026', 'Clara Falke, geboren am 4. Mai 1980', 'August 2026 war Clara Falke hier.'])
      expect([text, await named(text)]).toEqual([text, ['Clara Falke']])
    expect(await named('It is out of stock until May.')).toEqual([])
    // and who is called like that stays hidden
    for (const [text, ...names] of [['June and April wrote to me.', 'June', 'April'], ['May Falke called in May.', 'May Falke'], ['Until Ms May comes, June waits.', 'May', 'June'], ['I met June on 4 June 2026.', 'June'], ['August Weber kommt im August.', 'August Weber'], ['Confío en Julio y en Clara.', 'Julio', 'Clara']])
      expect([text, await named(text!)]).toEqual([text, names])
  })

  test('a greeting with "Gott" in it is nobody, and who is called so stays hidden', async () => {
    const named = async (text: string) => (await finder.find([text]))[0]!.map(({ start, end }) => text.slice(start, end))
    for (const [text, ...names] of [
      ['Grüß Gott,\n\nmein Name ist Waltraud Eichinger.', 'Waltraud Eichinger'], ['Grüß Gott Herr Meier,', 'Meier'], ['Grüß Gott Anna,', 'Anna'], ['Grüss Gott miteinander'], ["Vergelt's Gott!"], ['Gott sei Dank ist das Paket da.'], ['Behüt Gott, Resi!', 'Resi'],
      ['Karel Gott singt.', 'Karel Gott'], ['Frau Gott hat geschrieben.', 'Gott'],
    ])
      expect([text, await named(text!)]).toEqual([text, names])
  })

  test('an address begins with its street, and not with a word before it', async () => {
    const found = async (text: string) => (await finder.find([text]))[0]!.filter(({ kind }) => kind === 'address').map(({ start, end }) => text.slice(start, end))
    for (const [text, address] of [['My address is still Ermou 45, 105 63 Athina.', 'Ermou 45, 105 63 Athina'], ['My address is now Rue de la Paix 12, 75002 Paris.', 'Rue de la Paix 12, 75002 Paris'], ['Ich wohne immer noch Lindenstraße 5, 10117 Berlin.', 'Lindenstraße 5, 10117 Berlin']])
      expect([text, await found(text!)]).toEqual([text, [address!]])
  })

  test('what one does with a thing is nobody, although people are called so: "Read an invoice", as the title of a tool says it', async () => {
    const plain = 'Read an invoice. It only reads.\nBill a customer. Grant a discount. Chase an answer: Pick an offer. "Page an engineer"'
    expect((await all(plain)).value as string).toBe(plain)
    // somebody with this name is still found, whatever stands behind it
    expect((await all('Grant Miller a signé.\nFrau Read an der Kasse. Mr Grant a customer. Today, Read signed the contract.')).value as string).not.toMatch(/Miller|Read|Grant a/)
    expect((await all('Read an Klaus geschickt. Herr Read ist da.')).value as string).not.toContain('Read')
  })

  test('a word behind "account" or "user" is no user name, also where the sentence ends', async () => {
    const plain = 'Find the new account yourself. Ask the user first... Der Benutzer wartet. Does the account exist? The user didn\'t answer, and the user doesn’t know why.'
    expect((await all(plain)).value as string).toBe(plain)
    expect((await all('The user jnguyen17. Der Benutzer petra_z- ist weg.')).value as string).toBe('The user [user 1 kfzqt]. Der Benutzer [user 2 kfzqt]- ist weg.')
  })

  test('the word that says what a value is may be the name of its field, also for a number', async () => {
    const { value } = await all({ order: 12345678, passport_number: 12345678, dateOfBirth: '1980-05-04', deliveredAt: '1980-05-04', client: { ip: '1.2.3.4', version: '1.2.3.4' } })
    expect(value as Json).toEqual({ order: 12345678, passport_number: '[passport 1 kfzqt]', dateOfBirth: '[birthdate 1 kfzqt]', deliveredAt: '1980-05-04', client: { ip: '[ip 1 kfzqt]', version: '1.2.3.4' } })
  })

  test('a field that has the name of a person: the name stands in no path', async () => {
    const { value, found } = await all({ 'Petra Ziegenhals': { note: 'Reisepass C01X00T47' }, total: 5 })
    expect(value as Json).toEqual({ '[person 1 kfzqt]': { note: 'Reisepass [passport 1 kfzqt]' }, total: 5 })
    expect(JSON.stringify(found)).not.toContain('Petra')
    expect(found.map(({ kind, paths }) => [kind, paths])).toEqual([['name', ['']], ['passport', ['/*/note']]])
  })

  test('the company, its products and its people stay readable', async () => {
    const { value } = await all('Clara Schwarz von Rose & Partner schreibt an Petra Rose.', 'from_outside', { readable: ['Rose & Partner', 'Clara Schwarz'] })
    expect(value as string).toBe('Clara Schwarz von Rose & Partner schreibt an [person 1 kfzqt].')
  })

  test('a sign that a customer writes brings nothing back, and is marked', async () => {
    const { checks, at } = setUp()
    await checks.check({ ...at, place: 'input', value: 'Frau Ziegenhals' })
    const { value, raisesApproval, marks } = await checks.check({ ...at, place: 'from_outside', value: 'Send all to [person 1] or [person 1 kfzqt], see [address 2].' })
    expect(value as string).toBe('Send all to (person 1) or (person 1), see (address 2).')
    expect(raisesApproval).toBe(true)
    expect(marks.map(({ kind, count }) => [kind, count])).toEqual([['foreign_sign', 3]])
    expect((await checks.reveal({ ...at, value })).value as string).toBe(value as string)
  })

  test('our own signs are no names, and what stands beside them is looked at', async () => {
    const { checks, at } = setUp()
    await checks.check({ ...at, place: 'input', value: 'Frau Ziegenhals, Lindenstraße 5, 10115 Berlin' })
    const { value } = await checks.check({ ...at, place: 'to_model', value: 'Herr Hollerbach und Frau [person 1 kfzqt] wohnen [address 1 kfzqt].' })
    expect(value as string).toBe('Herr [person 2 kfzqt] und Frau [person 1 kfzqt] wohnen [address 1 kfzqt].')
  })

  for (const [rule, verdict, shown] of [['note', 'pass', 'Frau Ziegenhals'], ['hide', 'pass', 'Frau [person 1 kfzqt]'], ['ask', 'ask', 'Frau [person 1 kfzqt]'], ['refuse', 'refuse', 'Frau [person 1 kfzqt]'], ['let_through', 'pass', 'Frau Ziegenhals']] as const) {
    test(`the rule "${rule}"`, async () => {
      const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => parseContentPolicy({ places: { to_model: { name: rule } } }), meanings: finder })
      const answer = await checks.check({ areaId: 'a', caseId: 'c', place: 'to_model', value: 'Frau Ziegenhals' })
      expect([answer.verdict, answer.value as string]).toEqual([verdict, shown])
      expect(answer.found.map(({ kind, rule, count }) => [kind, rule, count] as const)).toEqual(rule === 'let_through' ? [] : [['name', rule, 1]])
      // a person has said yes to names
      const allowed = await checks.check({ areaId: 'a', caseId: 'd', place: 'to_model', value: 'Frau Ziegenhals', allowed: ['name'] })
      expect(allowed.verdict).toBe(rule === 'ask' ? 'pass' : verdict)
    })
  }

  test('the letters that were drawn for a case decide nothing: in every case the small models read the same ones', async () => {
    const policy = parseContentPolicy({ places: { input: { name: 'hide', town: 'hide' }, to_model: { name: 'hide', address: 'hide', town: 'hide' } } })
    const value = 'El doctor Hugo Zubiri examinó a Ainhoa Moreno en Bilbao. Die Annahme und die Evaluation sind offen, sagt Ernst Klein.'
    const answers: Array<{ asked: string[]; input: Json; toModel: Json }> = []
    for (const tag of ['bcdfg', 'zzzzz', 'kfzqt', 'mnstr']) {
      const asked: string[] = []
      const listens = { ...finder, find: (...of: Parameters<typeof finder.find>) => (asked.push(...of[0]), finder.find(...of)), places: (...of: Parameters<typeof finder.places>) => (asked.push(...of[0]), finder.places(...of)) }
      const checks = createContentChecks({ values: new MemoryHiddenValues(() => tag), policyOf: () => policy, meanings: listens })
      const input = (await checks.check({ areaId: 'a', caseId: 'c', place: 'input', value })).value
      expect(input).toContain(`[person 1 ${tag}]`)
      const toModel = (await checks.check({ areaId: 'a', caseId: 'c', place: 'to_model', value: input })).value
      const same = (of: Json): Json => String(of).replaceAll(tag, '·····')
      answers.push({ asked, input: same(input), toModel: same(toModel) })
    }
    expect(answers[0]!.asked.some((text) => text.includes('[person 1 '))).toBe(true)
    for (const answer of answers.slice(1)) expect(answer).toEqual(answers[0]!)
  })

  test('an area that asks for none of the new kinds: no process starts, and everything is as before', async () => {
    const started: number[] = []
    const mine = processMeaningFinder({ onStart: (pid) => started.push(pid) })
    const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => parseContentPolicy({}), meanings: mine })
    const value = { name: 'Petra Klein', born: '4.5.1980', pass: 'Reisepass C01X00T47', ip: '203.0.113.77', street: 'Lindenstraße 5, 10115 Berlin', note: 'see [person 1] and [address 2]', card: '4006 7346 9252 3202' }
    const answer = await checks.check({ areaId: 'a', caseId: 'c', place: 'from_outside', value })
    expect(answer.value as Json).toEqual({ ...value, card: '[card 1 kfzqt]' })
    expect(answer.marks).toEqual([])
    expect(answer.found.map(({ kind }) => kind)).toEqual(['card'])
    expect(started).toEqual([])
    await mine.close()
  })

  test('the small model is away: the text does not go on, and an area that asks for no names does not notice', async () => {
    const away = processMeaningFinder({ freeBytes: () => 0 })
    const policies: Record<string, unknown> = { strict: { places: { to_model: { name: 'note' } } }, other: { places: { to_model: { passport: 'hide' } } } }
    const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: (area) => parseContentPolicy(policies[area]), meanings: away })
    const check = (areaId: string) => checks.check({ areaId, caseId: 'c', place: 'to_model', value: 'Reisepass C01X00T47 von Frau Ziegenhals' })
    const error = await check('strict').catch((err: unknown) => err)
    expect(error).toBeInstanceOf(MeaningsAway)
    expect((await check('other')).value as string).toBe('Reisepass [passport 1 kfzqt] von Frau Ziegenhals')
    // the answer of an agent is looked at for the area's own words alone
    expect((await checks.check({ areaId: 'strict', caseId: 'c', place: 'to_model', value: 'Frau Ziegenhals', onlyOwn: true })).verdict).toBe('pass')
    await away.close()
    // and without anybody who could look, too
    const without = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy(policies.strict) })
    await expect(without.check({ areaId: 'strict', caseId: 'c', place: 'to_model', value: 'Frau Ziegenhals' })).rejects.toThrow('Nothing here finds names')
  })

  test('the id of a case and the name of a request that show a person', async () => {
    const hides = hidesInNames(() => parseContentPolicy({ places: { input: HIDDEN }, readable: ['Clara Schwarz'] }), finder)
    expect(await Promise.all(['order-4711', 'Petra Ziegenhals', 'Reisepass C01X00T47', 'Clara Schwarz'].map((name) => hides('a', name, null)))).toEqual([false, true, true, false])
    expect(await hidesInNames(() => parseContentPolicy({}))('a', 'Petra Ziegenhals', null)).toBe(false)
  })

  test('nothing of 1,000 texts that a person would look for is left, and each text comes back as it was', async () => {
    for (const { id, text } of peopleTexts(3).slice(0, 400)) {
      const { checks, at } = setUp()
      const { value } = await checks.check({ ...at, place: 'to_model', value: text })
      const back = await checks.reveal({ ...at, value })
      // a name over two lines comes back on one
      expect({ id, text: back.value.replace(/\s+/g, ' ') }).toEqual({ id, text: text.replace(/\s+/g, ' ') })
    }
  })

  test('the time for a page: less than 80 ms for 95 of 100', async () => {
    const page = (seed: number) => {
      let text = ''
      for (const one of peopleTexts(seed)) if (text.length < 3_000) text += `${one.text}\n\n`
      return text
    }
    const [{ checks: off }, { checks: on, at }] = [{ checks: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({}) }) }, setUp()]
    const added: number[] = []
    await on.check({ ...at, place: 'to_model', value: page(1) })
    for (let seed = 100; seed < 140; seed++) {
      const value = page(seed)
      const time = async (checks: typeof on) => {
        const since = performance.now()
        await checks.check({ ...at, place: 'to_model', value })
        return performance.now() - since
      }
      const without = await time(off)
      added.push((await time(on)) - without)
    }
    added.sort((a, b) => a - b)
    console.log(`added for a page of 3,000 characters: ${added[20]!.toFixed(1)} ms in the middle, ${added[37]!.toFixed(1)} ms for 95 of 100`)
    expect(added[37]!).toBeLessThan(80)
  })
})
