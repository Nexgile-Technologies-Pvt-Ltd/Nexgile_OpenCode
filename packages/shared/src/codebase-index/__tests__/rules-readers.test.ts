import { describe, expect, it } from 'bun:test'
import { readRules, rulesLanguageOf, rulesPieces, rulesSymbols, type RulesText } from '../readers/index.ts'
import { durationWords, timerWords } from '../readers/durations.ts'
import { workbookText } from '../readers/workbook.ts'
import {
  DAMAGED, DECISION_CSV, DECISION_WORKBOOK, DISCOUNT_ROWS, DISCOUNT_TABLE, EMPTY_TABLE, EXPRESSIONS, HOSTILE, LOOP, ORDER_APPROVAL, PARALLEL,
  RULES_DRL, SUBPROCESS, TWO_PROCESSES, workbook,
} from './made-up-rules.ts'

function rulesOf(path: string, text: string): RulesText {
  const read = readRules(path, text)
  if (!read || 'problem' in read) throw new Error(`no rules: ${JSON.stringify(read)}`)
  return read.rules
}
const said = (rules: RulesText): string[] => rules.lines.map(l => l.text)
const linesOf = (text: string, needle: string): number => text.slice(0, text.indexOf(needle)).split('\n').length

describe('a process of BPMN', () => {
  it('has its steps in the order they happen, both conditions of each gateway and the timer', () => {
    const rules = rulesOf('approval.bpmn', ORDER_APPROVAL)
    expect(said(rules)).toEqual([
      '## Process "Order approval" (id orderApproval)',
      'Every order of a new customer goes through here.',
      'Who takes part: Sales, Manager.',
      '1. Start: Order received [received]',
      '2. Check the order [user task, checkOrder] (lane Sales; assigned to clerk)',
      '3. Decision: Large order? [isLarge]',
      '   - If amount > 25000 ("Yes"): go to 4. Ask the manager',
      '   - If amount <= 25000 ("No"): go to 7. Time to pay',
      '4. Ask the manager [user task, askManager] (lane Manager; group managers; due 5 days)',
      '   The manager sees the last three orders.',
      '5. Decision: Approved? [isApproved]',
      '   - If approved == true ("Yes"): go to 7. Time to pay',
      '   - Otherwise ("No"): go to 6. Order refused',
      '6. End: Order refused [refused]',
      '7. Wait: Time to pay, after 14 days (timer P14D) [waitForPayment]',
      '8. Ship the order [service task, ship] (runs shipOrder)',
      '9. End: Order shipped [shipped]',
    ])
    expect(rules.entries).toEqual([{ kind: 'process', name: 'Order approval', id: 'orderApproval', from: 3, to: linesOf(ORDER_APPROVAL, '</bpmn:process>'), at: 0, body: 3, rules: 4 }])
    // each line knows its own place in the file: the condition is in the flow, not at the gateway
    const condition = rules.lines.find(l => l.text.includes('amount > 25000'))!
    const from = linesOf(ORDER_APPROVAL, '<bpmn:sequenceFlow id="f3"')
    expect(condition).toMatchObject({ from, to: from + 2, rule: true })
    // what draws the diagram is no step
    expect(said(rules).join('\n')).not.toContain('drawnOnly')
    expect(rulesSymbols(rules).map(s => [s.name, s.kind, s.line, s.of])).toEqual([
      ['Order approval', 'process', 3, undefined],
      ['Approved?', 'rule', linesOf(ORDER_APPROVAL, 'id="isApproved"'), 'Order approval'],
      ['Large order?', 'rule', linesOf(ORDER_APPROVAL, 'id="isLarge"'), 'Order approval'],
    ])
  })

  it('goes back in a loop, and says what the timers on a step do', () => {
    expect(said(rulesOf('invoice.bpmn', LOOP))).toEqual([
      '## Process "Check an invoice" (id invoice)',
      '1. Start: every 24 hours (timer R/PT24H) [start]',
      '2. Correct the invoice [user task, correct]',
      '   - after 48 hours (timer PT48H), while the step goes on: go to 5. Remind the supplier [remind]',
      '   - Too late: after 1 month (timer P1M), and the step ends: go to 6. Given up [tooLate]',
      '3. Decision: Is it right? [right]',
      '   - If "no": go back to 2. Correct the invoice',
      '   - If "yes": go to 4',
      '4. End [done]',
      '5. Remind the supplier [send task, mail]',
      '   Nothing follows.',
      '6. End: Given up, ends with the error "Not corrected" (E-17) [given]',
    ])
  })

  it('writes the steps of a subprocess below its own, and what a process calls', () => {
    expect(said(rulesOf('delivery.bpmn2', SUBPROCESS))).toEqual([
      '## Process "Delivery" (id delivery)',
      '1. Start [s]',
      '2. Pack the parcels [subprocess, pack] (once for each of parcels, one after the other)',
      '  2.1. Start [ps]',
      '  2.2. Wrap the goods [task, wrap]',
      '  2.3. Weigh the parcel [subprocess, weigh]',
      '    2.3.1. Put it on the scale [task, scale]',
      '       Nothing follows.',
      '  2.4. End [pe]',
      '3. Find the fee [business rule task, fee] (asks decision shippingFee)',
      '4. Hand it to the carrier [call activity, hand] (calls process carrierHandover)',
      '5. End [e]',
      '6. The order is cancelled [subprocess that its start event starts at any time, cancelled]',
      '  6.1. Start: on the message "Order cancelled" [cs]',
      '  6.2. Put the goods back [task, back]',
      '     Nothing follows.',
    ])
  })

  it('makes an entry of each of two processes in one file', () => {
    const rules = rulesOf('purchase.bpmn', TWO_PROCESSES)
    expect(rules.entries.map(e => [e.kind, e.name, e.id])).toEqual([['process', 'Shop', 'shopSide'], ['process', 'Supply', 'supplierSide']])
    expect(said(rules)).toEqual([
      '## Process "Shop" (id shopSide, not executable)',
      '1. Order the goods [task, order]',
      '   Note: Only suppliers of the list',
      '   It sends "Purchase order" to Order arrives.',
      '   Nothing follows.',
      '',
      '## Process "Supply" (id supplierSide, pool Supplier, not executable)',
      '1. Start: Order arrives, on the message [get]',
      '   It receives "Purchase order" from Order the goods.',
      '2. Supply the goods [task, supply]',
      '   Nothing follows.',
    ])
    // so a search finds one without the other
    const pieces = rulesPieces(rules)
    expect(pieces.map(p => p.lines.map(i => rules.lines[i]!.text)[0])).toEqual(['## Process "Shop" (id shopSide, not executable)', '## Process "Supply" (id supplierSide, pool Supplier, not executable)'])
    expect(pieces[0]!.to).toBeLessThan(pieces[1]!.from)
  })

  it('says what happens at the same time, what comes first, and which steps are lost', () => {
    expect(said(rulesOf('welcome.bpmn20.xml', PARALLEL))).toEqual([
      '## Process "Welcome a supplier" (id onboarding)',
      '1. Start [s]',
      '2. At the same time [fork]',
      '   - go to 3. Send the contract',
      '   - go to 4. Open an account',
      '3. Send the contract [task, contract]',
      '   Then go to 5',
      '4. Open an account [script task, account] (script (groovy) account = open(supplier))',
      '5. Wait until all ways that lead here are done [join]',
      '6. Whichever happens first [first]',
      '   - go to 7. Signed',
      '   - go to 9. A month is over',
      '7. Wait: Signed, on the signal "Contract signed" [signed]',
      '8. End [ok]',
      '9. Wait: A month is over, at the time 2026-12-31T00:00:00 [month]',
      '10. End [not]',
      'No way from a start leads to the steps below.',
      '11. Fax the contract [task, old]',
      '12. File the fax [task, older]',
      '   Nothing follows.',
    ])
  })

  it('stands thousands of steps and odd references', () => {
    const steps = Array.from({ length: 5_000 }, (_, i) => `<task id="t${i}" name="Step ${i}"/><sequenceFlow id="f${i}" sourceRef="t${i}" targetRef="t${i + 1}"/>`).join('\n')
    const long = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"><process id="p">${steps}</process></definitions>`
    const started = performance.now()
    const rules = rulesOf('long.bpmn', long)
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(said(rules).slice(0, 3)).toEqual(['## Process "p" (id p)', '1. Step 0 [task, t0]', '2. Step 1 [task, t1]'])
    expect(rules.entries).toHaveLength(1)
    // passages of at most 80 lines, each with the name of the process
    const pieces = rulesPieces(rules)
    expect(pieces.length).toBe(63)
    for (const p of pieces) expect(rules.lines[p.lines[0]!]!.text).toBe('## Process "p" (id p)')

    const odd = '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"><process><exclusiveGateway id="a"/><exclusiveGateway id="b"/><sequenceFlow sourceRef="a" targetRef="b"/><sequenceFlow sourceRef="b" targetRef="a"/><boundaryEvent id="x" attachedToRef="gone"/><sequenceFlow sourceRef="nowhere" targetRef="a"/><task/></process><process id="none"/></definitions>'
    expect(said(rulesOf('odd.bpmn', odd))).toEqual([
      '## Process "without a name"',
      '1. Meanwhile [x]',
      '   Nothing follows.',
      '2. Step without a name [task, (1)]',
      '   Nothing follows.',
      '',
      '## Process "none" (id none)',
      'The process has no steps.',
    ])
  })
})

