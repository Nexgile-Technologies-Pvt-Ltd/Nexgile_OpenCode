/** REG-2: fingerprints of texts, names of versions, and the groups they make. */
import { describe, expect, test } from 'bun:test'
import { chunkMarkdown } from '../../chunker.ts'
import { notionColumns, rowText } from '../../connectors/notion-values.ts'
import { writeThread } from '../../threads/render.ts'
import { agreementOf, BANDS, fingerprintOf, HASHES, piecesOf } from '../fingerprint.ts'
import { groupsOf, isNearCopy, LEAST_PERCENT, SAME_TEXT_PERCENT, type SimilarPair } from '../groups.ts'
import { namedWords, namesAlike } from '../names.ts'
import { orderMembers } from '../store.ts'

const ORG = '0195d8a4-6c1e-7a00-8000-00000000000a'
const print = (markdown: string, org = ORG) => fingerprintOf(piecesOf(chunkMarkdown(markdown)), org)
const agreement = (a: string, b: string) => agreementOf(print(a)!.hashes, print(b)!.hashes)

/** `count` words that no other `topic` has, always the same ones. */
const prose = (topic: string, count: number) => Array.from({ length: count }, (_, i) => `${topic}${((i * 7919) % 9973).toString(36)}${(i + 1) % 12 === 0 ? '.' : ''}`).join(' ')

/** The same share as the numbers say, within what 128 numbers can tell. */
const near = (value: number, percent: number, by = 12) => {
  expect(value).toBeGreaterThanOrEqual(percent - by)
  expect(value).toBeLessThanOrEqual(percent + by)
}

