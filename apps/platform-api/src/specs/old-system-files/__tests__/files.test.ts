/**
 * OLD-7: the four files of a publication from made-up data: the same rules in each of them, texts that files stumble over, the same
 * bytes for the same content, and what is different from the publication before.
 */
import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { strFromU8, unzipSync } from 'fflate'
import { z } from 'zod'
import { inMakerFolder, runMaker } from '../../../doc-files/run-maker.ts'
import { translator } from '../../doc-files/words.ts'
import { changesSince, checkOf, countChanges, ordered, snapshotOf } from '../compare.ts'
import { columnName, writeExcel } from '../excel.ts'
import { dataSchema, OldSystemData, type DataRule } from '../form.ts'
import { html, pagesOf } from '../pages.ts'
import { RULES, volumesOf } from '../pdf.ts'
import { workbookOf } from '../sheets.ts'
import { headLines, languageOf, slugOf } from '../words.ts'
import { readExcel } from './read-excel.ts'
import { content, data, difference, HARD_TEXTS, rule, uid } from './world.ts'

const t = translator()
const excel = (d: OldSystemData) => writeExcel(workbookOf(d, t))
const pages = (d: OldSystemData) => new Map(Object.entries(unzipSync(pagesOf(d, t))).map(([name, bytes]) => [name, strFromU8(bytes)]))
/** What a browser shows of a page. */
const shown = (page: string) => page.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]*>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')
/** What a workbook can hold of a text: lines end with one sign, a formula is none any more, and signs that XML does not know are gone. */
const inCell = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('\r\n', '\n').replace(/\u0007|\ud83d(?![\udc00-\udfff])/g, '')

describe('the data', () => {
  test('has the form that is described, and the description refuses another one', () => {
    const d = data(300)
    expect(OldSystemData.parse(JSON.parse(JSON.stringify(d)))).toEqual(d)
    const described = z.fromJSONSchema(dataSchema() as Parameters<typeof z.fromJSONSchema>[0])
    expect(described.safeParse(JSON.parse(JSON.stringify(d))).success).toBe(true)
    for (const other of [{ ...d, check: 'none' }, { ...d, more: 1 }, { ...d, version: 2 }, { ...d, rules: [{ ...d.rules[0]!, state: 'sure' }] }, { ...d, counts: undefined }]) expect(described.safeParse(JSON.parse(JSON.stringify(other))).success).toBe(false)
  })

  test('the description and the example in docs/specs are those of today', async () => {
    const doc = (name: string) => Bun.file(new URL(`../../../../../../docs/specs/publish-old-system.${name}.json`, import.meta.url)).json()
    expect(await doc('schema')).toEqual(JSON.parse(JSON.stringify(dataSchema())))
    const d = OldSystemData.parse(await doc('example'))
    const { check, madeAt: _, ...rest } = d
    expect(checkOf(rest)).toBe(check)
    // what it refers to is in it, and its numbers are right
    for (const r of d.rules) expect([d.areas.some((a) => a.id === r.area), r.differences.every((n) => d.differences[n - 1]!.rule === r.id)]).toEqual([true, true])
    expect(d.areas.map((a) => a.rules)).toEqual(d.areas.map((a) => d.rules.filter((r) => r.area === a.id).length))
    expect([d.counts.rules, d.counts.states.confirmed, d.counts.differences]).toEqual([d.rules.length, d.rules.filter((r) => r.confirmed).length, d.differences.length])
  })

  test('the number is that of the content: whoever has the file computes it again', () => {
    const { check, madeAt: _, ...rest } = JSON.parse(JSON.stringify(data(40))) as OldSystemData
    expect(new Bun.CryptoHasher('sha256').update(ordered(rest)).digest('hex')).toBe(check)
    // whenever it is made, and in whatever order its members come
    expect(data(40, {}, '2027-01-01T00:00:00.000Z').check).toBe(check)
    expect(checkOf(Object.fromEntries(Object.entries(content(40)).toReversed()) as ReturnType<typeof content>)).toBe(check)
    // one sign of one rule is another content
    const other = content(40)
    other.rules[7]!.text += '.'
    expect(checkOf(other)).not.toBe(check)
  })

  test('JSON in order: names sorted by their signs, no spaces, what is undefined is not there', () => {
    expect(ordered({ b: [1, { z: null, a: 'ä"\n' }], a: true, B: undefined })).toBe('{"a":true,"b":[1,{"a":"ä\\"\\n","z":null}]}')
  })
})