describe('a decision of DMN', () => {
  it('is one table with a row for each of its 12 rules, and each row knows its lines', () => {
    const rules = rulesOf('discount.dmn', DISCOUNT_TABLE)
    const texts = said(rules)
    expect(texts.slice(0, 6)).toEqual([
      '## Decision "Discount of an order" (id discount)',
      'Needs: Order.',
      'Hit policy FIRST: the first rule that holds counts.',
      '| Rule | Order total (order.total) | Customer level (customer.level) | then Discount in percent (discount) | Note |',
      '| --- | --- | --- | --- | --- |',
      '| 1 | < 100 | any | 0 |  |',
    ])
    expect(texts).toHaveLength(5 + 12)
    expect(texts[15]).toBe('| 11 | >= 5000 | "platinum" | 17.5 | Framework contract |')
    expect(rules.entries).toMatchObject([{ kind: 'decision', name: 'Discount of an order', id: 'discount', rules: 12, body: 5 }])
    const rows = rules.lines.filter(l => l.rule)
    expect(rows).toHaveLength(12)
    rows.forEach((row, i) => {
      expect(row.from).toBe(linesOf(DISCOUNT_TABLE, `<rule id="row${i + 1}">`))
      expect(DISCOUNT_TABLE.split('\n')[row.to - 1]).toBe('      </rule>')
      // the evidence of a rule has at most 20 lines
      expect(row.to - row.from).toBeLessThan(20)
    })
    expect(DISCOUNT_ROWS).toHaveLength(12)
  })

  it('says that a table has no rules', () => {
    const rules = rulesOf('later.dmn', EMPTY_TABLE)
    expect(said(rules)).toEqual(['## Decision "To be decided" (id later)', 'Hit policy UNIQUE: only one rule can hold.', 'The table has no rules.'])
    expect(rules.entries[0]!.rules).toBe(0)
  })

  it('reads the other expressions, functions, sources and allowed values', () => {
    expect(said(rulesOf('price.xml', EXPRESSIONS))).toEqual([
      '## Values of "tLevel"',
      '- tLevel: "new","silver","gold"',
      '',
      '## Function "VAT of" (id vatOf)',
      'Takes: net, country.',
      '- VAT of = if country = "DE" then net * 0.19 else 0',
      '',
      '## Decision "Gross price" (id gross)',
      'Question: What does the customer pay?',
      'Needs: the function "VAT of".',
      'Source of the rules: VAT law of 2025.',
      '- Gross price:',
      '  - shipping = if net > 50 then 0 else 4.9',
      '  - the result = net + shipping',
      '',
      '## Decision "Risk points" (id risk)',
      'Hit policy COLLECT SUM: the results of all rules that hold are collected, added up.',
      'Late payments (late) can be: 0,1,2,"more".',
      'If no rule holds, points is 5.',
      '| Rule | Late payments (late) | then points | then note | Since |',
      '| --- | --- | --- | --- | --- |',
      '| 1 | 2 | 30 | "a \\| b" | 2019 |',
      '',
      '## Decision "Season" (id season)',
      '- season =',
      '    if month > 5',
      '    then "summer"',
      '    else "winter"',
    ])
  })

  it('repeats the head of a long table in each passage', () => {
    const rows = Array.from({ length: 200 }, (_, i) => `<rule><inputEntry><text>${i}</text></inputEntry><outputEntry><text>"zone ${i}"</text></outputEntry></rule>`).join('\n')
    const rules = rulesOf('zones.dmn', EMPTY_TABLE.replace('</decisionTable>', `${rows}</decisionTable>`))
    const pieces = rulesPieces(rules)
    expect(pieces).toHaveLength(3)
    for (const p of pieces) {
      const texts = p.lines.map(i => rules.lines[i]!.text)
      expect(texts[0]).toBe('## Decision "To be decided" (id later)')
      expect(texts[2]).toBe('| Rule | x | then y |')
    }
    expect(pieces.flatMap(p => p.lines).filter(i => rules.lines[i]!.rule)).toHaveLength(200)
    // the last passage opens at its first row, not at the table
    expect(pieces[2]!.from).toBeGreaterThan(pieces[0]!.from + 100)
  })
})

