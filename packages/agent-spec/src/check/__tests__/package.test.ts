/** The whole check: good packages, several mistakes at once, files that nobody can read, and packages of nonsense. */
import { describe, expect, test } from 'bun:test'
import { readPackage } from '../../files/index.ts'
import { fixtureNames } from '../../schema/__tests__/fixtures.ts'
import { EXAMPLES, filesWith, swap, write } from '../examples/index.ts'
import { checkPackage, CODES, MOST_FINDINGS } from '../index.ts'
import { bytes, changed, codes, good, short, text } from './helpers.ts'

const SAFETY = Object.entries(CODES).flatMap(([code, { group }]) => (group === 'safety' ? [code] : []))
const REFUND = 'workflows/refund.yaml'
const BOOK = 'ontology/actions/book-refund.yaml'

describe('good packages', () => {
  test('the example packages have no finding', () => {
    for (const name of ['bills', 'smallest', 'refund', 'claims', 'client-by-name', 'closed-tickets', 'complaints', 'countries', 'credit', 'credit-check', 'customer-papers', 'customs-news', 'data-delivery', 'delays', 'deliveries', 'helpdesk', 'incoming-letters', 'judged-desk', 'severe-desk', 'lamp-help', 'lending', 'letters', 'many-repositories', 'new-offer', 'notes', 'offer', 'one-customer', 'open-invoices', 'opening-hours', 'orders', 'bulk-order', 'region', 'salaries', 'sales', 'knowledge', 'servers', 'service-answers', 'freight', 'parcels', 'parts-offer', 'price-check', 'product-pages', 'supplier-portal', 'signed-contract', 'small-repair', 'contract-changes', 'supplier-claims', 'targets', 'turnover', 'waiting-orders'] as const) expect(checkPackage(good(name))).toEqual({ ok: true, findings: [], rest: 0, errors: 0, warnings: 0 })
    // how many pieces were sold changes each day, so nobody can say one right answer
    expect(checkPackage(good('figures'))).toMatchObject({ ok: true, errors: 0, warnings: 1, findings: [{ code: 'NUMBER_WITHOUT_ANSWER', file: 'ontology/numbers/pieces-sold.yaml' }] })
    // the last one holds every field of the format, and makes no sense as a process
    expect(fixtureNames.sort()).toEqual(['bills', 'bulk-order', 'claims', 'client-by-name', 'closed-tickets', 'complaints', 'contract-changes', 'countries', 'credit', 'credit-check', 'customer-papers', 'customs-news', 'data-delivery', 'delays', 'deliveries', 'everything', 'figures', 'freight', 'helpdesk', 'incoming-letters', 'judged-desk', 'judges', 'knowledge', 'lamp-help', 'lending', 'letters', 'many-repositories', 'new-offer', 'notes', 'offer', 'one-customer', 'open-invoices', 'opening-hours', 'orders', 'parcels', 'parts-offer', 'price-check', 'product-pages', 'refund', 'region', 'salaries', 'sales', 'servers', 'service-answers', 'severe-desk', 'signed-contract', 'small-repair', 'smallest', 'supplier-claims', 'supplier-portal', 'talks', 'targets', 'tasks', 'turnover', 'waiting-orders'])
  })

  test('it takes what was read already', () => {
    expect(checkPackage(readPackage(good('refund')))).toEqual(checkPackage(good('refund')))
    const broken = changed('refund', swap(BOOK, 'state: approved', 'state: draft'))
    expect(checkPackage(readPackage(broken))).toEqual(checkPackage(broken))
  })
})

