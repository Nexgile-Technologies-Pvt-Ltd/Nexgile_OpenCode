/** GRD-7: how much of each kind is found that an area asks for by its name, and what is taken for one by mistake. `bun test chosen` prints the table of the guide. */
import { describe, expect, test } from 'bun:test'
import type { ContentShape } from '../../contracts/index.ts'
import { askedWith, findInText } from '../find.ts'
import { CONTENT_CHECK_LIMITS, DEFAULT_CONTENT_POLICY, limitsOf, parseContentPolicy } from '../policy.ts'
import { type Chosen, type ChosenLanguage, chosenTexts } from './chosen-texts.ts'

const BEFORE = /^(?:\p{L}+, (?:den )?|aged |at the age of |turned |in her |im Alter von |mit )?/u
const found = (kind: ContentShape, text: string): string[] => findInText(text, new Set([kind])).filter((hit) => hit.kind === kind).map(({ start, end }) => text.slice(start, end))

test('200 texts of each kind in two languages: at least 95 % are found, and less than 2 % of what looks like one is taken for it', () => {
  const rows = new Map<string, { kind: Chosen; language: ChosenLanguage; there: number; found: number; none: number; wrong: number }>()
  const missed: string[] = []
  const wrong: string[] = []
  for (const { kind, language, text, value } of chosenTexts()) {
    const row = rows.get(`${kind} ${language}`) ?? { kind, language, there: 0, found: 0, none: 0, wrong: 0 }
    rows.set(`${kind} ${language}`, row)
    const hits = findInText(text, new Set([kind])).filter((hit) => hit.kind === kind)
    if (value === null) {
      row.none++
      if (hits.length > 0) row.wrong++, wrong.push(`${kind}: ${text}`)
      continue
    }
    row.there++
    const signs = [...text.slice(value.start, value.end).matchAll(/[\p{L}\p{N}]/gu)].map((one) => value.start + one.index)
    // a weekday says nothing, and `aged` stays, so that an agent still knows what the sign is
    const from = value.start + BEFORE.exec(text.slice(value.start, value.end))![0].length
    const isThere = signs.filter((at) => at >= from).every((at) => hits.some((hit) => hit.start <= at && at < hit.end))
    if (isThere) row.found++
    else missed.push(`${kind}: ${text}`)
  }
  console.log([...rows.values()].map((row) => `${row.kind} ${row.language}: ${row.found} of ${row.there} found, ${row.wrong} of ${row.none} wrongly`).join('\n'))
  if (process.env.SHOW) console.log(missed.join('\n'), '\n--\n', wrong.join('\n'))
  for (const { kind, language, ...row } of rows.values()) {
    expect([kind, language, row.found / row.there >= 0.95 ? 'enough' : missed.filter((one) => one.startsWith(kind)).slice(0, 5)]).toEqual([kind, language, 'enough'])
    expect([kind, language, row.wrong / row.none < 0.02 ? 'few' : wrong.filter((one) => one.startsWith(kind)).slice(0, 5)]).toEqual([kind, language, 'few'])
  }
})