describe('the fingerprint of a text', () => {
  test('is 128 numbers and 64 made of them, the same for the same text', () => {
    const one = print(prose('lease', 300))!
    expect(one.hashes).toHaveLength(HASHES)
    expect(one.bands).toHaveLength(BANDS)
    expect([...one.hashes, ...one.bands].every((n) => Number.isInteger(n) && n >= -(2 ** 31) && n < 2 ** 31)).toBe(true)
    expect(print(prose('lease', 300))).toEqual(one)
  })

  test('stays the same from release to release, since stored ones are compared with new ones', () => {
    // when this fails, raise FINGERPRINT_VERSION: every file is then compared again
    const { hashes, bands } = print('The caretaker keeps the keys of all twelve gates in the wooden box beside the northern door, and writes down who takes one and when it comes back.')!
    expect(hashes.slice(0, 4)).toEqual([-2143820684,-2066645469,-1617126483,-2147363379])
    expect(bands.slice(0, 2)).toEqual([1444131612,-106405557])
  })

  test('does not see capitals, punctuation, line ends and the width of letters', () => {
    const text = prose('Harbour', 200)
    expect(agreement(text, `${text.toUpperCase().replaceAll('.', '!\n\n')}`)).toBe(100)
    expect(agreement(text, text.replace(/[a-z]/g, (c) => String.fromCodePoint(c.codePointAt(0)! + 0xfee0)))).toBe(100)
  })

  test('says how much of two texts is the same', () => {
    const common = prose('common', 600)
    near(agreement(`${common}\n\n${prose('left', 200)}`, `${common}\n\n${prose('right', 200)}`), 60)
    near(agreement(`${common}\n\n${prose('left', 20)}`, common), 97)
    expect(agreement(prose('left', 500), prose('right', 500))).toBeLessThan(5)
  })

  test('does not depend on where the text was cut into passages', () => {
    const text = `# Rules\n\n${prose('rules', 1500)}`
    // a new first paragraph moves every cut after it
    near(agreement(text, text.replace('# Rules\n\n', `# Rules\n\n${prose('preface', 40)}\n\n`)), 97, 4)
  })

  test('has none for an empty text and for one of a few words', () => {
    for (const text of ['', '   \n\n', '# Agenda', 'Call the landlord back about the boiler before the end of the week, please.']) expect(print(text)).toBeNull()
    // the same line over and over is not a text either
    expect(print('Yes No Maybe\n\n'.repeat(200))).toBeNull()
  })

  test('leaves out what the service writes itself: rows of one table and short threads of one channel are no copies of each other', () => {
    const columns = notionColumns({ Name: { type: 'title' }, 'Days at most': { type: 'number', number: { format: 'number' } }, 'In the window': { type: 'checkbox' }, 'Kept in the cellar': { type: 'checkbox' } })
    const row = (n: number, body = '') =>
      `${rowText({ page: { properties: { Name: { type: 'title', title: [{ plain_text: `Telescope ${n}` }] }, 'Days at most': { type: 'number', number: n }, 'In the window': { type: 'checkbox', checkbox: true }, 'Kept in the cellar': { type: 'checkbox', checkbox: false } } }, table: 'Telescopes to lend', columns, titleOf: () => null })}${body && `\n\n${body}`}`
    expect(row(1)).toContain('- Days at most: 1')
    expect([print(row(1)), print(row(2))]).toEqual([null, null])
    // what somebody wrote on the page of a row counts
    expect(agreement(row(1, prose('dobson', 80)), row(2, prose('dobson', 80)))).toBeGreaterThan(90)
    expect(agreement(row(1, prose('dobson', 80)), row(2, prose('newton', 80)))).toBeLessThan(10)
    const thread = (words: string) =>
      writeThread({ app: 'Slack', channel: 'telescopes', url: 'https://fabrikam.slack.com/archives/C0000000F/p1798128425000017', cut: false, messages: [{ at: new Date('2026-12-24T16:07:00Z'), by: { key: 'a', name: 'Aiko Tanaka' }, parts: [words] }, { at: new Date('2026-12-24T16:08:00Z'), by: { key: 'j', name: 'Jonas' }, parts: ['Fine.'] }] })!.markdown
    expect(thread('No deposit under 300 euros.')).toContain('Times are UTC.')
    expect([print(thread('No deposit under 300 euros.')), print(thread('Who calls the supplier?'))]).toEqual([null, null])
  })

  test('works for tables, and sees a changed column', () => {
    const table = (year: number) => `| Room | Seats | Floor | Price ${year} |\n| --- | --- | --- | --- |\n${Array.from({ length: 60 }, (_, i) => `| ${prose('room', 60).split(' ')[i]} of the ${prose('wing', 60).split(' ')[i]} wing | ${10 + i} | ${i % 5} | ${(i * year) % 977} |`).join('\n')}`
    expect(agreement(table(2025), table(2025))).toBe(100)
    const changed = agreement(table(2025), table(2026))
    expect(changed).toBeGreaterThan(20)
    expect(changed).toBeLessThan(80)
  })

  test('works in scripts with and without spaces, and a translation is another text', () => {
    const german = 'Der Hausmeister bewahrt die Schlüssel aller zwölf Tore im Holzkasten neben der Nordtür auf und schreibt auf, wer einen nimmt und wann er zurückkommt. Verlorene Schlüssel meldet er noch am selben Tag der Verwaltung.'
    const english = 'The caretaker keeps the keys of all twelve gates in the wooden box beside the northern door, and writes down who takes one and when it comes back. A lost key is reported to the office the same day.'
    const chinese = '管理员把十二扇门的钥匙放在北门旁边的木箱里，并记录谁取走了钥匙以及何时归还。如果钥匙丢失，管理员必须当天报告办公室。'
    const hindi = 'चौकीदार सभी बारह फाटकों की चाबियाँ उत्तरी दरवाज़े के पास लकड़ी के बक्से में रखता है और लिखता है कि कौन चाबी ले गया और वह कब वापस आई।'
    for (const text of [german, english, chinese, hindi]) expect(agreement(text, `${text}\n`)).toBe(100)
    expect(agreement(german, german.replace('zwölf', 'dreizehn'))).toBeGreaterThan(LEAST_PERCENT)
    expect(agreement(chinese, chinese.replace('十二', '十三'))).toBeGreaterThan(SAME_TEXT_PERCENT)
    expect(agreement(german, english)).toBeLessThan(5)
  })

  test('meets that of another file in the index only when the texts agree, and never one of another organisation', () => {
    const meets = (a: { bands: number[] }, b: { bands: number[] }) => a.bands.some((band, i) => band === b.bands[i])
    for (let i = 0; i < 20; i++) {
      const common = prose(`common${i}x`, 400)
      const [a, b] = [`${common}\n\n${prose(`left${i}x`, 200)}`, `${common}\n\n${prose(`right${i}x`, 200)}`]
      expect(meets(print(a)!, print(b)!)).toBe(true)
      expect(print(a)!.bands.some((band) => print(a, ORG.replace('a', 'b'))!.bands.includes(band))).toBe(false)
    }
  })
})