describe('Excel', () => {
  test('has every rule with its words, in the order of the data, and the same number', () => {
    const d = data(300)
    const book = readExcel(excel(d))
    expect([...book.keys()]).toEqual(['Overview', 'Rules', 'Areas', 'Differences from the handbook', 'Sample', 'Evidence'])
    const [head, ...rules] = book.get('Rules')!
    expect(Object.values(head!)).toContain('Rule')
    const column = (title: string) => Object.entries(head!).find(([, v]) => v === title)![0]
    expect(rules).toHaveLength(300)
    expect(rules.map((r) => r[column('Rule')])).toEqual(d.rules.map((r) => inCell(r.text)))
    expect(rules.map((r) => r[column('ID')] ?? '')).toEqual(d.rules.map((r) => r.ref ?? ''))
    expect(book.get('Overview')!.some((r) => String(r.B).startsWith(d.check))).toBe(true)
    expect(book.get('Areas')!.slice(1).map((r) => r.C)).toEqual(d.areas.map((a) => a.rules))
    expect(book.get('Differences from the handbook')).toHaveLength(d.differences.length + 1)
    expect(book.get('Evidence')).toHaveLength(d.rules.reduce((sum, r) => sum + r.code.length, 0) + 1)
    expect(book.get('Sample')!.slice(1).map((r) => r.F ?? '')).toEqual(['', "'@Not after 14 days."])
  })

  test('nothing in it is a formula, and texts from right to left, with breaks or 5,000 signs come whole', () => {
    const d = data(HARD_TEXTS.length)
    const files = unzipSync(excel(d))
    const all = Object.values(files).map((f) => strFromU8(f)).join('')
    expect(all).not.toContain('<f>')
    expect(all).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/)
    const texts = readExcel(excel(d)).get('Rules')!.slice(1).map((r) => r.D)
    expect(texts).toEqual(HARD_TEXTS.map(inCell))
    expect(texts[0]).toBe("'=SUM(A1:A9) is the premium of the year.")
    expect(texts[3]).toContain('_x0041_')
    expect(String(texts[5])).toHaveLength(HARD_TEXTS[5].length)
  })

  test('a text longer than a cell ends with a sentence that says so', () => {
    const long = 'word '.repeat(8_000)
    const book = readExcel(writeExcel({ title: 'x', at: new Date(0), goesOn: '(goes on in the data)', sheets: [{ name: 'One', columns: [{ title: 'Text', width: 10 }], rows: [[long], ['short']] }] }))
    const [, first, second] = book.get('One')!
    expect(String(first!.A)).toHaveLength(32_767)
    expect(String(first!.A)).toEndWith(' (goes on in the data)')
    expect(second!.A).toBe('short')
  })

  test('a time is one that Excel can count with, yes and no are that, and what is empty has no cell', () => {
    const sheet = { name: 'One', columns: ['A', 'B', 'C', 'D', 'E', 'F'].map((title) => ({ title, width: 10 })), rows: [[new Date('2026-12-01T10:00:00.000Z'), true, false, 0, null, '']] }
    const xml = strFromU8(unzipSync(writeExcel({ title: 'x', at: new Date(0), goesOn: '', sheets: [sheet] }))['xl/worksheets/sheet1.xml']!)
    // 46,357 days after the last one of 1899, and ten hours
    expect(xml).toContain('<row r="2"><c r="A2" s="3"><v>46357.416666667</v></c><c r="B2" s="1" t="b"><v>1</v></c><c r="C2" s="1" t="b"><v>0</v></c><c r="D2" s="1"><v>0</v></c></row>')
  })

  test('a table can be filtered, and its head stays while somebody scrolls; the overview has no head', () => {
    const files = unzipSync(excel(data(12)))
    const [overview, rules] = [1, 2].map((i) => strFromU8(files[`xl/worksheets/sheet${i}.xml`]!)) as [string, string]
    expect(rules).toContain('<autoFilter ref="A1:V13"/>')
    expect(rules).toContain('state="frozen"')
    expect(rules).toContain('<dimension ref="A1:V13"/>')
    expect(overview).not.toMatch(/autoFilter|frozen/)
    expect(overview).toContain('<sheetData><row r="1"><c r="A1" s="4"')
  })

  test('on paper a table is one page wide and has its head row on each page; a wider one has its first column too', () => {
    const table = (name: string, widths: number[]) => ({ name, columns: widths.map((width) => ({ title: 'N', width })), rows: [widths.map(() => 1)] })
    const words = { name: 'Words', columns: [{ title: null, width: 5 }], rows: [['a']] }
    const hidden = { ...table('Form', [200, 100, 50]), columns: [{ title: 'A', width: 200 }, { title: 'B', width: 100 }, { title: 'C', width: 50, isHidden: true }] }
    const files = unzipSync(writeExcel({ title: 'x', at: new Date(0), goesOn: '', sheets: [words, table("Ben's & mine", [5]), table('Rules', [200, 101]), hidden] }))
    expect(strFromU8(files['xl/workbook.xml']!)).toEndWith(
      `</sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="1">'Ben''s &amp; mine'!$1:$1</definedName><definedName name="_xlnm.Print_Titles" localSheetId="2">'Rules'!$A:$A,'Rules'!$1:$1</definedName><definedName name="_xlnm.Print_Titles" localSheetId="3">'Form'!$1:$1</definedName></definedNames></workbook>`,
    )
    expect([1, 2, 3, 4].map((n) => strFromU8(files[`xl/worksheets/sheet${n}.xml`]!).includes('<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension'))).toEqual([true, true, false, true])
    // an empty list of names would make Excel repair the file
    expect(strFromU8(unzipSync(writeExcel({ title: 'x', at: new Date(0), goesOn: '', sheets: [words] }))['xl/workbook.xml']!)).not.toContain('definedName')
  })

  test('columns after Z', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA'])
  })

  test('more rows than a sheet has go on in the next one', () => {
    const rows = Array.from({ length: 1_048_576 }, (_, i) => [i])
    const files = unzipSync(writeExcel({ title: 'x', at: new Date(0), goesOn: '', sheets: [{ name: 'Many', columns: [{ title: 'N', width: 5 }], rows }] }))
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('<sheet name="Many 2"')
    expect(strFromU8(files['xl/worksheets/sheet1.xml']!)).toContain('<dimension ref="A1:A1048576"/>')
    expect(strFromU8(files['xl/worksheets/sheet2.xml']!)).toContain('<row r="2"><c r="A2" s="1"><v>1048575</v></c></row></sheetData>')
  }, 60_000)

  // where LibreOffice is installed, and in cloud-ci's unit job, which installs it (OFFICE_TESTS=required)
  const office = Bun.which('soffice')
  test.skipIf(!office && process.env.OFFICE_TESTS !== 'required')('LibreOffice opens it, and has every sheet with every text', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'old-system-office-'))
    try {
      const d = data(60)
      await Bun.write(join(folder, 'made.xlsx'), excel(d))
      // every sheet to a file of its own: "made-Rules.csv"
      const child = Bun.spawn([office ?? 'soffice', `-env:UserInstallation=${pathToFileURL(join(folder, 'profile'))}`, '--headless', '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1', '--outdir', folder, join(folder, 'made.xlsx')], { stdout: 'ignore', stderr: 'ignore' })
      expect(await child.exited).toBe(0)
      const sheet = (name: string) => Bun.file(join(folder, `made-${name}.csv`)).text()
      const rules = await sheet('Rules')
      for (const r of d.rules) for (const text of [r.id, inCell(r.text).replaceAll('"', '""')]) expect(rules).toContain(text)
      expect(await sheet('Overview')).toContain(d.check)
      // when a rule was confirmed, as a time and not as a number of days
      expect(rules).toContain(',2026-12-01 10:00:00,')
      for (const area of d.areas) expect(await sheet('Areas')).toContain(area.title)
      for (const name of ['Differences from the handbook', 'Sample', 'Evidence']) expect((await sheet(name)).length).toBeGreaterThan(20)
      // a formula would show its result, or an error
      expect(rules).not.toMatch(/#(?:NAME|VALUE|REF|DIV)|Err:\d/)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }, 60_000)

  test('10,000 rules in good time and below 20 MB', () => {
    const d = data(10_000)
    const start = performance.now()
    const bytes = excel(d)
    expect(performance.now() - start).toBeLessThan(20_000)
    expect(bytes.byteLength).toBeLessThan(20_000_000)
    expect(readExcel(bytes).get('Rules')).toHaveLength(10_001)
  }, 60_000)
})

