/**
 * The made-up material of "Specs in full depth" (MSR-1, docs/test-scenarios/depth/README.md): every place that the answer
 * sheet quotes says exactly these words, nothing in the material belongs to a real company or person, the files that are
 * made from others are up to date, and the shop's repository can be built and passes its own tests.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as XLSX from 'xlsx'
import { Answers, ANSWERS_FILE, answersOf, isTrap, problemsOf, readAnswers, withLinesOfToday } from '../specs-depth/answers.ts'
import { LIMITS, limitRows, madeFrom, pageHash, SKETCH } from '../specs-depth/material/files.ts'
import { HISTORY_FILE, MATERIAL_DIR, SHOP_CODE_DIR, type Place } from '../specs-depth/material/places.ts'
import { buildShopRepository, readHistory, shopFiles, shopHistory, statesOf } from '../specs-depth/material/shop-repository.ts'

const answers = readAnswers()
const scratch = mkdtempSync(join(tmpdir(), 'depth-material-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const filesIn = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name))
const material = [...filesIn(MATERIAL_DIR), ...shopFiles().map((f) => join(SHOP_CODE_DIR, f)), HISTORY_FILE]
const texts = material.filter((f) => !/\.(png|xlsx)$/.test(f)).map((file) => ({ file, text: readFileSync(file, 'utf8') }))
/** Where a pattern stands in the material, as `file: words`. */
const found = (pattern: RegExp, allowed: (words: string) => boolean = () => false, among = texts): string[] =>
  among.flatMap(({ file, text }) => [...text.matchAll(pattern)].map((m) => m[0]).filter((words) => !allowed(words)).map((words) => `${file.split('/').slice(-2).join('/')}: ${words}`))

describe('the answer sheet', () => {
  test('every quoted place exists with exactly these words, no number is used twice, and every feature is on the list', () => {
    expect(problemsOf(answers)).toEqual([])
    expect(withLinesOfToday(answers)).toEqual(answers)
  })

  test.each(['invoice', 'shop'] as const)('%s: 20 mistakes of at least 8 kinds, 5 traps, and each feature has one of its own', (product) => {
    const { mistakes, features } = answersOf(product, answers)
    const planted = mistakes.filter((m) => !isTrap(m))
    expect([planted.length, mistakes.length - planted.length]).toEqual([20, 5])
    expect(new Set(planted.map((m) => m.kind)).size).toBeGreaterThanOrEqual(8)
    expect(new Set(planted.map((m) => m.expected))).toEqual(new Set(product === 'invoice' ? ['flag', 'open-question', 'change-everywhere'] : ['flag', 'open-question']))
    expect(new Set(features.map((f) => f.name)).size).toBe(features.length)
  })

  test('some mistakes need a picture, a table of Excel, or three sources together', () => {
    const sources = answers.products.flatMap((p) => p.mistakes.filter((m) => !isTrap(m)).map((m) => m.sources))
    const some = (is: (s: Place) => boolean) => sources.filter((all) => all.some(is)).length
    expect(some((s) => s.file.endsWith('.png'))).toBeGreaterThanOrEqual(3)
    expect(some((s) => s.sheet !== undefined)).toBeGreaterThanOrEqual(3)
    expect(sources.filter((all) => new Set(all.map((s) => s.file)).size >= 3).length).toBeGreaterThanOrEqual(3)
  })

  test('a wrong sheet is refused, and a place that moved or changed is named', () => {
    const changed = (change: (copy: Answers) => void): Answers => {
      const copy = structuredClone(answers)
      change(copy)
      return copy
    }
    const first = (copy: Answers) => copy.products[0]!.mistakes[0]!
    expect(problemsOf(changed((c) => (first(c).sources[0]!.words = 'words that stand nowhere')))).toEqual(['101: brief.md:9 does not say "words that stand nowhere"'])
    expect(problemsOf(changed((c) => (first(c).sources[0]!.line = 1_000)))).toEqual(['101: brief.md:1000 does not exist'])
    expect(problemsOf(changed((c) => (c.products[1]!.mistakes[0]!.number = 101)))).toEqual(['the number 101 is used twice'])
    expect(problemsOf(changed((c) => (first(c).feature = 'src/approve')))).toEqual(['101: there is no feature "src/approve"'])
    expect(problemsOf(changed((c) => (first(c).sources[3]!.time = '09:09')))).toEqual(['101: meeting-10-december.vtt:21 was not said at 09:09'])
    expect(() => Answers.parse(changed((c) => (first(c).expected = 'nothing')))).toThrow('a trap, and only a trap')
    expect(() => Answers.parse(changed((c) => void c.products[0]!.features[0]!.requirements[0]!.cases.pop()))).toThrow('each case applies, or says why not')
    // a line that moved is found again
    expect(withLinesOfToday(changed((c) => (first(c).sources[0]!.line = 1)))).toEqual(answers)
  })
})

/** All but the records of the walks through the product: they are no material, and lead to the issues, the pictures and the videos that they are about. */
const madeUp = texts.filter(({ file }) => !file.startsWith(join(MATERIAL_DIR, 'walks')))

