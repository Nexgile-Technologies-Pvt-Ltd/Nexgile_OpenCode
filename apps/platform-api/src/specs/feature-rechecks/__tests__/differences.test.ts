/** RUL-7: what the code of a feature says differently than before (differences.ts), without files, lines or formats that only moved. */
import { describe, expect, test } from 'bun:test'
import { differencesOf, mayHaveMoved, silentLines, type Differences, type FilePair } from '../differences.ts'

const lines = (text: string) => text.replace(/^\n/, '').replace(/\n\s*$/, '').split('\n')
const pair = (path: string | null, previousPath: string | null, before: string | null, after: string | null): FilePair => ({ path, previousPath, before: before === null ? null : lines(before), after: after === null ? null : lines(after) })
const same = (path: string, before: string, after: string) => pair(path, path, before, after)
/** The changed lines alone, with their file. */
const said = (d: Differences) => d.changed.flatMap((c) => c.hunks.flatMap((h) => h.lines.filter((l) => l[0] !== ' ').map((l) => `${c.path} ${l[0]}${l.slice(1).trim()}`)))

const REFUND = `
import { log } from './log'

export function refund(amount: number, customer: Customer): string {
  const limit = 500
  if (amount > limit) {
    log('a second person has to say yes')
    return 'approval'
  }
  return customer.blocked ? 'refused' : 'paid'
}`
const LATE = `
export function lateFee(days: number): number {
  const freeDays = 14
  return days > freeDays ? (days - freeDays) * 2 : 0
}`