describe('several mistakes', () => {
  test('two in one place are both shown', () => {
    // the same line: the wrong key and no approval; the same file: no limit
    expect(codes('refund', swap(BOOK, 'key: ["${run.caseId}", "${input.invoiceId}"]', 'key: [refund]'), swap(BOOK, 'state: approved', 'state: draft'))).toEqual([`KEY_NOT_UNIQUE ${BOOK} key`, `WRITE_NOT_APPROVED ${BOOK} state`])
    // one step: no way out, no policy
    const step = codes('refund', swap(REFUND, '            action: book-refund\n', '            action: send-back\n'), write('ontology/actions/send-back.yaml', text(good('refund').get(BOOK)).replace('id: book-refund', 'id: send-back').replace('title: Book a refund', 'title: Send the money back').replace('state: approved', 'state: draft')))
    expect(step).toEqual(['WRITE_NOT_APPROVED ontology/actions/send-back.yaml state', `WRITE_WITHOUT_RULE ${REFUND} steps[3].branches[0].steps[0].action`])
    // one expression
    expect(codes('refund', swap(BOOK, 'when: "decimal(${input.amount}) > 500"', 'when: "decimal(${input.sum}) > 500 and ${input.customer} == \'x\'"'))).toEqual([`unknown_field ${BOOK} approval.when`, `unknown_field ${BOOK} approval.when`])
  })

  test('a key of a test can be the case that it has made, only at its end, and nothing else is worked out', () => {
    const [file, line] = ['tests/a-sentence-more.yaml', '{ name: sentence, key: "${run.caseId}", is: Please close the boxes with tape. }']
    expect(checkPackage(good('supplier-claims')).findings).toEqual([])
    expect(codes('supplier-claims', swap(file, 'key: "${run.caseId}"', 'key: O-4711'))).toEqual([])
    expect(codes('supplier-claims', swap(file, 'key: "${run.caseId}"', 'key: "${input.order}"'))).toEqual([`KEPT_DOES_NOT_FIT ${file} expect.kept[0].key`])
    expect(codes('supplier-claims', swap(file, 'input:\n', `kept:\n  - ${line}\ninput:\n`))).toEqual([`KEPT_DOES_NOT_FIT ${file} kept[0].key`])
  })

  test('a forgotten decision hides nothing else in its file', () => {
    const none = swap(BOOK, 'limit: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }\napproval: { when: "decimal(${input.amount}) > 500", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }\n', '')
    expect(codes('refund', none, swap(BOOK, 'key: ["${run.caseId}", "${input.invoiceId}"]', 'key: [refund]'), swap(BOOK, "'booked'", "'done'"))).toEqual([
      `WRITE_WITHOUT_APPROVAL_CHOICE ${BOOK} approval`,
      `WRITE_WITHOUT_LIMIT ${BOOK} limit`,
      `KEY_NOT_UNIQUE ${BOOK} key`,
      `never_equal ${BOOK} check.expect`,
    ])
    // nor in the files that use it: its output is known
    expect(codes('refund', swap(BOOK, 'limit: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }\n', ''), swap(REFUND, 'refundId: ${steps.book.output.refundId}', 'refundId: ${steps.book.output.refund}'))).toEqual([`WRITE_WITHOUT_LIMIT ${BOOK} limit`, `unknown_field ${REFUND} output.refundId`])
  })

  test('what follows from a mistake is not said a second time', () => {
    // the read is not there: nobody knows what the step gives, and the policy for it is not the point
    expect(codes('refund', swap(REFUND, 'read: get-invoice\n', 'read: get-bill\n'))).toEqual([`UNKNOWN_NAME ${REFUND} steps[1].read`])
    // the file of the read is broken: only this is said
    const broken = codes('refund', swap('ontology/reads/get-invoice.yaml', 'title: Read an invoice\n', ''))
    expect(broken).toEqual(['missing ontology/reads/get-invoice.yaml title'])
    // the action is broken: its step, its policy, the test and the workflow say nothing about it
    expect(codes('refund', swap(BOOK, 'effect: final ', 'effect: forever '))).toEqual([`wrong_value ${BOOK} effect`])
    // a case that is there and cannot be read is no missing one
    const byName = swap('tests/same-for-everybody.yaml', '      - no-reason\n', '      - no-reasons\n')
    expect(codes('lending', byName)).toEqual(['UNKNOWN_NAME tests/same-for-everybody.yaml expect.alike.cases[3]'])
    expect(codes('lending', swap('tests/no-reason.yaml', 'title: Nobody says what it is for\n', ''))).toEqual(['missing tests/no-reason.yaml title'])
    // a circle: what the steps know of each other
    expect(codes('refund', swap(REFUND, '    kind: read\n', '    kind: read\n    after: [decide]\n'))).toEqual([`STEP_CIRCLE ${REFUND} steps[1].after`])
    // one missing file, named by many
    const files = new Map(good('refund'))
    files.delete('connections.yaml')
    expect(checkPackage(files).findings.map(short)).toEqual(['UNKNOWN_NAME ontology/reads/get-invoice.yaml connection'])
    // a name that was misspelt is not missing as well
    expect(codes('refund', swap(BOOK, 'limit: {', 'limits: {'))).toEqual([`unknown_field ${BOOK} limits`])
  })
})

