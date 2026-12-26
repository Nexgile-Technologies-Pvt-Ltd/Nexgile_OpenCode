/**
 * SCP-10: copies of a document for single variants brought together into one text: the text of each variant is then what
 * its copy says, and the text of the others stays as it was.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { compareCopies, isValueName, type CopyDifference } from '@nexgile/spec-model/variant-copies'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { variantDocumentState } from '@nexgile/spec-model/variant-checks'
import { variantUnits, variantView } from '@nexgile/spec-model/variant-view'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { decideSuggestion, suggestionsIn } from '../suggestions.ts'
import { togetherInCopy, writeCopyDifferences } from '../variant-copies.ts'
import { variantRules } from '../variant-lines.ts'

const VARIANTS: ProjectVariants = [
  { name: 'Country', variants: ['DE', 'AT', 'FR', 'CH'].map((code) => ({ code, name: code })) },
  { name: 'Edition', variants: ['STD', 'PRO'].map((code) => ({ code, name: code })) },
]
const open = (markdown: string, kind: SpecDocumentKind) => {
  const schema = specSchema(kind)
  return EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc) })
}
const uuid = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`

/** The common text after everything that marks can say was written: at once, or as suggestions that are all accepted. */
function together(base: string, copy: string, kind: SpecDocumentKind, code: string, how: 'directly' | 'suggested' = 'directly'): string {
  let state = open(base, kind)
  for (let round = 0; round < 10; round++) {
    const markdown = serializeSpecDoc(state.doc)
    const differences = compareCopies(markdown, copy, kind, VARIANTS, code)!.differences.filter((d) => d.kind !== 'other')
    if (differences.length === 0) return markdown
    if (how === 'directly') {
      const tr = state.tr
      expect(writeCopyDifferences(tr, kind, variantRules(tr.doc, kind)!, differences, { language: 'en' })).toBe(true)
      state = state.apply(tr)
      continue
    }
    const groups = togetherInCopy(variantRules(state.doc, kind)!, differences)
    let written = 0
    groups.forEach((group, i) => {
      const tr = state.tr
      if (writeCopyDifferences(tr, kind, variantRules(tr.doc, kind)!, group, { language: 'en', suggestion: uuid(i) })) {
        written++
        state = state.apply(tr)
      }
    })
    expect(written).toBe(groups.length)
    expect(serializeSpecDoc(state.doc)).toBe(markdown)
    for (const id of suggestionsIn(state.doc).keys()) {
      const tr = state.tr
      expect(decideSuggestion(tr, id, 'accept')).toBe(true)
      state = state.apply(tr)
    }
  }
  throw new Error('it never ends')
}

/** What a text says, whatever the order and the numbers. */
const said = (markdown: string, kind: string) =>
  variantUnits(markdown, kind)
    .map((u) => `${u.kind} ${u.text.replace(/^Requirement \d+/, 'Requirement')}`)
    .sort()
const view = (markdown: string, kind: string, code: string) => {
  const made = variantView(markdown, kind, VARIANTS, [code])!
  expect({ missing: made.missing, unknown: made.unknown }).toEqual({ missing: [], unknown: [] })
  return made.markdown
}

const requirement = (n: number, title: string, criteria: readonly string[]) => `### Requirement ${n}: ${title}\n\n**User Story:** As a customer, I want ${title.toLowerCase()}, so that it works.\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}\n`).join('')}`
const document = (requirements: ReadonlyArray<readonly [string, readonly string[]]>) => `# Requirements Document\n\n## Introduction\n\nGoods come back.\n\n## Requirements\n\n${requirements.map(([title, criteria], i) => requirement(i + 1, title, criteria)).join('\n')}`