describe('one file', () => {
  test('a changed value is what is left, with the lines around it', () => {
    const d = differencesOf([same('src/refund.ts', REFUND, REFUND.replace('500', '700'))])
    expect(said(d)).toEqual(['src/refund.ts -const limit = 500', 'src/refund.ts +const limit = 700'])
    expect(d.lines).toBe(2)
    const [hunk] = d.changed[0]!.hunks
    expect(hunk!.from).toBe(1)
    expect(hunk!.lines).toContain('   if (amount > limit) {')
    expect(d.changed[0]).toMatchObject({ path: 'src/refund.ts', previousPath: null, removed: false })
  })

  test('imports, comments, empty lines and brackets say nothing', () => {
    const now = REFUND.replace("import { log } from './log'", "import {\n  log,\n  warn,\n} from '../shared/log'\n\n// refunds above the limit wait\n/* and\n * so do\n   others */").replace('  return customer', '\n\n  return customer')
    expect(differencesOf([same('src/refund.ts', REFUND, now)])).toEqual({ changed: [], lines: 0, moved: false })
  })

  test('a comment behind the code of a line says nothing', () => {
    const now = REFUND.replace('500', '500 // since 2024').replace("'approval'", "'approval' /* two people */")
    expect(differencesOf([same('src/refund.ts', REFUND, now)]).changed).toEqual([])
    expect(differencesOf([same('limits.py', 'LIMIT = 5', 'LIMIT = 5  # a day')]).changed).toEqual([])
    expect(differencesOf([same('limits.sql', 'select 5 as days', 'select 5 as days -- a week')]).changed).toEqual([])
    // no comment: a text in quotes, signs against a word, a template that goes on on the next line, code behind a comment
    for (const [before, after] of [
      ["say('a')", "say('a // b')"],
      ['const at = x', 'const at = x//y'],
      ['const t = `a', 'const t = `a // b'],
      ['pay(5)', 'pay(5 /* days */, 6)'],
    ] as const)
      expect(said(differencesOf([same('src/a.ts', before, after)]))).toEqual([`src/a.ts -${before}`, `src/a.ts +${after}`])
  })

  test('of a line that says more now, what it said before is there too, also when the lines around it were broken anew', () => {
    const before = `
func quote(address Address, items []Item) (Money, error) {
  payload, err := json.Marshal(map[string]interface{}{
    "address": address,
    "items":   items,
  })
  if err != nil {
    return nil, err
  }
}`
    const after = `
func quote(address Address, items []Item) (Money, error) {
  payload, err := json.Marshal(
    map[string]interface{}{
      "address": address, "fragile": true,
      "items":   items,
    },
  )
  if err != nil {
    return nil, err
  }
}`
    expect(said(differencesOf([same('src/quote.go', before, after)]))).toEqual(['src/quote.go -"address": address,', 'src/quote.go +"address": address, "fragile": true,'])
    expect(differencesOf([same('src/quote.go', before, after.replace(' "fragile": true,', ' // where it goes'))]).changed).toEqual([])
  })

  test('a formatter that breaks lines, indents anew and adds commas changes nothing', () => {
    const now = `
import { log } from './log'

export function refund(
    amount: number,
    customer: Customer,
): string {
    const limit = 500
    if (amount > limit)
    {
        log(
            'a second person has to say yes',
        )
        return 'approval'
    }
    return customer.blocked
        ? 'refused'
        : 'paid'
}`
    const d = differencesOf([same('src/refund.ts', REFUND, now)])
    expect(said(d)).toEqual([])
    expect(d.moved).toBe(true)
  })

  test('quotes and semicolons are format in TypeScript, and nowhere else', () => {
    const now = REFUND.replaceAll("'", '"').replace(/([^{},])$/gm, '$1;')
    expect(now).toContain('"refused" : "paid";')
    expect(differencesOf([same('src/refund.ts', REFUND, now)])).toMatchObject({ changed: [], lines: 0 })
    expect(differencesOf([same('src/refund.go', REFUND, now)]).changed).toHaveLength(1)
    // other text between the quotes, and quotes that are the text
    expect(said(differencesOf([same('src/a.ts', "say('it is \"late\"')", 'say("it is \'late\'")')]))).toHaveLength(2)
    expect(said(differencesOf([same('src/a.ts', "say('late')", 'say("too late")')]))).toHaveLength(2)
  })

  test('quotes are format in Python too, semicolons and the text between the quotes are not', () => {
    const before = ["TRIGGER = 'core.st2.webhook'", 'def payload(rule):', "    return {'rule': rule.ref, 'text': f'{rule.pack} fired', 'doc': '''night'''}"]
    const now = before.map((line) => line.replaceAll("'", '"'))
    expect(differencesOf([same('st2reactor/rules/engine.py', before.join('\n'), now.join('\n'))])).toMatchObject({ changed: [], lines: 0 })
    expect(said(differencesOf([same('a.py', "say('late')", 'say("too late")')]))).toHaveLength(2)
    expect(said(differencesOf([same('a.py', "say('it is \"late\"')", 'say("it is \'late\'")')]))).toHaveLength(2)
    // in YAML `"\\n"` is a line end and `'\\n'` is two signs
    expect(said(differencesOf([same('rule.yaml', "text: 'a\\n'", 'text: "a\\n"')]))).toHaveLength(2)
  })

  test('a value changed while the file was formatted is still seen', () => {
    const now = REFUND.replace("  if (amount > limit) {\n    log('a second", "  if (\n    amount >= limit\n  ) {\n    log('a second")
    expect(said(differencesOf([same('src/refund.ts', REFUND, now)]))).toEqual(['src/refund.ts -if (amount > limit) {', 'src/refund.ts +if (', 'src/refund.ts +amount >= limit'])
  })

  test('two functions in another order are the same code', () => {
    const d = differencesOf([same('src/a.ts', `${REFUND}\n${LATE}`, `${LATE}\n${REFUND}`)])
    expect(said(d)).toEqual([])
    expect(d.moved).toBe(true)
  })

  test('of a condition that was turned round, each side is shown whole: what follows it went past it', () => {
    const REFUSES = "    log('this voucher was used before')\n    return refuse(voucher.id, 'used before')\n  }"
    const PAYS = '    voucher.usedAt = clock.now()\n    vouchers.save(voucher)'
    const before = `function redeem(voucher) {\n  if (vouchers.isUsed(voucher.id)) {\n${REFUSES}\n${PAYS}\n  return paid(voucher)\n}`
    const now = `function redeem(voucher) {\n  if (!vouchers.isUsed(voucher.id)) {\n${PAYS}\n    return paid(voucher)\n  }\n${REFUSES.replace(/\n  \}$/, '')}\n}`
    const d = differencesOf([same('src/voucher.js', before, now)])
    const side = (sign: string) => d.changed[0]!.hunks.flatMap((h) => h.lines.filter((l) => l[0] === ' ' || l[0] === sign).map((l) => l.slice(1).trim()))
    expect(side('-').slice(0, 7)).toEqual(['function redeem(voucher) {', 'if (vouchers.isUsed(voucher.id)) {', "log('this voucher was used before')", "return refuse(voucher.id, 'used before')", '}', 'voucher.usedAt = clock.now()', 'vouchers.save(voucher)'])
    expect(side('+').slice(0, 8)).toEqual(['function redeem(voucher) {', 'if (!vouchers.isUsed(voucher.id)) {', 'voucher.usedAt = clock.now()', 'vouchers.save(voucher)', 'return paid(voucher)', '}', "log('this voucher was used before')", "return refuse(voucher.id, 'used before')"])
    expect(d.changed[0]!.hunks.flatMap((h) => h.numbers).filter(([was, is]) => was === null && is === null)).toEqual([])
    expect(d.moved).toBe(true)
  })

  test('a block that went into a function of its own, or that moved with the changed line in it, still only moved', () => {
    const LOGS = "    log('a second person has to say yes')\n    return waitFor(secondPerson, 'approval')"
    const SENDS = '  const order = bank.orderOf(amount, account)\n  bank.send(order)\n  return bank.receiptOf(order)\n}'
    const before = `function pay(amount) {\n  if (amount > limit) {\n${LOGS}\n  }\n${SENDS}`
    const now = `function pay(amount) {\n  if (amount >= limit) return ask()\n${SENDS}\n\nfunction ask() {\n${LOGS}\n}`
    expect(said(differencesOf([same('src/pay.js', before, now)]))).toEqual(['src/pay.js -if (amount > limit) {', 'src/pay.js +if (amount >= limit) return ask()', 'src/pay.js +function ask() {'])
    expect(said(differencesOf([same('src/a.ts', `${REFUND}\n${LATE}`, `${LATE}\n${REFUND.replace('500', '700')}`)]))).toEqual(['src/a.ts -const limit = 500', 'src/a.ts +const limit = 700'])
  })

  test('answers that changed places are a change: words that stand everywhere are not followed', () => {
    const before = 'function mayPay(a) {\n  if (a.blocked) return false\n  return true\n}'
    const now = 'function mayPay(a) {\n  if (a.blocked) return true\n  return false\n}'
    expect(said(differencesOf([same('src/pay.js', before, now)]))).toHaveLength(4)
  })

  test('where the indentation says what belongs together, another step is a change, another width is not', () => {
    const LOOP = 'def remind(customers):\n    for customer in customers:\n        if customer.late:\n            send_letter(customer, copies=2)\n        # every customer\n        write_down(customer)\n    return len(customers)'
    const out = LOOP.replace('        write_down', '    write_down')
    expect(said(differencesOf([same('a.py', LOOP, out)]))).toEqual(['a.py -write_down(customer)', 'a.py +write_down(customer)'])
    // in a language with brackets the same is format
    expect(said(differencesOf([same('a.kt', LOOP, out)]))).toEqual([])
    const wide = (text: string, step: string) => text.replace(/^( {4})+/gm, (all) => step.repeat(all.length / 4))
    for (const step of ['  ', '\t', '        ']) expect(said(differencesOf([same('a.py', LOOP, wide(LOOP, step))]))).toEqual([])
    // the whole function into a class, also of another file
    const inClass = `class Letters:\n    limit = 3\n${LOOP.replace(/^/gm, '    ')}`
    expect(said(differencesOf([same('a.py', LOOP, inClass)]))).toEqual(['a.py +class Letters:', 'a.py +limit = 3'])
    const elsewhere = (text: string) => said(differencesOf([same('a.py', `import x\n${LOOP}`, 'import x'), pair('b.py', null, null, `class Letters:\n${text.replace(/^/gm, '    ')}`)]))
    expect(elsewhere(LOOP)).toEqual(['b.py +class Letters:'])
    expect(elsewhere(out)).toContain('b.py +write_down(customer)')
    expect(said(differencesOf([same('a.yml', 'refunds:\n  limit: 5\nfees:\n  days: 3', 'refunds:\n  limit: 5\n  fees:\n    days: 3')]))).toEqual(['a.yml -fees:', 'a.yml +fees:', 'a.yml -days: 3', 'a.yml +days: 3'])
  })

  test('comments are those of the language', () => {
    expect(silentLines(['// 2', '# half', '    * rate', '"""'], 'a.py')).toEqual([false, true, false, true])
    expect(silentLines(['// 2', '# define LIMIT 500', '    * rate'], 'a.c')).toEqual([true, false, false])
    expect(silentLines(['/* old', ' * limit 5', '*/ int limit = 7;', '/* x */ int y = 1;'], 'a.c')).toEqual([true, true, false, false])
    expect(silentLines(['-- old', 'from orders o where (', 'o.total > 5)'], 'a.sql')).toEqual([true, false, false])
    expect(silentLines(['# 1', '// 1'], 'a.unknown')).toEqual([false, false])
  })

  test('comments of old systems, and the numbers beside their lines', () => {
    const cobol = (...code: string[]) => ['       PROCEDURE DIVISION.', ...code]
    expect(silentLines(cobol('      * RATE', '      / PAGE', '           COMPUTE A = B', '              * RATE.', '000100* RATE', '      *> RATE', '000200'), 'a.CBL')).toEqual([false, true, true, false, false, true, true, true])
    // written freely, a line may begin with a star and go on with a calculation
    expect(silentLines(['PROCEDURE DIVISION.', 'COMPUTE A = B', '* RATE.', '*> RATE'], 'a.cob')).toEqual([false, false, false, true])
    expect(silentLines(['//* LOAD', '//STEP1 EXEC PGM=A', '/*'], 'a.jcl')).toEqual([true, false, true])
    expect(silentLines(['/* RATE', '   5 */', ' LIMIT = 5;'], 'a.pli')).toEqual([true, true, false])
    expect(silentLines(['     C* RATE', '     C     RATE      MULT 5', '// RATE'], 'a.rpg')).toEqual([true, false, true])
    expect(silentLines(['* RATE', '.* RATE', '         LA    1,5'], 'a.asm')).toEqual([true, true, false])
    expect(silentLines(['     A* RATE', '     A          R ORDER'], 'a.dds')).toEqual([true, false])

    const code = ['IDENTIFICATION DIVISION.', 'PROCEDURE DIVISION.', '    COMPUTE WS-INT = WS-BAL * WS-RATE / 1200', '    ADD WS-INT TO WS-TOTAL.']
    const cards = (step: number, by = '1200') => code.map((line, i) => `${String((i + 1) * step).padStart(6, '0')} ${line.replace('1200', by)}`.padEnd(72) + `V${step}`.padEnd(8)).join('\n')
    expect(differencesOf([same('INT.cbl', cards(10), cards(100))]).changed).toEqual([])
    expect(said(differencesOf([same('INT.cbl', cards(10), cards(100, '1000'))])).join('\n')).toContain('1000')
    expect(differencesOf([same('INT.cbl', cards(10), `${cards(10)}\n      * NOTHING`)]).changed).toEqual([])
    expect(differencesOf([same('INT.cbl', cards(10), cards(10).replace('WS-TOTAL.', 'WS-TOTAL. *> SUM'))]).changed).toEqual([])
  })

  test('imports of other languages', () => {
    expect(silentLines(['from app.pay import (', '  refund,', ')', 'refund(5)'], 'a.py')).toEqual([true, true, true, false])
    expect(silentLines(['import (', '  "fmt"', ')', 'package pay'], 'a.go')).toEqual([true, true, true, true])
    expect(silentLines(['using System.Text;', 'using (var db = Open())', 'package com.acme.pay;'], 'a.cs')).toEqual([true, false, true])
    expect(silentLines(['const {', '  refund,', "} = require('./refund')", 'const {', '  limit', '} = settings'], 'a.js')).toEqual([true, true, true, false, false, false])
    expect(silentLines(['export function refund(', '  amount,', ') {'], 'a.js')).toEqual([false, false, true])
  })
})