describe('files that nobody can read', () => {
  test('the others are checked anyway', () => {
    const files = changed('refund', swap(BOOK, 'state: approved', 'state: draft'))
    files.set('agents/letter-reader.yaml', bytes('id: letter-reader\ntools: [read:get-invoice\nmodel: "'))
    files.set('policies/refund.cedar', new Uint8Array([0xff, 0xfe, 0x00, 0x41]))
    const found = checkPackage(files).findings.map(short)
    expect(found.filter((one) => one.startsWith('WRITE_NOT_APPROVED'))).toEqual([`WRITE_NOT_APPROVED ${BOOK} state`])
    expect([...new Set(found.map((one) => one.split(' ')[1]))]).toEqual(['agents/letter-reader.yaml', BOOK, 'policies/refund.cedar'])
  })

  test('without its head, its connections or its models', () => {
    const files = new Map(good('refund'))
    files.set('agent-package.yaml', bytes('{'))
    files.set('connections.yaml', bytes('connections: ['))
    files.set('models.yaml', bytes('\u0000'))
    expect([...new Set(checkPackage(files).findings.map(({ file }) => file))]).toEqual(['agent-package.yaml', 'connections.yaml', 'models.yaml'])
  })

  test('nothing at all', () => {
    expect(checkPackage(new Map()).findings.map(short)).toEqual(['missing agent-package.yaml', expect.stringMatching(/^missing /)].slice(0, checkPackage(new Map()).findings.length))
    expect(checkPackage(new Map()).ok).toBe(false)
  })
})

describe('the list', () => {
  test('more than 1,000 findings: the first 200, and how many more there are', () => {
    const steps = Array.from({ length: 190 }, (_, index) => `  - id: s-${index}
    title: Look
    kind: read
    read: nothing-${index}
    with: { a: "\${input.b}", c: "\${steps.x.output}" }`).join('\n')
    const files = new Map(good('complaints'))
    for (let index = 0; index < 4; index++) {
      files.set(`workflows/many-${index}.yaml`, bytes(`id: many-${index}
title: Many
time_zone: Europe/Berlin
case: { key: "\${input.a}" }
triggers: []
input: { type: object, properties: { a: { type: string } }, required: [a] }
steps:
${steps}
deadline: 1d
`))
    }
    const result = checkPackage(files)
    expect(result.errors).toBeGreaterThan(1_000)
    expect(result.findings).toHaveLength(MOST_FINDINGS)
    expect(result.rest).toBe(result.errors + result.warnings - MOST_FINDINGS)
    expect(result.ok).toBe(false)
    // the first 200 of the order, and not any 200
    expect(new Set(result.findings.map(({ file }) => file))).toEqual(new Set(['workflows/many-0.yaml']))
    // an editor asks for more, and the counts stay the same
    const more = checkPackage(files, { most: 1_000 })
    expect(more.findings).toHaveLength(1_000)
    expect(more.findings.slice(0, MOST_FINDINGS)).toEqual(result.findings)
    expect([more.rest, more.errors, more.warnings]).toEqual([result.rest - 800, result.errors, result.warnings])
  })

  test('warnings do not hide an error, wherever it stands (#1716)', () => {
    const reader = 'agents/letter-reader.yaml'
    const files = new Map(good('refund'))
    // five groups of 51 fields with one title
    files.set(reader, bytes(text(files.get(reader)).replace('    amount:', `${Array.from({ length: 5 }, (_, group) => `    g${group}: { type: object, properties: { ${Array.from({ length: 51 }, (_, at) => `f${at}: { type: string, title: Same }`).join(', ')} } }\n`).join('')}    amount:`)))
    const right = checkPackage(files)
    expect([right.ok, right.errors, right.warnings, right.findings.length, right.rest]).toEqual([true, 0, 250, MOST_FINDINGS, 50])

    const workflow = 'workflows/refund.yaml'
    files.set(workflow, bytes(text(files.get(workflow)).replace('agent: letter-reader', 'agent: letter-writer').replace('rule: refund-allowed', 'rule: refund-alowed')))
    const all = checkPackage(files, { most: Infinity })
    const errors = all.findings.filter(({ severity }) => severity === 'error')
    expect([all.ok, all.errors, all.warnings, all.rest]).toEqual([false, errors.length, 250, 0])
    expect(errors.map(({ file }) => file)).toContain(workflow)
    for (const most of [0, 1, errors.length, errors.length + 1, MOST_FINDINGS, 250 + errors.length]) {
      const { findings, rest, ...counts } = checkPackage(files, { most })
      expect(counts).toEqual({ ok: false, errors: errors.length, warnings: 250 })
      expect([findings.length, rest]).toEqual([most, 250 + errors.length - most])
      // all errors that there is room for, then the first warnings, and everything in the order of the files
      const shown = new Set([...errors.slice(0, most), ...all.findings.filter(({ severity }) => severity === 'warning').slice(0, Math.max(0, most - errors.length))])
      expect(findings).toEqual(all.findings.filter((finding) => shown.has(finding)))
    }
    // whoever only asks whether it may be used
    expect(checkPackage(files, { only: 'error' })).toEqual({ ok: false, findings: errors, rest: 250, errors: errors.length, warnings: 250 })
  })

  test('it is sorted by file and line, and the order of the files does not matter', () => {
    const files = good('everything')
    const { findings } = checkPackage(files)
    expect(findings.length).toBeGreaterThan(20)
    const sorted = [...findings].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0)))
    expect(findings).toEqual(sorted)
    const turned = new Map([...files].reverse())
    expect(JSON.stringify(checkPackage(turned))).toBe(JSON.stringify(checkPackage(files)))
  })

  test('warnings alone do not stop a release', () => {
    const example = EXAMPLES.find(({ code }) => code === 'PARALLEL_WRITES')!
    expect(checkPackage(filesWith(good(example.base), example, example.changes))).toMatchObject({ ok: true, errors: 0, warnings: 1 })
  })
})