describe('nothing in it is real', () => {
  test('every address ends in .test, or is this machine', () => {
    expect(found(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (a) => a.endsWith('.test'))).toEqual([])
    expect(found(/https?:\/\/[^\s"'`<>)$]+/g, (a) => /^https?:\/\/(localhost|127\.0\.0\.1|[\w.-]+\.test)([:/]|$)/.test(a) || /^https?:\/\/(localhost|[a-z-]+)(:|$)/.test(a), madeUp)).toEqual([])
    expect(texts.length - madeUp.length).toBeGreaterThan(5)
    expect(madeUp.length).toBeGreaterThan(40)
  })

  test('the only long numbers are the published test numbers of cards', () => {
    // the last one is published as a number with a typing mistake
    const published = ['4242424242424242', '4000000000000002', '4000000000000119', '4111111111111111', '4242424242424241']
    expect(found(/\b\d(?:[ -]?\d){12,18}\b/g, (n) => published.includes(n.replaceAll(/\D/g, '')) || /^20\d\d-?\d\d-?\d\d/.test(n))).toEqual([])
    expect(found(/\+\d[\d ()/-]{7,}|(?<!\d )\b0\d{2,4}[ /-]\d{3,}[\d -]*/g)).toEqual([])
  })

  test('no name of a known shop, product, carrier or payment company', () => {
    const known = ['amazon', 'ebay', 'etsy', 'shopify', 'magento', 'woocommerce', 'shopware', 'opencart', 'medusa', 'saleor', 'spree', 'stripe', 'paypal', 'klarna', 'adyen', 'mollie', 'worldpay', 'visa', 'mastercard', 'dhl', 'ups', 'fedex', 'dpd', 'royal mail', 'hermes', 'usps', 'thompson & morgan', 'dobbies', 'sarah raven', 'sap', 'oracle', 'datev', 'coupa', 'tipalti', 'basware', 'concur']
    expect(found(new RegExp(`(?<![\\p{L}\\d-])(?:${known.join('|')})(?![\\p{L}\\d-])`, 'giu'))).toEqual([])
  })
})

describe('what is made from something else', () => {
  test('limits.xlsx says what limits.json says, and sketch.png was made from sketch.html (bun run specs:depth make-files)', () => {
    const book = XLSX.read(readFileSync(LIMITS.workbook))
    expect(Object.fromEntries(book.SheetNames.map((name) => [name, XLSX.utils.sheet_to_json(book.Sheets[name]!, { header: 1, defval: '' })]))).toEqual(limitRows())
    expect(madeFrom(readFileSync(SKETCH.picture))).toBe(pageHash())
  })

  test('the history adds each file once, and what a commit changed is there', () => {
    const history = readHistory()
    expect(history.commits).toHaveLength(60)
    expect(history.commits.flatMap((c) => c.add ?? []).toSorted()).toEqual(shopFiles())
    expect(history.commits.map((c) => c.at)).toEqual(history.commits.map((c) => c.at).toSorted())
    const states = statesOf(history, (file) => readFileSync(join(SHOP_CODE_DIR, file), 'utf8'))
    expect(states.every((s) => s.size > 0)).toBe(true)
  })

  test('the repository is the same each time, holds the files of today, and passes its own tests', () => {
    const [one, two] = ['one', 'two'].map((name) => join(scratch, name))
    expect(buildShopRepository(one!)).toBe(buildShopRepository(two!))
    const count = spawnSync('git', ['rev-list', '--count', 'HEAD'], { cwd: one, encoding: 'utf8' }).stdout.trim()
    expect(count).toBe('60')
    for (const file of shopFiles()) expect(readFileSync(join(one!, file.replace(/\.fixture$/, '')), 'utf8')).toBe(readFileSync(join(SHOP_CODE_DIR, file), 'utf8'))
    const own = spawnSync(process.execPath, ['test', '--timeout', '60000'], { cwd: one, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } })
    expect(own.status, own.stderr.slice(-2_000)).toBe(0)
    expect(own.stderr).toMatch(/\n\s*\d{2,} pass\n\s*0 fail\n/)
  }, 120_000)

  test('its history can be read: each commit with its number, day, author, words and changes', () => {
    const history = shopHistory()
    const dir = join(scratch, 'three')
    buildShopRepository(dir)
    const newest = spawnSync('git', ['log', '-1', '--format=%h, %ad, %an: %s', '--date=format:%Y-%m-%d'], { cwd: dir, encoding: 'utf8' }).stdout.trim()
    expect(history).toContain(`commit ${newest}`)
    expect(history.match(/^commit /gm)).toHaveLength(60)
    expect(history).toContain('changed services/basket/src/limits.ts')
    expect(history).not.toMatch(/@|\.fixture/)
  })

  test('the material stays small', () => {
    const bytes = material.reduce((sum, file) => sum + statSync(file).size, 0)
    expect(bytes).toBeLessThan(3 * 1024 * 1024)
    expect(material).toContain(ANSWERS_FILE)
  })
})