describe('several files', () => {
  test('a file that moved is compared with itself of before', () => {
    const d = differencesOf([pair('src/billing/refund.ts', 'lib/refund.ts', REFUND, REFUND.replace("'./log'", "'../log'"))])
    expect(said(d)).toEqual([])
  })

  test('a file cut in two, one half with a changed value: only that is left', () => {
    const d = differencesOf([
      pair(null, 'src/pay.ts', `${REFUND}\n${LATE}`, null),
      pair('src/pay/refund.ts', null, null, REFUND.replace('500', '700')),
      pair('src/pay/late.ts', null, null, LATE.replace('export function', 'function')),
    ])
    expect(said(d)).toEqual(['src/pay.ts -const limit = 500', 'src/pay/refund.ts +const limit = 700'])
    expect(d.changed.map((c) => c.removed)).toEqual([true, false])
  })

  test('of two equal blocks that became one, one was taken out', () => {
    const d = differencesOf([same('src/a.ts', `${LATE}\nconst x = 1\n${LATE}`, `${LATE}\nconst x = 1`)])
    expect(said(d).every((l) => l.startsWith('src/a.ts -'))).toBe(true)
    expect(said(d)).toHaveLength(3)
  })

  test('lines that went to a file the feature does not have are found there, and what changed beside them', () => {
    const files = [same('src/pay.ts', `${REFUND}\n${LATE}`, REFUND)]
    const alone = differencesOf(files)
    expect(said(alone)).toHaveLength(3)
    expect(mayHaveMoved(alone)).toBe(true)
    const far = Array.from({ length: 30 }, (_, i) => `export const other${i} = ${i}`).join('\n')
    const moved = differencesOf(files, [pair('src/fees.ts', null, null, `${far}\n${LATE}`)])
    // the lines of the other file that stand near them count, the far ones do not
    expect(said(moved).filter((l) => l.includes('other0 '))).toEqual([])
    expect(said(differencesOf(files, [pair('src/fees.ts', null, null, LATE)]))).toEqual([])
    const changed = differencesOf(files, [pair('src/fees.ts', null, null, LATE.replace('* 2', '* 3'))])
    expect(said(changed)).toEqual(['src/pay.ts -return days > freeDays ? (days - freeDays) * 2 : 0', 'src/fees.ts +return days > freeDays ? (days - freeDays) * 3 : 0'])
  })

  test('code that is gone is left whole, and code that is new', () => {
    const gone = differencesOf([pair(null, 'src/refund.ts', REFUND, null)])
    expect(gone.changed[0]).toMatchObject({ path: 'src/refund.ts', removed: true })
    expect(gone.lines).toBe(6)
    expect(differencesOf([pair('src/late.ts', null, null, LATE)]).lines).toBe(3)
    expect(mayHaveMoved(differencesOf([same('src/a.ts', 'let a = 1', 'let a = 2')]))).toBe(false)
  })

  test('changes that stand together are one hunk, others are two', () => {
    const many = Array.from({ length: 60 }, (_, i) => `const v${i} = ${i}`)
    const now = many.map((l, i) => (i === 10 || i === 14 || i === 50 ? `${l}0` : l))
    const [file] = differencesOf([{ path: 'a.ts', previousPath: 'a.ts', before: many, after: now }]).changed
    expect(file!.hunks.map((h) => [h.from, h.lines.length])).toEqual([[5, 19], [45, 14]])
  })
})