/** 100 rules, 10 to a requirement. */
const TITLES = ['Returns', 'Refunds', 'Invoices', 'Delivery', 'Stock', 'Prices', 'Accounts', 'Reports', 'Support', 'Archive']
const NOUNS = ['order', 'parcel', 'receipt', 'label', 'voucher', 'address', 'warranty', 'basket', 'discount', 'pallet']
const VERBS = ['print', 'store', 'check', 'send', 'delete', 'count', 'sort', 'sign', 'export', 'freeze']
const RULES = TITLES.map((title, r) => [title, NOUNS.map((noun, c) => `WHEN a clerk opens the ${noun} of ${title.toLowerCase()} THEN THE shop SHALL ${VERBS[(r + c) % 10]} the ${noun} and the ${NOUNS[(c + 3) % 10]} list`)] as const)
/** The 10 rules that are not the same everywhere, by country. */
const differing: ReadonlyArray<{ at: readonly [number, number]; text: string; by: Record<string, string | null> }> = [
  { at: [0, 0], text: 'WHEN goods come back within 14 days THEN THE shop SHALL pay the price back', by: { AT: '30 days', FR: '14 days plus holidays', CH: '10 days' } },
  { at: [0, 1], text: 'THE shop SHALL charge EUR 5.90 for the parcel', by: { CH: 'CHF 9', FR: 'EUR 4.50' } },
  { at: [1, 2], text: 'THE shop SHALL refund the voucher in cash', by: { AT: null, CH: null } },
  { at: [2, 3], text: 'THE shop SHALL keep every invoice for 10 years', by: { AT: '7 years' } },
  { at: [3, 0], text: 'THE shop SHALL deliver on Saturdays', by: { DE: 'THE shop SHALL deliver on working days only, never on Sundays' } },
  { at: [4, 4], text: 'THE shop SHALL count the stock once a month', by: { FR: null } },
  { at: [5, 5], text: 'THE shop SHALL show prices with 19 % tax', by: { AT: '20 %', FR: '20 %', CH: '8.1 %' } },
  { at: [6, 6], text: 'THE shop SHALL lock an account after 5 tries', by: { CH: '3 tries' } },
  { at: [7, 7], text: 'THE shop SHALL send the report to the owner', by: { FR: 'THE shop SHALL send the report to the prefecture and never to anybody else' } },
  { at: [9, 9], text: 'THE shop SHALL delete the archive after 6 years', by: { DE: '10 years' } },
]
const WORDS: Record<number, string> = { 0: '14 days', 1: 'EUR 5.90', 3: '10 years', 6: '19 %', 7: '5 tries', 9: '6 years' }

/** The document as it was copied for a country and then changed there; without a country, the common one. */
function copyFor(code: string | null, rules = RULES): string {
  const mine = rules.map(([title, criteria]) => [title, [...criteria] as Array<string | null>] as const)
  differing.forEach(({ at: [r, c], text, by }, n) => {
    const own = code === null || !(code in by) ? text : by[code]!
    mine[r]![1][c] = own === null || own.startsWith('THE') || own.startsWith('WHEN') ? own : text.replace(WORDS[n]!, own)
  })
  return document(mine.map(([title, criteria]) => [title, criteria.filter((c) => c !== null)]))
}

describe('four countries, 100 rules, 10 of them different', () => {
  const COUNTRIES = ['DE', 'AT', 'FR', 'CH']
  for (const how of ['directly', 'suggested'] as const) {
    test(`one text, and each country's text is what its copy says (${how})`, () => {
      let text = copyFor(null)
      for (const [i, code] of COUNTRIES.entries()) {
        text = together(text, copyFor(code), 'requirements', code, how)
        // the countries before are as they were
        for (const done of COUNTRIES.slice(0, i + 1)) expect(said(view(text, 'requirements', done), 'requirements')).toEqual(said(copyFor(done), 'requirements'))
      }
      expect(variantDocumentState(text, 'requirements', VARIANTS).errors).toBe(0)
      // one text: 100 rules and the ones of a country alone
      expect(variantUnits(text, 'requirements').filter((u) => u.kind === 'item')).toHaveLength(102)
      // a rule that all have is changed once
      const changed = text.replaceAll('the basket of delivery', 'the shopping cart of delivery')
      expect(changed).not.toBe(text)
      for (const code of COUNTRIES) expect(view(changed, 'requirements', code)).toContain('the shopping cart of delivery')
    }, 60_000)
  }
})

const FEATURE = `# Returns

## Requirements

- REQ-RET-001: Refunds within 14 days, and 14 days for vouchers.
- REQ-RET-002: A receipt is needed.
  - or a photo of it
- REQ-RET-003: Owners may refuse.

## Current behaviour

Goods go to the shop in Berlin.

They are counted by hand.

### Letters

- A letter for each parcel.
`
const EDITED = FEATURE.replace('14 days for', '20 days for')
  .replace('REQ-RET-003: Owners may refuse.', 'REQ-RET-003: Nobody may refuse goods that came back on time.\n- REQ-RET-009: A customer card counts as a receipt.')
  .replace('They are counted by hand.\n', 'They are counted by hand.\n\nA robot sorts them.\n')
  .replace('### Letters\n\n- A letter for each parcel.\n', '### Mails\n\nNobody writes a letter.\n')