describe('pages', () => {
  test('one for each area with its rules, and each link leads to something', () => {
    const d = data(300)
    const site = pages(d)
    expect([...site.keys()].toSorted()).toEqual(['areas/1-area-1.html', 'areas/2-area-2.html', 'areas/3-area-3.html', 'areas/4-area-4.html', 'areas/5-area-5.html', 'differences.html', 'index.html', 'sample.html'])
    for (const r of d.rules) {
      const page = site.get(`areas/${d.areas.findIndex((a) => a.id === r.area) + 1}-${d.areas.find((a) => a.id === r.area)!.name}.html`)!
      expect(page).toContain(`<article id="${r.id}">`)
      expect(shown(page)).toContain(shown(html(r.text)))
    }
    for (const [name, page] of site) {
      const folder = new URL(`https://site.test/${name}`)
      for (const [, href] of page.matchAll(/ href="([^"]*)"/g)) {
        const to = new URL(href!, folder)
        if (to.host === 'github.com') continue
        const target = site.get(to.pathname.slice(1))
        expect([name, href, target !== undefined]).toEqual([name, href, true])
        if (to.hash) expect([name, href, target!.includes(`id="${to.hash.slice(1)}"`)]).toEqual([name, href, true])
      }
      expect(page).toContain(d.check)
    }
  })

  test('are in a folder in the order of the areas, also when there are ten and more', () => {
    const d = data(1_400)
    const areas = [...pages(d).keys()].filter((name) => name.startsWith('areas/'))
    expect(areas.toSorted()).toEqual(d.areas.map((a, i) => `areas/${String(i + 1).padStart(2, '0')}-${a.name}.html`))
  })

  test('hold no script and load nothing; an address that is none is no link', () => {
    const d = data(5)
    d.rules[1]!.code[0]!.url = 'javascript:alert(1)'
    d.areas[0]!.title = '<img src=x onerror=alert(1)>'
    const site = pages(d)
    for (const [, page] of site) {
      expect(page).not.toMatch(/<script|<img|<link|<iframe|javascript:|@import|url\(/i)
      expect(page).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`)
    }
    expect([...site.values()].join('')).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;')
  })

  test('texts say in which language they are, where most are not in English', () => {
    const german = content(12)
    for (const r of german.rules) r.text = 'Wenn der Beitrag mehr als vierzehn Tage zu spät kommt, dann wird der Vertrag gemahnt und es entsteht eine Gebühr.'
    const d = data(12, { rules: german.rules })
    expect(languageOf(d)).toBe('de-DE')
    expect(pages(d).get('areas/1-area-1.html')).toContain('<span lang="de-DE" dir="auto" class="said">Wenn der Beitrag')
    expect(pages(data(60)).get('areas/1-area-1.html')).toContain('<span dir="auto" class="said">')
  })

  test('areas with the same name, or a name without letters, have pages of their own', () => {
    const d = data(4, { areas: [0, 1, 2].map((i) => ({ id: uid(2, i), name: i === 2 ? '保険料' : 'fees', title: 'Fees', version: 1, rules: 1, confirmed: 0, differences: 0 })), rules: [0, 1, 2].map((i) => rule(i, uid(2, i))), differences: [] })
    expect([...pages(d).keys()].filter((p) => p.startsWith('areas/'))).toEqual(['areas/1-fees.html', 'areas/2-fees.html', 'areas/3.html'])
  })

  test('the name of a file has only signs that every computer takes, and no hyphen at its ends', () => {
    expect(['Prämien & Straße', '  ../../etc/passwd ', 'Policy administration (2009)', '保険料', '', 'CON', `${'a'.repeat(59)} b`].map(slugOf)).toEqual(['pramien-strasse', 'etc-passwd', 'policy-administration-2009', '', '', 'con', 'a'.repeat(59)])
  })
})

describe('what each file says first', () => {
  const lines = (d: OldSystemData) => Object.fromEntries(headLines(d, t).map((l) => [l.label, l.text]))

  test('how sure, how that was found, from which code, how much is left out', () => {
    const d = data(1_000)
    d.counts.leftOut = 1
    expect(lines(d)).toMatchObject({
      Rules: 'All 1,000 rules of the system',
      'Confirmed by people': '200 of 1,000 are confirmed',
      'How sure is it?': '94% of the business rules are right, and the true share is between 88% and 98%.',
      'Differences from the handbook': '100',
      'Read from the code': expect.stringContaining('acme/policies at '),
      'Check number': expect.stringContaining(d.check),
    })
    expect(Object.values(lines(d)).join(' ')).toContain('1 passage')
    d.counts.leftOut = 2_345
    expect(Object.values(lines(d)).join(' ')).toContain('2,345 passages')
  })

  test('without a sample it says so, and never a number', () => {
    const d = data(10, { sample: null })
    expect(lines(d)['How sure is it?']).not.toMatch(/\d/)
    expect(lines(d)['How that was found']).toBeUndefined()
    const open = data(10)
    open.sample!.figure = null
    expect(lines(open)['How sure is it?']).toBe(lines(d)['How sure is it?'])
    expect(lines(open)['How that was found']).toContain('too few to say')
  })

  test('when every rule was graded there is no range, and nothing of a hundred times', () => {
    const d = data(2)
    d.sample!.figure = { share: 0.5, from: 0.5, to: 0.5 }
    expect(lines(d)).toMatchObject({
      'How sure is it?': '50% of the business rules are right. Every one of them was graded.',
      'How that was found': 'Experts graded each of the 2 business rules, in an order that chance made on 2026-12-10. Seed of the draw: a-seed',
    })
    expect(lines(data(2))['How that was found']).toContain('about 95 times')
  })

  test('one of something is one', () => {
    const d = data(1, { sample: null })
    d.repositories[0]!.commits[0]!.places = 1
    expect(lines(d)).toMatchObject({ Rules: 'The only rule of the system', 'Read from the code': expect.stringMatching(/ \(1 place\)$/) })
  })

  test('a part of the system says of how many, and names its first areas', () => {
    const d = data(700)
    d.counts.all = 8_420
    d.choice = { rules: 'confirmed', areas: d.areas.map((a) => a.id) }
    expect(lines(d)).toMatchObject({ Rules: '700 of the 8,420 rules of the system', 'What is in it': 'Only the rules that people confirmed, in 10 areas: Area 1 & co, Area 2 & co, Area 3 & co, Area 4 & co, Area 5 & co, …' })
    expect(lines({ ...d, people: 'named' })).not.toHaveProperty('People')
  })
})

test('a difference of a rule that was reworded after the comparison says so in each file, and no other does', () => {
  const base = data(40)
  const d = { ...base, differences: base.differences.map((x) => (x.number === 2 ? { ...x, today: { ...x.today, text: 'The words that were compared.', changed: true } } : x)) }
  const now = d.rules.find((r) => r.id === d.differences[1]!.rule)!.text
  const SAID = `The rule says now: “${now}” Nobody compared these words.`
  const times = (text: string) => text.split(SAID).length - 1
  expect(times(shown(pages(d).get('differences.html')!))).toBe(1)
  expect(shown(pages(d).get('differences.html')!).replace(/\s+/g, ' ')).toContain(`The words that were compared. Since the comparison ${SAID}`)
  const [head, ...rows] = readExcel(excel(d)).get('Differences from the handbook')!
  const since = Object.entries(head!).find(([, title]) => title === 'Since the comparison')![0]
  expect(rows.map((r) => (since in r ? r[since] : null))).toEqual(d.differences.map((x) => (x.number === 2 ? SAID : null)))
  expect(times(JSON.stringify(volumesOf(d, t).map((v) => v.documents)))).toBe(1)
  expect([times(shown(pages(base).get('differences.html')!)), times(JSON.stringify(volumesOf(base, t)))]).toEqual([0, 0])
  // of a rule that is not in the file nobody can read what it says
  const apart = { ...d, differences: d.differences.map((x) => (x.number === 2 ? { ...x, rule: null } : x)) }
  expect(shown(pages(apart).get('differences.html')!)).toContain('The rule has other words by now, and nobody compared these.')
})

test('a rule that was reworded since its code was read has what it said then and that code in each file, and is not without evidence', () => {
  const base = data(40)
  const of = base.rules.find((r) => r.state === 'without_evidence' && r.ref !== null)!
  const place = { repository: 'acme/policies', path: 'cobol/YEAREND.cbl', from: 40, to: 44, commit: 'c'.repeat(40), url: 'https://github.com/acme/policies/blob/c/cobol/YEAREND.cbl#L40-L44', test: false }
  const reworded: DataRule = { ...of, codeRead: { text: 'The reminder goes out after 14 days.', code: [place] }, sources: [{ kind: 'knowledge', count: 1 }] }
  const d = { ...base, rules: base.rules.map((r) => (r.id === of.id ? reworded : r)) }
  const flat = (text: string) => shown(text).replace(/\s+/g, ' ')
  const page = [...pages(d)].map(([, body]) => flat(body)).find((body) => body.includes('YEAREND.cbl'))!
  expect(page).toContain('State Reworded since its code was read')
  expect(page).toContain('When its code was read, it said The reminder goes out after 14 days. Lines of code read then cobol/YEAREND.cbl:40-44 cccccccccccc')
  expect(page).toContain('Also rests on Knowledge: 1')
  const inPdf = JSON.stringify(volumesOf(d, t).map((v) => v.documents))
  for (const said of ['Reworded since its code was read', 'The reminder goes out after 14 days.', 'cobol/YEAREND.cbl:40-44 (cccccccccccc)']) expect(inPdf).toContain(said)
  const book = readExcel(excel(d))
  const column = (sheet: string, title: string) => Object.entries(book.get(sheet)![0]!).find(([, name]) => name === title)![0]
  const row = book.get('Rules')!.find((r) => r[column('Rules', 'ID')] === of.ref)!
  expect(['State', 'Lines of code', 'When its code was read, it said', 'Lines of code read then'].map((c) => row[column('Rules', c)] ?? '')).toEqual(['Reworded since its code was read', '', 'The reminder goes out after 14 days.', 'cobol/YEAREND.cbl:40-44'])
  // every place stands in the list of evidence, with the words it was read for where they are not those of now
  expect(book.get('Evidence')!.slice(1).filter((r) => column('Evidence', 'When its code was read, it said') in r).map((r) => [r[column('Evidence', 'File')], r[column('Evidence', 'When its code was read, it said')]])).toEqual([['cobol/YEAREND.cbl', 'The reminder goes out after 14 days.']])
  // what the others rest on is counted as each rule says it
  const lines = (of: OldSystemData) => Object.fromEntries(headLines(of, t).map((l) => [l.label, l.text]))
  expect(lines(d)['What the others rest on']).toBe('Read in the code: 8, Concluded by the agent: 8, Seen on a screen: 8, Reworded since its code was read: 1, Without evidence: 7')
  expect(lines(base)['What the others rest on']).toBe('Read in the code: 8, Concluded by the agent: 8, Seen on a screen: 8, Without evidence: 8')
  // a rule whose code nobody kept the words for says at least that
  const unknown = { ...d, rules: d.rules.map((r) => (r.id === of.id ? { ...reworded, codeRead: { text: null, code: [place] } } : r)) }
  const only = [...pages(unknown)].map(([, body]) => flat(body)).find((body) => body.includes('YEAREND.cbl'))!
  expect(only).toContain('Lines of code read then cobol/YEAREND.cbl:40-44')
  expect(only).not.toContain('it said')
})

describe('PDF', () => {
  test('one file up to so many rules, volumes beyond, and each rule once', () => {
    const d = data(2_500)
    const [one, ...more] = volumesOf(d, t)
    expect(more).toEqual([])
    expect(one!.job.items.map((i) => i.title)).toEqual(['Overview', ...d.areas.map((a) => a.title), 'Differences from the handbook'])
    expect(one!.job.head.subtitles).toEqual(['POL', '2026-12-28 14:05 UTC'])
    const large = data(RULES * 2 + 10)
    const volumes = volumesOf(large, t)
    // two and a bit of rules, and the differences
    expect(volumes).toHaveLength(4)
    expect(volumes.map((v) => v.job.head.subtitles![1])).toEqual([1, 2, 3, 4].map((n) => `Volume ${n} of 4`))
    const all = volumes.map((v) => JSON.stringify(v.documents)).join('')
    expect([...all.matchAll(/"(REQ-POL-\d+) "/g)].map((m) => m[1]!)).toEqual(large.rules.flatMap((r) => r.ref ?? []))
    expect(volumes.every((v) => v.job.items[0]!.title === 'Overview')).toBe(true)
  })

  test('the differences count too: as many rules as one file holds, and one with them goes on in a second file', () => {
    expect(volumesOf(data(RULES, { differences: [] }), t)).toHaveLength(1)
    const titles = (volume: ReturnType<typeof volumesOf>[number]) => volume.job.items.map((i) => i.title)
    const several = volumesOf(data(RULES), t)
    expect(several).toHaveLength(2)
    expect(titles(several[0]!)).not.toContain('Differences from the handbook')
    expect(titles(several[1]!)).toEqual(['Overview', 'Differences from the handbook'])
  })

  test('is made, and twice the same', async () => {
    const d = data(60)
    const make = () =>
      inMakerFolder(async (folder) => {
        const { job, documents } = volumesOf(d, t)[0]!
        await Bun.write(`${folder}/job.json`, JSON.stringify(job))
        for (const [file, document] of Object.entries(documents)) await Bun.write(`${folder}/${file}`, JSON.stringify(document))
        expect(await runMaker(folder, 'make')).toMatchObject({ ok: { comments: 0 } })
        return Bun.file(`${folder}/out`).bytes()
      })
    const first = await make()
    expect(strFromU8(first.subarray(0, 5))).toBe('%PDF-')
    expect(Bun.hash(await make())).toBe(Bun.hash(first))
  }, 60_000)
})

test('the same content gives the same bytes, in every form, and another time only where it is said', () => {
  const [a, b] = [data(200), data(200)]
  expect(excel(a)).toEqual(excel(b))
  expect(pagesOf(a, t)).toEqual(pagesOf(b, t))
  expect(JSON.stringify(volumesOf(a, t))).toBe(JSON.stringify(volumesOf(b, t)))
  const later = data(200, {}, '2027-02-03T04:05:00.000Z')
  expect(excel(later)).not.toEqual(excel(a))
})

describe('what is different from the publication before', () => {
  const states = (rows: Array<[id: string, textKey: string, state: string, anywhere?: string]>) => snapshotOf(new Map(rows.map(([id, textKey, state, anywhere = state]) => [id, { textKey, state, anywhere }])))

  test('new, other words, another state, gone; the words count before the state', () => {
    const before = states([['a', 'one', 'read'], ['b', 'two', 'read'], ['c', 'three', 'read'], ['d', 'four', 'read'], ['e', 'five', 'read']])
    const now = states([['e', 'five', 'read'], ['n', 'new', 'read'], ['a', 'other', 'confirmed'], ['b', 'two', 'confirmed']])
    const changes = changesSince(before, now)
    expect(changes).toEqual([{ id: 'n', change: 'new' }, { id: 'a', change: 'words' }, { id: 'b', change: 'state' }, { id: 'c', change: 'gone' }, { id: 'd', change: 'gone' }])
    expect(countChanges(changes)).toEqual({ new: 1, words: 1, state: 1, gone: 2 })
    expect(changesSince(now, now)).toEqual([])
  })

  test('code that moved into another file is the same code; a publication from before that was known has its files only', () => {
    const before = states([['a', 'one', 'read in a.cbl', 'read'], ['b', 'two', 'read in a.cbl', 'read']])
    const now = states([['a', 'one', 'read in b.cbl', 'read'], ['b', 'two', 'confirmed in b.cbl', 'confirmed']])
    expect(changesSince(before, now)).toEqual([{ id: 'b', change: 'state' }])
    const old = before.map(([id, words, state]) => [id, words, state] as const)
    expect(changesSince(old, before)).toEqual([])
    expect(changesSince(old, now)).toEqual([{ id: 'a', change: 'state' }, { id: 'b', change: 'state' }])
  })
})

test('a difference whose handbook is left out says that, and none of its words', () => {
  const d = data(20)
  d.differences = [difference(1, d.rules[0]!, { leftOut: true, handbook: [] }), difference(2, null)]
  const all = [...pages(d).values()].join('') + JSON.stringify([...readExcel(excel(d))]) + JSON.stringify(volumesOf(d, t)[0]!.documents)
  expect(all.split('Left out')).not.toHaveLength(1)
  expect(all).toContain('=30 days')
})