describe('what a text says decides', () => {
  const cases: ReadonlyArray<readonly [text: string, kind: ContentShape, values: readonly string[]]> = [
    ['May Reed called in May.', 'date', ['May']],
    ['Theresa May said it may 3 times.', 'date', []],
    ['I spoke to May 4 times.', 'date', []],
    ['May came on 3 May.', 'date', ['3 May']],
    ['Due 04/05/2026 and 25/12/2026.', 'date', ['04/05/2026', '25/12/2026']],
    ['in three weeks, in drei Wochen, next Friday, KW 18, Q2 2026, Easter Monday, 2026', 'date', []],
    ['Version 10.0.0.1, release 4.12.7, section 3.4', 'date', []],
    ['from 3 to 10 May 2026, 3.–10. Mai 2026', 'date', ['3 to 10 May 2026', '3.–10. Mai 2026']],
    ['Sie kommt am 1.5. und 2.5. vorbei.', 'date', ['1.5.', '2.5.']],
    ['Le 3 mai 2026 à 14h30, das war am 4. Mai um 9 Uhr, on May 5th at 3 pm.', 'date', ['3 mai 2026', '4. Mai', 'May 5th']],
    ['Le 3 mai 2026 à 14h30, das war am 4. Mai um 9 Uhr, on May 5th at 3 pm.', 'time', ['14h30', '9 Uhr', '3 pm']],
    ['التاريخ ٣ مايو ٢٠٢٦ الساعة ١٤:٣٠', 'date', ['٣ مايو ٢٠٢٦']],
    ['التاريخ ٣ مايو ٢٠٢٦ الساعة ١٤:٣٠', 'time', ['١٤:٣٠']],
    ['Date: ٢٠٢٦-٠٥-٠٣', 'date', ['٢٠٢٦-٠٥-٠٣']],
    ['2026年5月3日 14:30', 'date', ['2026年5月3日']],
    ['{"created_at":"2026-05-03T14:30:00Z","age":42}', 'date', ['2026-05-03']],
    ['{"created_at":"2026-05-03T14:30:00Z","age":42}', 'time', ['14:30:00Z']],
    ['{"created_at":"2026-05-03T14:30:00Z","age":42}', 'age', ['42']],
    ['| Name | Date | Time | Age |\n| --- | --- | --- | --- |\n| Kim | 3/5 | 0915 | 42 |', 'date', ['3/5']],
    ['| Name | Date | Time | Age |\n| --- | --- | --- | --- |\n| Kim | 3/5 | 0915 | 42 |', 'time', ['0915']],
    ['| Name | Date | Time | Age |\n| --- | --- | --- | --- |\n| Kim | 3/5 | 0915 | 42 |', 'age', ['42']],
    ['See (https://shop.example/u/kim) or [here](https://shop.example/u/ada).', 'link', ['https://shop.example/u/kim', 'https://shop.example/u/ada']],
    ['It ends on the 31st day of December, 2031, every 2nd day of the week.', 'date', ['31st day of December, 2031']],
    ['What is your age? 24', 'age', ['24']],
    ['Ada\'s age, 70, says much. Tell us your age, 3 hobbies and a colour.', 'age', ['70']],
    ['The IMEI is 35-492083-492328-7, the order 35-492083-492328-7.', 'device_number', ['35-492083-492328-7']],
  ]
  test.each(cases)('%s: %s', (text, kind, values) => {
    expect(found(kind, text)).toEqual([...values])
  })
})

describe('of a link, the part that names a person', () => {
  const parts = (text: string): string[] => findInText(text, askedWith(['link'], { onlyPersonInLinks: true })).map(({ start, end }) => text.slice(start, end))
  test.each([
    ['See https://shop.example/u/kim.', ['kim']],
    ['https://shop.example/users/ada.reed/orders?page=2', ['ada.reed']],
    ['https://shop.example/u/kim?mail=kim%40post.example&page=2', ['kim', 'kim%40post.example']],
    ['https://network.example/in/kim-reed-42/', ['kim-reed-42']],
    ['https://shop.example/', []],
    ['https://shop.example/orders/4711', []],
  ])('%s', (text, wanted) => {
    expect(parts(text)).toEqual(wanted)
  })
})

test('an area reads how much is missed of towns, regions, organisations and jobs when it asks for one of them, and not before', () => {
  const others = CONTENT_CHECK_LIMITS.filter((limit) => limit !== 'places')
  expect(limitsOf(DEFAULT_CONTENT_POLICY)).toEqual(others)
  expect(limitsOf(parseContentPolicy({ places: { input: { date: 'hide', link: 'hide', name: 'hide' } } }))).toEqual(others)
  for (const kind of ['town', 'country', 'region', 'organisation', 'job']) expect(limitsOf(parseContentPolicy({ places: { from_outside: { [kind]: 'note' } } }))).toEqual([...CONTENT_CHECK_LIMITS])
})