test.each(['directly', 'suggested'] as const)('a feature document: rules with ids, paragraphs and sections (%s)', (how) => {
  const text = together(FEATURE, EDITED, 'feature', 'AT', how)
  const plain = (markdown: string) => said(markdown, 'feature')
  expect(plain(view(text, 'feature', 'AT'))).toEqual(plain(EDITED))
  expect(plain(view(text, 'feature', 'DE'))).toEqual(plain(FEATURE))
  expect(text).toContain('Refunds within 14 days, and {Days} for vouchers.')
  // the id of the copy's own rule may be another rule's here
  expect(text).not.toContain('REQ-RET-009')
  // the order of the copy
  expect(text.indexOf('A robot')).toBeGreaterThan(text.indexOf('counted by hand'))
  expect(text.indexOf('A robot')).toBeLessThan(text.indexOf('### Letters'))
})

const find = (differences: readonly CopyDifference[], kind: string) => differences.filter((d) => d.kind === kind)
const compare = (base: string, copy: string, options?: Parameters<typeof compareCopies>[5]) => compareCopies(base, copy, 'requirements', VARIANTS, 'AT', options)!
const one = (...criteria: string[]) => document([['Returns', criteria]])

describe('what the comparison says', () => {
  test('two texts that say the same have nothing to write, also with other blanks and numbers', () => {
    const base = document(RULES)
    expect(compare(base, base)).toEqual({ same: variantUnits(base, 'requirements').length, differences: [] })
    expect(compare(one('THE shop SHALL a', 'THE shop SHALL b'), one('THE  shop SHALL b.', 'THE shop SHALL a')).differences).toEqual([])
  })

  test('a code that the project does not have', () => {
    expect(compareCopies('a', 'b', 'note', VARIANTS, 'XX')).toBeNull()
  })

  test('names for the values are taken when they are given, and no name makes it a rule of its own', () => {
    const [base, copy] = [one('THE shop SHALL answer within 5 hours'), one('THE shop SHALL answer within 9 hours')]
    const [first] = compare(base, copy).differences
    expect(first).toMatchObject({ kind: 'value', values: [{ name: 'Hours', base: '5 hours', copy: '9 hours' }] })
    expect(compare(base, copy, { names: new Map([[first!.id, ['Time to answer']]]) }).differences[0]).toMatchObject({ id: first!.id, kind: 'value', values: [{ name: 'Time to answer', base: '5 hours', copy: '9 hours' }] })
    expect(compare(base, copy, { names: new Map([[first!.id, []]]) }).differences[0]).toMatchObject({ id: first!.id, kind: 'wording', values: [] })
    // a word that is no number is a value only when somebody names it
    const word = [one('THE shop SHALL send the goods to the warehouse in Berlin'), one('THE shop SHALL send the goods to the warehouse in Vienna')] as const
    const [other] = compare(...word).differences
    expect(other).toMatchObject({ kind: 'wording' })
    expect(compare(...word, { names: new Map([[other!.id, ['Warehouse']]]) }).differences[0]).toMatchObject({ kind: 'value', values: [{ name: 'Warehouse', base: 'Berlin', copy: 'Vienna' }] })
  })

  test('in Chinese only the number differs, not the whole sentence around it', () => {
    const base = '# 退货\n\n## 规则\n\n- 顾客可以在收货后14天内申请退货。\n- 订单超过30分钟未付款时关闭订单，并释放库存。\n- 运费由商家承担。\n';
    const copy = base.replace('14天', '30天').replace('30分钟', '2小时').replace('商家', '顾客');
    const found = compareCopies(base, copy, 'feature', VARIANTS, 'DE')!.differences;
    expect(found.map((d) => [d.kind, ...d.values.map((v) => `${v.base} > ${v.copy}`)])).toEqual([['value', '14天 > 30天'], ['value', '30分钟 > 2小时'], ['wording']]);
    const names = new Map([[found[2]!.id, ['承担方']]]);
    expect(compareCopies(base, copy, 'feature', VARIANTS, 'DE', { names })!.differences[2]).toMatchObject({ kind: 'value', values: [{ name: '承担方', base: '商家', copy: '顾客' }] });
    expect(variantView(together(base, copy, 'feature', 'DE'), 'feature', VARIANTS, ['DE'])!.markdown).toContain('在收货后30天内申请退货');
  });
  test('names that are there are not taken again', () => {
    const base = one('THE shop SHALL pay within {Days}\n   _Value: Days: 14 days; DE: 30 days_', 'THE shop SHALL call within 3 days')
    const found = compare(base, one('THE shop SHALL pay within 14 days', 'THE shop SHALL call within 4 days'))
    expect(found.differences).toMatchObject([{ kind: 'value', values: [{ name: 'Days 2' }] }])
  })

  test('a value that says the same already stands in this place too: in one rule, and in another one', () => {
    const limit = (n: number) => `THE shop SHALL refuse more than ${n} items with "at most ${n} items"`
    const once = together(one(limit(60)), one(limit(80)), 'requirements', 'AT')
    expect(once).toContain('refuse more than {Items} items with "at most {Items} items"')
    expect(once.match(/_Value: /g)).toHaveLength(1)
    // as the agent names it, and a value of the document
    const base = one('THE shop SHALL refuse more than {Most} different items\n   _Value: Most: 60; AT: 80_', 'THE shop SHALL accept 60 different items')
    const copy = one('THE shop SHALL refuse more than 80 different items', 'THE shop SHALL accept 80 different items')
    const [found] = compare(base, copy).differences
    const named = (text: string) => compare(text, copy, { names: new Map([[found!.id, ['Most']]]) }).differences[0]!
    expect(named(base)).toMatchObject({ values: [{ name: 'Most', base: '60', copy: '80' }], edits: [{ values: [], texts: [{ text: '{Most}' }] }] })
    // a third variant has another number there, which this rule does not have
    expect(named(base.replace('AT: 80_', 'AT: 80; DE: 90_'))).toMatchObject({ values: [{ name: 'Most 2' }] })
    expect(named(base.replace('Most: 60; AT: 80_', 'Most: 50; AT: 80_'))).toMatchObject({ values: [{ name: 'Most 2' }] })
  })

  test('another variant has the rule already: it is added to its mark', () => {
    const base = one('THE shop SHALL a', 'THE shop SHALL deliver on Sundays\n   _Variants: DE_', 'THE shop SHALL ask the owner\n   _Variants: not AT, FR_')
    const copy = one('THE shop SHALL a', 'THE shop SHALL deliver on Sundays', 'THE shop SHALL ask the owner')
    expect(compare(base, copy).differences.map((d) => [d.kind, d.edits[0]!.mark])).toEqual([
      ['also', { kind: 'only', codes: ['DE', 'AT'] }],
      ['also', { kind: 'not', codes: ['FR'] }],
    ])
    for (const how of ['directly', 'suggested'] as const) expect(said(view(together(base, copy, 'requirements', 'AT', how), 'requirements', 'AT'), 'requirements')).toEqual(said(copy, 'requirements'))
  })

  test('a value that two rules use is given once', () => {
    const base = one('THE shop SHALL pay within {Days}\n   _Value: Days: 14 days; DE: 30 days_', 'WHEN {Days} are over THE shop SHALL refuse')
    const copy = one('THE shop SHALL pay within 20 days', 'WHEN 20 days are over THE shop SHALL refuse')
    const found = compare(base, copy)
    expect(found.differences).toHaveLength(1)
    expect(together(base, copy, 'requirements', 'AT')).toContain('_Value: Days: 14 days; DE: 30 days; AT: 20 days_')
    // each with another number: the second cannot be the same value
    expect(compare(base, one('THE shop SHALL pay within 20 days', 'WHEN 21 days are over THE shop SHALL refuse')).differences.map((d) => d.kind)).not.toEqual(['value'])
  })

  test('what no mark can say is named and not written', () => {
    const base = `${one('THE shop SHALL a')}\n\`\`\`mermaid\ngraph TD; A-->B\n\`\`\`\n`
    const found = compare(base, base.replace('want returns', 'want to send everything back').replace('A-->B', 'A-->C')).differences
    expect(found.map((d) => d.kind)).toEqual(['other', 'other'])
    expect(found.every((d) => d.edits.length === 0 && d.addition === null)).toBe(true)
    const state = open(base, 'requirements')
    expect(writeCopyDifferences(state.tr, 'requirements', variantRules(state.doc, 'requirements')!, found, { language: 'en' })).toBe(false)
  })

  test('a rule with nothing in common is one that is missing and one that is added', () => {
    const found = compare(one('THE shop SHALL a', 'THE shop SHALL send a letter'), one('THE shop SHALL a', 'WHERE Sundays count, prices rise')).differences
    expect(find(found, 'missing')).toHaveLength(1)
    expect(find(found, 'added')).toHaveLength(1)
  })

  test('the next number is for a rule that is new; what reads otherwise, and may not be taken, has the ones after it', () => {
    const [base, copy] = [one('THE shop SHALL pay by card within 5 days', 'THE shop SHALL keep the receipt'), one('THE shop SHALL pay within 5 days by card to the customer', 'THE shop SHALL keep the receipt', 'THE shop SHALL offer Swish')]
    const { differences } = compare(base, copy)
    expect(differences.map((d) => [d.kind, d.addition?.markdown.split('\n')[0]])).toEqual([
      ['added', '3. THE shop SHALL offer Swish'],
      ['wording', '4. THE shop SHALL pay within 5 days by card to the customer'],
    ])
    for (const how of ['directly', 'suggested'] as const) expect(together(base, copy, 'requirements', 'AT', how).match(/^\d+\. .*$/gm)).toEqual(['1. THE shop SHALL pay by card within 5 days', '2. THE shop SHALL keep the receipt', '3. THE shop SHALL offer Swish', '4. THE shop SHALL pay within 5 days by card to the customer'])
  })

  const FEATURE = {
    overview: '## Overview\n\nTickets are returned here.\n',
    rules: ['WHEN ten minutes have gone since the train left THEN THE shop SHALL refuse the return', 'THE shop SHALL pay 90 % of the price back', 'THE shop SHALL write each return down'],
  }
  const feature = (title: string | null, rules: readonly string[], more = '') => `${title === null ? '' : `# ${title}\n\n`}${FEATURE.overview}\n## Requirements\n\n${rules.map((r, i) => `- REQ-RET-${String(i + 1).padStart(3, '0')}: ${r}\n`).join('')}\n## Out of scope\n\n- Season tickets\n${more}`
  const austrian = [FEATURE.rules[0]!.replace('ten minutes', 'five minutes'), ...FEATURE.rules.slice(1), 'THE shop SHALL print a receipt for the station']

  test('a title that only one of the two has is not a section: the rules below it are the same ones', () => {
    const features = (base: string, copy: string) => compareCopies(base, copy, 'feature', VARIANTS, 'AT')!
    const plain = features(feature(null, FEATURE.rules), feature(null, austrian))
    expect(plain.differences.map((d) => [d.kind, d.rule, d.copyRule])).toEqual([
      ['value', 'REQ-RET-001', 'REQ-RET-001'],
      ['added', null, 'REQ-RET-004'],
    ])
    for (const [base, copy] of [
      ['Returns', null],
      [null, 'Returns in Austria'],
    ] as const) {
      const [common, own] = [feature(base, FEATURE.rules), feature(copy, austrian)]
      const found = features(common, own)
      expect([found.same, found.differences.map(({ kind, rule, copyRule, values }) => ({ kind, rule, copyRule, values }))]).toEqual([plain.same, plain.differences.map(({ kind, rule, copyRule, values }) => ({ kind, rule, copyRule, values }))])
      for (const how of ['directly', 'suggested'] as const) {
        const text = together(common, own, 'feature', 'AT', how)
        // one rule with a value, and the new one behind the others of its section
        expect(text.match(/minutes/g)).toHaveLength(2)
        expect(text).toContain('ten minutes; AT: five minutes_')
        expect(text.indexOf('print a receipt')).toBeGreaterThan(text.indexOf('write each return down'))
        expect(text.indexOf('print a receipt')).toBeLessThan(text.indexOf('## Out of scope'))
        if (base) expect(text.startsWith(`# ${base}\n`)).toBe(true)
      }
    }
  })

  test('a section that only the copy has goes below the title; two titles, and a title and the same section, are one', () => {
    const base = '# Returns\n\n## Requirements\n\n- THE shop SHALL a\n'
    const text = together(base, '## For Vienna\n\n- THE shop SHALL b\n\n## Requirements\n\n- THE shop SHALL a\n', 'feature', 'AT')
    expect(text.match(/^#.*$/gm)).toEqual(['# Returns', '## For Vienna', '## Requirements'])
    const named = compareCopies(base, base.replace('# Returns', '# Returns in Austria'), 'feature', VARIANTS, 'AT')!
    expect([named.same, named.differences.map((d) => [d.kind, d.base, d.copy])]).toEqual([2, [['other', 'Returns', 'Returns in Austria']]])
    // the copy has no sections: its title is still the title
    expect(compareCopies(base, '# Returns\n\n- THE shop SHALL a\n', 'feature', VARIANTS, 'AT')!.differences.map((d) => [d.kind, d.rule])).toEqual([['missing', 'Requirements']])
  })

  test('the same difference keeps its id when other rules come and go', () => {
    const id = (base: string, copy: string) => compare(base, copy).differences.find((d) => d.kind === 'value')!.id
    expect(id(one('THE shop SHALL a', 'THE shop SHALL answer within 5 hours'), one('THE shop SHALL a', 'THE shop SHALL answer within 9 hours'))).toBe(id(one('THE shop SHALL answer within 5 hours'), one('THE shop SHALL answer within 9 hours', 'THE shop SHALL b')))
  })
})

/** Copies that people changed in every way at once, by a fixed row of chances. */
test('whatever was changed in the copies, each variant reads as its copy and the common text stays', () => {
  let seed = 7
  const chance = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % n
  const rule = () => {
    const noun = NOUNS[chance(10)]!
    const forms = [`WHEN a ${noun} is opened THEN THE shop SHALL ${VERBS[chance(10)]} the ${NOUNS[chance(10)]}`, `THE shop SHALL ${VERBS[chance(10)]} the ${noun} within ${chance(40) + 2} days`, `THE shop SHALL charge EUR ${chance(90) + 2} for the ${noun} and EUR ${chance(90) + 2} for the ${NOUNS[chance(10)]}`]
    return forms[chance(3)]!
  }
  const change = (rules: readonly string[]) => {
    const out = rules.flatMap((r) => (chance(6) === 0 ? [] : chance(4) === 0 ? [r.replace(/\d+/, String(chance(90) + 100))] : chance(8) === 0 ? [`${r}, but never on a Sunday`] : [r]))
    for (let n = chance(3); n > 0; n--) out.splice(chance(out.length + 1), 0, rule())
    return [...new Set(out)]
  }
  const write = {
    requirements: (sections: ReadonlyArray<readonly string[]>) => document(sections.map((criteria, i) => [TITLES[i]!, criteria.length > 0 ? criteria : ['THE shop SHALL stay']])),
    feature: (sections: ReadonlyArray<readonly string[]>) => `# Shop\n\n## Requirements\n${sections.map((rules, i) => `\n### ${TITLES[i]}\n\n${(rules.length > 0 ? rules : ['Stays']).map((r) => `- ${r}\n`).join('')}`).join('')}`,
  }
  for (let round = 0; round < 60; round++) {
    const kind = (['requirements', 'feature'] as const)[round % 2]!
    const sections = Array.from({ length: 2 }, () => [...new Set(Array.from({ length: 5 }, rule))])
    const base = write[kind](sections)
    const copies = ['DE', 'AT', 'FR'].map((code) => [code, write[kind](sections.map(change))] as const)
    let text = base
    for (const [code, copy] of copies) text = together(text, copy, kind, code, round % 4 < 2 ? 'directly' : 'suggested')
    for (const [code, copy] of [...copies, ['CH', base] as const]) expect(said(view(text, kind, code), kind)).toEqual(said(copy, kind))
    expect(variantDocumentState(text, kind, VARIANTS).errors).toBe(0)
  }
}, 60_000)

test('names of values', () => {
  for (const good of ['Days', 'Days to return', 'Rückgabefrist (Tage)'.replace(/ \(.*/, ''), '返品期間', 'A-4 paper']) expect(isValueName(good)).toBe(true)
  for (const bad of ['', ' Days', '…', 'a: b', 'a;b', '{a}', '_a_', 'a\nb', 'x'.repeat(101)]) expect(isValueName(bad)).toBe(false)
})

test('a block that waits for an answer to another suggestion is left alone', () => {
  const base = one('THE shop SHALL answer within {Hours}\n   _Value: Hours: 5; DE: 6_', 'THE shop SHALL wait')
  const state = open(base, 'requirements')
  const write = (from: EditorState, copy: string, n: number) => {
    const tr = from.tr
    const done = writeCopyDifferences(tr, 'requirements', variantRules(tr.doc, 'requirements')!, compare(base, copy).differences, { language: 'en', suggestion: uuid(n) })
    return { done, state: from.apply(tr) }
  }
  const first = write(state, one('THE shop SHALL answer within 9', 'THE shop SHALL wait'), 1)
  expect(first.done).toBe(true)
  const second = write(first.state, one('THE shop SHALL answer within 5'), 2)
  expect(second.done).toBe(false)
  expect(second.state.doc.eq(first.state.doc)).toBe(true)
})