describe('rules of Drools', () => {
  it('are "when … then …" with their reason and attributes, whatever stands in strings and comments', () => {
    const rules = rulesOf('surcharge.drl', RULES_DRL)
    expect(said(rules)).toEqual([
      '## Rule "Night surcharge" (extends "Surcharges"; salience 10; agenda-group "pay")',
      'Note: Agreed with the works council in 2023.',
      'When:',
      '  $s : Shift( hour >= 22, label != "rule \\"when\\" end" )',
      '  not Holiday( ) // then it is another rule',
      'Then:',
      '  // the end of the shift counts',
      '  $s.setSurcharge( 25 );',
      '  update( $s );',
      '',
      '## Rule "Audit" (@author(finance))',
      'When: always',
      'Then:',
      '  notes.add("ran");',
      '',
      'Also in the file: global java.util.List notes (line 4); declare Bonus (line 6); query late shifts (line 27).',
    ])
    expect(rules.entries.map(e => [e.name, e.from, e.to, e.rules])).toEqual([['Night surcharge', 13, 23, 1], ['Audit', 25, 25, 1]])
    expect(rulesSymbols(rules)).toMatchObject([
      { name: 'Night surcharge', kind: 'rule', line: 13, text: expect.stringMatching(/^when \$s : Shift\( hour >= 22, .* then \/\/ the end of the shift counts \$s\.setSurcharge\( 25 \); update\( \$s \);$/) },
      { name: 'Audit', kind: 'rule', line: 25, text: 'when always then notes.add("ran");' },
    ])
  })

  it('in a file without rules or cut off are no trouble', () => {
    expect(said(rulesOf('model.drl', 'package a;\ndeclare X\nend\n'))).toEqual(['Also in the file: declare X (line 2).'])
    expect(said(rulesOf('empty.drl', ''))).toEqual([])
    expect(said(rulesOf('cut.drl', 'rule "A"\nwhen\n  Order( total > 5'))).toEqual(['## Rule "A"', 'When:', '  Order( total > 5'])
    expect(said(rulesOf('cut.drl', 'rule'))).toEqual([])
    expect(said(rulesOf('cut.drl', 'rule "A"'))).toEqual(['## Rule "A"', 'When: always'])
  })

  it('in a table are rows under what their columns ask for', () => {
    const rules = rulesOf('freight.drl.csv', DECISION_CSV)
    expect(said(rules)).toEqual([
      '## Decision table "Freight" (rule set shop.pricing)',
      '- Condition Weight from: $o : Order( weight >= $param )',
      '- Condition Country: $o : Order( country == "$param" )',
      '- Then Freight: $o.setFreight($param);',
      '| Rule | Weight from | Country | then Freight | Why |',
      '| --- | --- | --- | --- | --- |',
      '| 1 | 30 | CH | 89.5 | Customs, two days |',
      '| 2 | 30 | any | 45 |  |',
      '| 3 | 0 | any | 4.9 |  |',
    ])
    expect(rules.lines.filter(l => l.rule).map(l => [l.from, l.to])).toEqual([[9, 10], [11, 11], [13, 13]])
  })

  it('in a workbook are read from its first sheet, by the numbers of its rows', () => {
    const text = workbookText(DECISION_WORKBOOK())!
    expect(text.split('\n')[8]).toBe('\tBroken\t730\tbroken\t100\t5')
    const rules = rulesOf('rules/returns.xlsx', text)
    expect(said(rules)).toEqual([
      '## Decision table "Returns" (rule set shop.returns)',
      '- Condition Days since the sale: $r : Return( days <= $param )',
      '- Condition Reason: $r : Return( reason == "$param" )',
      '- Then Refund in percent: $r.setRefund($param);',
      '| Rule | Name | Days since the sale | Reason | then Refund in percent | Priority |',
      '| --- | --- | --- | --- | --- | --- |',
      '| 1 | Broken | 730 | broken | 100 | 5 |',
      '| 2 | Changed mind | 14 | any | 100 | 1 |',
      '| 3 | Late | 30 | any | 62.5 | 1 |',
    ])
    expect(rules.lines.filter(l => l.rule).map(l => l.from)).toEqual([9, 10, 11])
  })

  it('are not seen in any other workbook, and a file that is none has no text', () => {
    expect(rulesLanguageOf('budget.xlsx', workbookText(workbook([['Month', 'Cost'], ['May', 12]]))!)).toBeUndefined()
    expect(workbookText(new TextEncoder().encode('no zip at all'))).toBeNull()
    expect(workbookText(DECISION_WORKBOOK().slice(0, 300))).toBeNull()
    // Excel's older format is no zip package
    expect(workbookText(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBeNull()
    expect(rulesLanguageOf('people.csv', 'name,age\nAda,36\n')).toBeUndefined()
  })

  it('show the days of a workbook as days', () => {
    const styles = { 'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>' }
    const bytes = workbook([['x']], [], { ...styles, 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="2"><c r="B2" s="1"><v>46023</v></c><c r="C2"><v>0.1</v></c><c r="D2" t="b"><v>1</v></c></row></sheetData></worksheet>' })
    expect(workbookText(bytes)).toBe('\n\t2026-01-01\t0.1\ttrue')
  })
})

describe('a file that cannot be read as what it is', () => {
  it('is refused when it declares a document type, and nothing is fetched', () => {
    const fetched: unknown[] = []
    const before = globalThis.fetch
    globalThis.fetch = ((...args: unknown[]) => { fetched.push(args); return Promise.reject(new Error('no')) }) as unknown as typeof fetch
    try {
      expect(readRules('hostile.bpmn', HOSTILE)).toEqual({ problem: 'document_type' })
      expect(readRules('hostile.xml', HOSTILE)).toEqual({ problem: 'document_type' })
      // a billion laughs
      const laughs = `<!DOCTYPE lolz [<!ENTITY a "ha">${Array.from({ length: 30 }, (_, i) => `<!ENTITY a${i} "${'&a;'.repeat(10)}">`).join('')}]>\n${DISCOUNT_TABLE.slice(DISCOUNT_TABLE.indexOf('<definitions'))}`
      expect(readRules('laughs.dmn', laughs)).toEqual({ problem: 'document_type' })
    } finally {
      globalThis.fetch = before
    }
    expect(fetched).toEqual([])
  })

  it('is damaged when it ends early, is no XML, or holds something else', () => {
    expect(readRules('cut.bpmn', DAMAGED)).toEqual({ problem: 'damaged' })
    expect(readRules('cut.dmn', DISCOUNT_TABLE.replace('</decisionTable>', ''))).toEqual({ problem: 'damaged' })
    expect(readRules('merge.dmn', `${DISCOUNT_TABLE}>>>>>>> theirs`)).toEqual({ problem: 'damaged' })
    expect(readRules('a.bpmn', '')).toEqual({ problem: 'damaged' })
    expect(readRules('a.bpmn', 'version https://git-lfs.github.com/spec/v1')).toEqual({ problem: 'damaged' })
    expect(readRules('a.dmn', '<html></html>')).toEqual({ problem: 'damaged' })
  })

  it('is too deep with more than 200 elements inside each other', () => {
    const deep = (n: number) => `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL">${'<process>'.repeat(n)}${'</process>'.repeat(n)}</definitions>`
    expect(readRules('deep.bpmn', deep(199))).toHaveProperty('rules')
    expect(readRules('deep.bpmn', deep(200))).toEqual({ problem: 'too_deep' })
    expect(readRules('deep.bpmn', deep(20_000))).toEqual({ problem: 'too_deep' })
  })

  it('is another file when nothing says that it holds rules', () => {
    expect(readRules('pom.xml', '<project xmlns="http://maven.apache.org/POM/4.0.0"/>')).toBeUndefined()
    expect(readRules('service.wsdl.xml', '<definitions xmlns="http://schemas.xmlsoap.org/wsdl/"/>')).toBeUndefined()
    expect(readRules('Order.java', 'class Order {}')).toBeUndefined()
  })
})

describe('times', () => {
  it('are said in words', () => {
    expect(durationWords('PT48H')).toBe('48 hours')
    expect(durationWords('P1Y2M3W4DT5H6M7.5S')).toBe('1 year, 2 months, 3 weeks, 4 days, 5 hours, 6 minutes and 7.5 seconds')
    expect(durationWords('P')).toBe('P')
    expect(durationWords('PT')).toBe('PT')
    expect(timerWords('${reminderAfter}', '', '')).toBe('after the time reminderAfter')
    expect(timerWords('=duration("PT2H")', '', '')).toBe('after 2 hours (timer duration("PT2H"))')
    expect(timerWords('', '', 'R3/PT10M')).toBe('every 10 minutes, 3 times (timer R3/PT10M)')
    expect(timerWords('', '', 'R/2026-01-01T06:00:00Z/P1D')).toBe('every 1 day, from 2026-01-01T06:00:00Z (timer R/2026-01-01T06:00:00Z/P1D)')
    expect(timerWords('', '', '0 0 6 * * MON-FRI')).toBe('at the times 0 0 6 * * MON-FRI')
    expect(timerWords('', '', '')).toBe('at a time that is not set')
  })
})