describe('a package without any action', () => {
  /** Reads only, with several other mistakes. */
  const reads = () => {
    const files = new Map(good('refund'))
    files.delete(BOOK)
    files.delete('tests/small-refund.yaml')
    files.delete('tests/large-refund-refused.yaml')
    files.set('policies/refund.cedar', bytes('permit (principal, action, resource);'))
    const workflow = text(files.get(REFUND))
    files.set(REFUND, bytes(`${workflow.slice(0, workflow.indexOf('  - id: allowed'))}deadline: 10d\n`))
    return files
  }

  test('has none of the safety codes', () => {
    expect(checkPackage(reads()).findings).toEqual([])
    const files = reads()
    files.set('ontology/reads/get-invoice.yaml', bytes(text(files.get('ontology/reads/get-invoice.yaml')).replace('state: approved', 'state: draft').replace('object: invoice', 'object: bill')))
    files.set(REFUND, bytes(text(files.get(REFUND)).replace('rule: refund-allowed', 'rule: refund-alowed').replace('    kind: read\n', '    kind: read\n    after: [nobody]\n')))
    files.set('policies/refund.cedar', bytes('permit (principal == Agent::"nobody", action, resource);'))
    const found = checkPackage(files).findings.map(({ code }) => code)
    expect(found.length).toBeGreaterThan(3)
    expect(found.filter((code) => SAFETY.includes(code))).toEqual([])
  })
})

describe('a test of a rule or an action alone', () => {
  const alone = (tested: string, output: string) => {
    const files = new Map(good('refund'))
    files.set('tests/alone.yaml', bytes(`id: alone\ntitle: Alone\n${tested}\ninput: { amount: "1.00", status: paid }\nexpect: { output: ["${output}"] }\n`))
    return checkPackage(files).findings.map(({ code, path }) => `${code} ${path.join('.')}`)
  }

  test('its expectations are checked against the output of the rule', () => {
    expect(alone('rule: refund-allowed', '${output.allowed} == true')).toEqual([])
    expect(alone('rule: refund-allowed', '${output.alowed} == true')).toEqual(['unknown_field expect.output.0'])
    expect(alone('rule: refund-allowed', "${output.allowed} == 'yes'")).toHaveLength(1)
  })

  test('one that is not there is said once', () => {
    expect(alone('rule: refund-alowed', '${output.allowed} == true')).toEqual(['UNKNOWN_NAME rule'])
    expect(alone('action: book-refunds', '${output.refundId} != null')).toEqual(['UNKNOWN_NAME action'])
  })
})

test('it never throws, whatever a file holds', () => {
  // cut every example at many places, and swap parts of its lines
  let seed = 7
  const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below
  for (let round = 0; round < 200; round++) {
    const base = good((['refund', 'complaints', 'everything', 'credit'] as const)[round % 4]!)
    const files = new Map(base)
    for (let change = 0; change < 3; change++) {
      const name = [...base.keys()][random(base.size)]!
      const lines = text(files.get(name)).split('\n')
      const [a, b] = [random(lines.length), random(lines.length)]
      const kind = random(4)
      if (kind === 0) lines.splice(a, 1 + random(3))
      else if (kind === 1) [lines[a], lines[b]] = [lines[b]!, lines[a]!]
      else if (kind === 2) lines[a] = lines[a]!.replace(/[a-z]+/, ['true', '[]', '{}', '"${"', 'null', '__proto__', 'constructor'][random(7)]!)
      else lines.length = a
      files.set(name, bytes(lines.join('\n')))
    }
    const result = checkPackage(files)
    for (const { fix, message, file } of result.findings) {
      expect(fix.length).toBeGreaterThan(10)
      expect(message.length).toBeGreaterThan(5)
      expect(typeof file).toBe('string')
    }
  }
}, 30_000)