describe('names of versions', () => {
  test('are alike without their dates, numbers and version words', () => {
    for (const [a, b] of [
      ['Expenses 2024 final (2).docx', 'expenses_v3.pdf'],
      ['Reisekosten-Richtlinie Stand 2024-03.docx', 'Kopie von Reisekosten-Richtlinie (neu).docx'],
      ['Security policy - March 2023 - signed.pdf', 'Security Policy.md'],
      ['Preisliste_Q3.xlsx', 'Preisliste_Q4.xlsx'],
    ] as const)
      expect([a, b, namesAlike(a, b)]).toEqual([a, b, true])
  })

  test('are not when another word is left, or none', () => {
    for (const [a, b] of [
      ['Expenses.docx', 'Travel.docx'],
      ['Expenses policy.docx', 'Expenses.docx'],
      ['2024-01.pdf', '2024-02.pdf'],
      ['final v2.docx', 'draft.docx'],
    ] as const)
      expect([a, b, namesAlike(a, b)]).toEqual([a, b, false])
    expect(namedWords('Q3 report (final) 2024.xlsx')).toBe('report')
  })
})

describe('groups', () => {
  const pair = (a: string, b: string, agreement: number): SimilarPair => ({ a: { id: a, name: a }, b: { id: b, name: b }, agreement })

  test('join files from 60 percent, and from 40 when their names are alike', () => {
    expect(isNearCopy(pair('Expenses.docx', 'Travel.docx', 60))).toBe(true)
    expect(isNearCopy(pair('Expenses.docx', 'Travel.docx', 59))).toBe(false)
    expect(isNearCopy(pair('Expenses 2023.docx', 'Expenses 2024.docx', 40))).toBe(true)
    expect(isNearCopy(pair('Expenses 2023.docx', 'Expenses 2024.docx', 39))).toBe(false)
  })

  test('are what the pairs connect, the largest first', () => {
    const groups = groupsOf([pair('x', 'y', 90), pair('a', 'b', 90), pair('c', 'd', 70), pair('b', 'c', 61), pair('y', 'a', 30)])
    expect(groups.map((g) => g.toSorted())).toEqual([['a', 'b', 'c', 'd'], ['x', 'y']])
    expect(groupsOf([])).toEqual([])
  })

  test('a policy of the same template and with the same standard paragraph is in none', () => {
    const legal = 'This policy applies to all staff, contractors and visitors of the company. Questions go to the people team. The policy is reviewed once a year and whenever the law changes. Breaking it may lead to disciplinary steps up to dismissal. Exceptions need the written agreement of a member of the board before they are made.'
    const policy = (topic: string) => `# ${topic} policy\n\n## Purpose\n\n${prose(`${topic}purpose`, 90)}\n\n## Rules\n\n${prose(`${topic}rules`, 260)}\n\n## Scope and responsibilities\n\n${legal}`
    const expenses = policy('expenses')
    const later = expenses.replace('expensesrules1', 'changedrule').concat('\n\nReceipts are kept for ten years.')
    expect(agreement(expenses, later)).toBeGreaterThanOrEqual(SAME_TEXT_PERCENT)
    expect(agreement(expenses, policy('travel'))).toBeLessThan(LEAST_PERCENT)
  })
})

describe('the order of a group', () => {
  const member = (id: string, day: number, replacedBy: string | null = null, replacedOn = 0) => ({
    id,
    projectId: null,
    name: id,
    contentType: 'text/markdown' as const,
    sizeBytes: 1,
    changedAt: new Date(2026, 0, day),
    replacedBy: replacedBy === null ? null : { id: replacedBy, name: replacedBy },
    replacedAt: replacedOn > 0 ? new Date(2026, 5, replacedOn) : null,
  })
  const order = (...members: Array<ReturnType<typeof member>>) => {
    const { files, ...rest } = orderMembers(members)
    return { files: files.map((f) => f.id), ...rest }
  }

  test('is by date, the newest first, while nobody chose', () => {
    expect(order(member('old', 1), member('new', 9), member('mid', 5))).toEqual({ files: ['new', 'mid', 'old'], counting: 3, decidedAt: null })
  })

  test('begins with the one that counts, and ends with those it replaces', () => {
    expect(order(member('new', 9, 'mid', 2), member('mid', 5), member('old', 1, 'mid', 1), member('later', 20))).toEqual({ files: ['mid', 'later', 'new', 'old'], counting: 2, decidedAt: new Date(2026, 5, 2) })
  })

  test('begins with the last one chosen when two groups became one', () => {
    expect(order(member('a', 1), member('a2', 2, 'a', 1), member('b', 3), member('b2', 4, 'b', 7)).files).toEqual(['b', 'a', 'b2', 'a2'])
  })

  test('a file replaced by one outside the group counts for nothing here', () => {
    expect(order(member('a', 1, 'elsewhere', 3), member('b', 3))).toEqual({ files: ['b', 'a'], counting: 1, decidedAt: null })
  })
})
