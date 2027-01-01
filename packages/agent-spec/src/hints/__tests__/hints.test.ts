/** What an editor offers while somebody writes: at each kind of place, in a file that is no YAML at that moment, and everywhere in the examples. */
import { describe, expect, test } from 'bun:test'
import { isMap, isScalar, isSeq, parseDocument, type Node, type Scalar } from 'yaml'
import { bytes, good, text } from '../../check/__tests__/helpers.ts'
import { checkPackage } from '../../check/index.ts'
import type { PackageFiles } from '../../files/index.ts'
import { splitMarkdown } from '../../files/read.ts'
import { FITS, PACKAGE_PARTS, partOfPath } from '../../schema/index.ts'
import { largePackage } from '../../check/__tests__/large.ts'
import { aboutAt, hintsAt, type Hint } from '../index.ts'
import { placeAt } from '../place.ts'

const REFUND = 'workflows/refund.yaml'
const READER = 'agents/letter-reader.yaml'
const BOOK = 'ontology/actions/book-refund.yaml'
const RULE = 'ontology/rules/refund-allowed.yaml'
const refund = good('refund')
const everything = good('everything')

/** A file with `from` replaced by `to`, which holds the cursor as "§". */
function ask(files: PackageFiles, path: string, from: string | RegExp, to: string) {
  const before = text(files.get(path))
  const written = before.replace(from, () => to)
  if (written === before) throw new Error(`"${from}" is not in ${path}`)
  const offset = written.indexOf('§')
  const now = written.replace('§', '')
  const found = hintsAt(files, path, now, offset)
  const pick = (label: string): Hint => {
    const hint = found?.hints.find((one) => one.label === label)
    if (!hint) throw new Error(`"${label}" is not offered`)
    return hint
  }
  return {
    found, labels: found?.hints.map(({ label }) => label) ?? [],
    replaced: found && now.slice(found.from, found.to),
    pick,
    /** The file after the person has taken one of them. */
    take: (label: string) => now.slice(0, found!.from) + (pick(label).insert ?? label) + now.slice(found!.to),
  }
}
const checkedWith = (files: PackageFiles, path: string, now: string) => checkPackage(new Map(files).set(path, bytes(now))).findings.map(({ file, line, message }) => `${file}:${line} ${message}`)

describe('files that an agent writes', () => {
  const HELPER = 'agents/helper.yaml'
  test('the templates of the package, and the input of the agent for their places', () => {
    expect(ask(everything, HELPER, '- { template: everything.docx, name', '- { template: §, name').labels).toEqual(['everything.docx', 'everything.html'])
    expect(ask(everything, HELPER, 'with: { orderId: "${input.orderId}"', 'with: { orderId: "${input.§}"').labels).toEqual(expect.arrayContaining(['input', 'input.orderId', 'input.photo']))
    expect(ask(everything, HELPER, 'name: "Order ${input.orderId} in ${run.caseId}"', 'name: "Order ${§}"').labels).toEqual(expect.arrayContaining(['input.orderId', 'run.id', 'run.caseId', 'run.startedAt']))
    // what a program fills of a file of JSON: the fields of its shape
    expect(ask(everything, HELPER, 'required: [orderId, price] }, with: { orderId: "${input.orderId}" }', 'required: [orderId, price] }, with: { §: "${input.orderId}" }').labels).toEqual(['orderId', 'price'])
    // a list that is half written stops nothing
    expect(ask(everything, HELPER, 'templates:\n    - { template: everything.docx', 'templates:\n    - §\n    - { template: everything.docx').labels).toEqual(expect.arrayContaining(['template', 'name']))
  })
})

describe('fields', () => {
  test('a new step begins with what it needs, and a kind that is chosen brings its own fields', () => {
    const first = ask(refund, REFUND, '\n  - id: decide', '\n  - §\n  - id: decide')
    expect(first.labels.slice(0, 3)).toEqual(['id', 'title', 'kind'])
    expect(first.found!.hints.slice(0, 4).map(({ isRequired = false }) => isRequired)).toEqual([true, true, true, false])
    expect(first.pick('id')).toMatchObject({ kind: 'field', insert: 'id: ', type: 'text', about: expect.stringContaining('The name of this step') })
    expect(first.labels).toContain('branches')
    const asking = ask(refund, REFUND, '\n  - id: decide', '\n  - id: more\n    kind: ask\n    §\n  - id: decide')
    expect(asking.labels).toEqual(expect.arrayContaining(['title', 'to', 'question', 'form', 'deadline', 'stand_in']))
    for (const other of ['id', 'kind', 'branches', 'agent', 'with']) expect(asking.labels).not.toContain(other)
  })
  test('the beginning of a name is written over, above another field too', () => {
    const { replaced, labels, take } = ask(refund, REFUND, '    kind: rule\n', '    wh§\n    kind: rule\n')
    expect([replaced, labels.includes('when')]).toEqual(['wh', true])
    expect(take('when')).toContain('    when: \n    kind: rule\n')
  })
  test('a name that has its colon gets no second one', () => {
    const { replaced, take } = ask(refund, REFUND, 'time_zone: Europe', 'ti§_zone: Europe')
    expect(replaced).toBe('ti_zone')
    expect(take('time_zone')).toContain('\ntime_zone: Europe/Berlin\n')
  })
  test('a list and a group begin in a line of their own, two columns further on', () => {
    const { take } = ask(refund, REFUND, '    kind: rule\n', '    kind: rule\n    §\n')
    expect(take('after')).toContain('\n    after:\n      - \n')
    expect(ask(refund, REFUND, 'deadline: 10d', 'deadline: 10d\n§').take('on_failure')).toContain('\non_failure:\n  \n')
  })
  test('behind the name of a group, and between its brackets', () => {
    const behind = ask(refund, REFUND, /retry: .*/, 'retry: §')
    expect(behind.labels).toEqual(['attempts', 'wait', 'errors'])
    expect(behind.take('wait')).toContain('    retry: \n      wait: \n')
    const below = ask(refund, REFUND, /retry: .*/, 'retry:\n      §')
    expect(below.take('wait')).toContain('    retry:\n      wait: \n')
    const between = ask(refund, REFUND, /retry: .*/, 'retry: { attempts: 2, § }')
    expect(between.labels).toEqual(['wait', 'errors'])
    expect(between.take('wait')).toContain('retry: { attempts: 2, wait:  }')
    expect(ask(refund, REFUND, /  - id: from-mailbox[^]*?input:/, '  - id: from-mailbox\n    limit: {\n      §\n    }\ninput:').labels).toContain('at_once')
  })
  test('the input of what a step uses, with what is still missing', () => {
    const { found } = ask(refund, REFUND, '      status: ${steps.invoice.output.status}\n', '      §\n')
    expect(found!.hints).toEqual([{ label: 'status', kind: 'field', insert: 'status: ', title: undefined, about: undefined, isRequired: true, goesOn: true }])
    expect(ask(refund, RULE, 'when: { status: paid, amount: { at_most', 'when: { §, amount: { at_most').labels).toEqual(['status'])
    expect(ask(refund, RULE, 'then: { allowed: true, reason: The invoice is paid. }', 'then: { § }').labels).toEqual(['allowed', 'reason'])
    // of a list, a row gives one item, and rows that are counted give nothing
    const delays = good('delays')
    const rule = (name: string) => `ontology/rules/delay-${name}.yaml`
    expect(ask(delays, rule('reasons'), 'then: { weight: low, reason: It is late. }', 'then: { § }').labels).toEqual(['weight', 'reason'])
    expect(ask(delays, rule('reasons'), 'order: { weight: [high, middle, low] }', 'order: { § }').labels).toEqual(['weight', 'reason'])
    expect(ask(delays, rule('points'), 'then: { points: 10 }', 'then: { § }').labels).toEqual(['points'])
    expect(ask(delays, rule('signs'), 'then: {}', 'then: { § }').labels).toEqual([])
    expect(ask(delays, rule('points'), 'fits: sum', 'fits: §').labels).toEqual([...FITS])
    expect(ask(refund, 'tests/small-refund.yaml', /input:\n(?: .*\n)+/, 'input:\n  §\n').labels).toEqual(['invoiceId', 'letter'])
    expect(ask(everything, 'workflows/everything.yaml', 'input: { orderId: all }', 'input: { § }').labels).toEqual(['orderId'])
  })
  test('the head of a skill, and nothing in its text', () => {
    const skill = 'skills/refund-letters/SKILL.md'
    const { labels, take } = ask(refund, skill, /description: .*\n/, '§\n')
    expect(labels).toEqual(['description', 'license', 'compatibility', 'metadata', 'allowed-tools'])
    expect(take('description')).toMatch(/^---\nname: refund-letters\ndescription: \n---\n/)
    expect(ask(refund, skill, /\n---\n/, '\n---\n§').found).toBeNull()
  })
})

describe('values', () => {
  test('the kinds of a step: the one that its fields speak for is the best', () => {
    const { labels, pick } = ask(refund, REFUND, '    kind: rule\n', '    kind: §\n')
    expect(labels).toHaveLength(25)
    expect([pick('rule').isBest, pick('read').isBest]).toEqual([true, undefined])
    expect(ask(refund, REFUND, '    kind: rule\n    rule: refund-allowed\n', '    kind: re§\n').replaced).toBe('re')
  })
  test('one of several words, yes or no, and a value that YAML would read as another one', () => {
    expect(ask(refund, REFUND, 'errors: any_error', 'errors: §').labels).toEqual(['before_effect', 'any_error'])
    expect(ask(refund, READER, 'mode: read', 'mode: §').labels).toEqual(['read', 'act'])
    expect(ask(refund, REFUND, 'required: true', 'required: §').labels).toEqual(['true', 'false'])
    expect(ask(refund, BOOK, /undo: .*/, 'undo: §').labels).toContain('null')
    expect(ask(refund, RULE, 'currency: EUR', 'currency: §').labels).toContain('EUR')
    expect(ask(refund, REFUND, 'time_zone: Europe/Berlin', 'time_zone: Eur§').labels).toContain('Europe/Berlin')
  })
  test.each(['no', 'on', 'null', 'true'])('an agent with the name `%s` stays a name', (id) => {
    const path = `agents/${id}.yaml`
    const files = new Map(refund).set(path, bytes(text(refund.get(READER)).replace('id: letter-reader', `id: "${id}"`)))
    const now = ask(files, REFUND, 'agent: letter-reader', 'agent: §').take(id)
    expect(now).toContain(`agent: "${id}"\n`)
    expect(checkedWith(files, REFUND, now).filter((finding) => finding.startsWith(REFUND))).toEqual([])
  })
  test('a sentence, a number and a comment have none', () => {
    for (const [from, to] of [[/title: Read the letter/, 'title: §'], [/attempts: 2/, 'attempts: §'], ['# Two letters', '# § letters'], ['id: refund\n', 'id: §\n']] as const) expect(ask(refund, REFUND, from, to).found).toBeNull()
  })
  test('what the input of something else takes', () => {
    const { labels, pick } = ask(refund, REFUND, 'status: ${steps.invoice.output.status}', 'status: §')
    expect(labels.slice(0, 3)).toEqual(['open', 'paid', 'refunded'])
    expect(pick('steps.invoice.output.status')).toMatchObject({ kind: 'reference', insert: '${steps.invoice.output.status}', isBest: true })
  })
})

describe('names', () => {
  test.each([
    [REFUND, 'agent: letter-reader', 'agent: §', ['letter-reader']],
    [REFUND, 'read: get-invoice', 'read: §', ['get-invoice', 'get-refund']],
    [REFUND, 'action: book-refund', 'action: §', ['book-refund']],
    [REFUND, '    kind: rule\n', '    after: [§]\n    kind: rule\n', ['allowed', 'invoice', 'read-letter']],
    [REFUND, '    kind: rule\n', '    after:\n      §\n    kind: rule\n', ['allowed', 'invoice', 'read-letter']],
    [READER, /model: .*/, 'model: §', ['main', 'reserve']],
    [READER, /tools:.*(\n +- .*)*/, 'tools:\n  - §', ['action:book-refund', 'read:get-invoice', 'read:get-refund', 'rule:refund-allowed']],
    [READER, /knows:.*(\n +- .*)*/, 'knows: [§]', ['object:invoice', 'rule:refund-allowed']],
    [BOOK, /connection: .*/, 'connection: §', ['ledgerly']],
    [BOOK, /format: decimal.*/, 'format: decimal, currency_field: § }', ['invoiceId']],
    [BOOK, /read: get-refund/, 'read: §', ['get-invoice', 'get-refund']],
    ['ontology/objects/invoice.yaml', 'key: [invoiceId]', 'key: [§]', ['amount', 'customerId', 'invoiceId', 'status']],
    [RULE, 'required: [amount, status]', 'required: [amount, §]', ['status']],
    ['tests/small-refund.yaml', /result: .*/, 'result: §', ['booked', 'refused']],
    ['policies/refund.cedar', 'Agent::"letter-reader"', 'Agent::"§letter"', ['letter-reader']],
    ['policies/refund.cedar', 'Action::"book-refund"', 'Action::"boo§"', ['book-refund', 'get-invoice', 'get-refund']],
  ])('%s: %s', (path, from, to, names) => {
    const { found, labels } = ask(refund, path, from, to)
    expect([...labels].sort()).toEqual(names)
    expect(found!.hints.every(({ kind }) => kind === 'name')).toBe(true)
  })
  test('only what fits: the connections of a program, and never the thing itself', () => {
    expect(ask(everything, 'workflows/everything.yaml', 'connection: own', 'connection: §').labels).toEqual(['own'])
    // the browser of a computer goes through one of the web
    expect(ask(everything, 'workflows/everything.yaml', 'browser: { connection: pages', 'browser: { connection: §').labels).toEqual(['pages'])
    expect(ask(everything, 'models.yaml', 'reserve: small', 'reserve: §').labels).toEqual(['small'])
    expect(ask(refund, REFUND, 'agent: letter-reader', 'agent: §').pick('letter-reader').title).toBe('Reads the letter of the customer')
  })
  test('nothing for a name in a policy that is no thing of the package', () => {
    expect(ask(refund, 'policies/refund.cedar', 'Agent::"letter-reader"', 'Person::"§"').found).toBeNull()
    expect(ask(refund, 'policies/refund.cedar', 'Agent::"letter-reader"', 'Agent::§').found).toBeNull()
  })
})

describe('references', () => {
  test('what is finished before the step, with its type, and what fits first', () => {
    const { labels, pick, replaced, take } = ask(refund, REFUND, 'amount: ${steps.read-letter.output.amount}\n      status', 'amount: ${steps.re§}\n      status')
    expect(replaced).toBe('steps.re')
    expect(labels).toEqual(expect.arrayContaining(['input.letter', 'run.id', 'steps.invoice.output.customerId']))
    // "decide" is the step itself, and "booked" comes after it
    expect(labels.filter((label) => /decide|book/.test(label))).toEqual([])
    expect(pick('steps.read-letter.output.amount')).toEqual({ label: 'steps.read-letter.output.amount', kind: 'reference', insert: 'steps.read-letter.output.amount', type: 'money', isBest: true })
    expect(pick('steps.invoice.output.customerId')).toMatchObject({ isOptional: true, type: 'text' })
    expect(checkedWith(refund, REFUND, take('steps.read-letter.output.amount'))).toEqual([])
  })
  test('the bracket at the end is written when it is not there', () => {
    expect(ask(refund, REFUND, 'when: ${steps.decide.output.allowed}', 'when: ${§').take('steps.decide.output.allowed')).toContain('when: ${steps.decide.output.allowed}\n')
    expect(ask(refund, REFUND, 'when: ${steps.decide.output.allowed}', 'when: ${steps.§decide.x}').take('steps.decide.output.allowed')).toContain('when: ${steps.decide.output.allowed}\n')
  })
  test('in a condition also the functions, with how they are used', () => {
    const { pick, labels, take } = ask(refund, REFUND, 'when: ${steps.decide.output.allowed}', 'when: not is§')
    expect(pick('is_missing')).toEqual({ label: 'is_missing', kind: 'function', insert: 'is_missing(', title: 'is_missing(${input.field})', about: expect.stringContaining('True when there is no value') })
    expect(labels).toEqual(expect.arrayContaining(['and', 'or', 'not']))
    expect(take('is_missing')).toContain('when: not is_missing(\n')
  })
  test('in the sentence for a person, the check of an action, a cell of a table and an expression of a rule', () => {
    expect(ask(refund, REFUND, 'You get ${steps.read-letter.output.amount} euros', 'You get ${§} euros').labels).toContain('steps.read-letter.output.amount')
    expect(ask(refund, BOOK, /expect: "[^"]*"/, 'expect: "${§}"').labels).toEqual(expect.arrayContaining(['output', 'input']))
    expect(ask(refund, RULE, 'amount: { at_most: "5000.00" }', 'amount: { expr: "${§}" }').labels).toEqual(['input', 'input.amount', 'input.status', 'run.person.email', 'run.person.name', 'run.person.id'])
    expect(ask(refund, REFUND, 'title: Read the letter', 'title: ${§}').found).toBeNull()
  })
  test('between brackets a reference stands in quotes, because YAML would take it for a group', () => {
    const { take } = ask(refund, REFUND, /with:\n {6}invoiceId: .*\n {6}letter: .*/, 'with: { invoiceId: §, letter: "${input.letter}" }')
    const now = take('input.invoiceId')
    expect(now).toContain('with: { invoiceId: "${input.invoiceId}", letter: "${input.letter}" }')
    expect(checkedWith(refund, REFUND, now)).toEqual([])
    expect(ask(refund, REFUND, /with:\n {6}invoiceId: .*\n {6}letter: .*/, 'with: { invoiceId: "§", letter: "${input.letter}" }').take('input.invoiceId')).toContain('{ invoiceId: "${input.invoiceId}",')
  })
  test('an item inside "each", and nothing of the steps in it outside', () => {
    const inside = ask(everything, 'workflows/everything.yaml', '{ id: every-look, title: Look, kind: read, read: one-order, with: { orderId: a } }', '{ id: every-look, title: Look, kind: read, read: one-order, with: { orderId: "${§}" } }')
    expect(inside.labels).toEqual(expect.arrayContaining(['item', 'index']))
    expect(ask(everything, 'workflows/everything.yaml', 'message: "Closed ${input.orderId}."', 'message: "Closed ${§}."').labels.filter((label) => /every-look|^item/.test(label))).toEqual([])
  })
})

describe('half-written files', () => {
  test('steps without a kind, without lists and with wrong values do not take the references away', () => {
    const broken = '  - { id: a, kind: choose }\n  - { id: b, kind: each, items: 3, with: 1 }\n  - { id: c, kind: ask, form: x, question: [] }\n  - { id: d }\n  - 7\n  - { kind: parallel, branches: [1, { id: x }], on_failure: { steps: {} } }\n  - { id: e, kind: code, output: { type: object, properties: { sum: { type: integer }, bad: 1 } }, after: x }\n'
    const { labels } = ask(refund, REFUND, '  - id: invoice\n', `${broken}  - id: invoice\n    when: \${§}\n`)
    expect(labels).toEqual(expect.arrayContaining(['steps.read-letter.output.amount', 'steps.e.output.sum', 'input.letter']))
  })
  test('the name behind "rule" is offered although the kind of the step is not whole', () => {
    const wrong = new Map(refund).set(REFUND, bytes(text(refund.get(REFUND)).replace('kind: rule', 'kind: rul')))
    expect(ask(wrong, REFUND, 'rule: refund-allowed', 'rule: §').labels).toEqual(['refund-allowed'])
    const missing = new Map(refund).set(REFUND, bytes(text(refund.get(REFUND)).replace('    kind: rule\n', '')))
    expect(ask(missing, REFUND, 'rule: refund-allowed', 'rule: §').labels).toEqual(['refund-allowed'])
    // A step of another kind has no such field
    const other = new Map(refund).set(REFUND, bytes(text(refund.get(REFUND)).replace('kind: rule', 'kind: read')))
    expect(ask(other, REFUND, 'rule: refund-allowed', 'rule: §').found).toBeNull()
  })
  test('nonsense never throws, at no place', () => {
    const files = new Map(refund)
    for (const nonsense of ['', '\n\n', '{', '[[[', '- - -', 'steps: {a: [b, {c: ', ': : :', '"', "'\n'", 'steps:\n - id: x\n   with: &a *a\n', '%YAML 9\n---\n!!x y', '\u0000\ud800', 'a:\n\tb: 1', `steps:\n${'  - {}\n'.repeat(50)}`]) {
      for (const path of [REFUND, READER, BOOK, RULE, 'connections.yaml', 'skills/refund-letters/SKILL.md', 'policies/refund.cedar', 'tests/small-refund.yaml', 'nowhere.txt']) {
        files.set(path, bytes(nonsense))
        for (const offset of new Set([0, 1, Math.floor(nonsense.length / 2), nonsense.length])) {
          hintsAt(files, path, nonsense, Math.min(offset, nonsense.length))
          aboutAt(files, path, nonsense, Math.min(offset, nonsense.length))
        }
      }
    }
    const deep = '['.repeat(3_000)
    hintsAt(new Map(files).set(REFUND, bytes(deep)), REFUND, deep, deep.length)
  }, 30_000)
  test('a package without any other file, and a name like a field of every object', () => {
    const { labels } = ask(new Map([[REFUND, refund.get(REFUND)!]]), REFUND, 'agent: letter-reader\n    with:\n', 'agent: constructor\n    with:\n      §\n')
    expect(labels).toEqual([])
  })
})

/** Every name of a field and every value of a file, with the place in its text. */
function words(source: string): { word: Scalar; isName: boolean; path: string }[] {
  const found: { word: Scalar; isName: boolean; path: string }[] = []
  const walk = (node: Node | null, path: string) => {
    if (isMap(node)) {
      for (const { key, value } of node.items) {
        found.push({ word: key as Scalar, isName: true, path })
        walk(value as Node, `${path}.${String((key as Scalar).value)}`)
      }
    } else if (isSeq(node)) node.items.forEach((item) => walk(item as Node, `${path}.*`))
    else if (isScalar(node) && node.source !== undefined) found.push({ word: node, isName: false, path })
  }
  walk(parseDocument(source).contents, '')
  return found
}

describe('everything that the examples say is offered where they say it', () => {
  /** Names that somebody gives: the fields of an input, the things in connections.yaml and models.yaml, what is sent to another system. */
  const FREE = /(?:^|\.)(?:properties|fields|connections|models|output|values|query|headers|body|expressions|then|otherwise|holds|start|input|with|when|rows|columns|things)(?:\.|$)/
  for (const [name, files] of [['refund', refund], ['everything', everything], ['complaints', good('complaints')]] as const) {
    test(name, () => {
      const missing: string[] = []
      let asked = 0
      for (const [path, content] of files) {
        const part = partOfPath(path)!
        const format = PACKAGE_PARTS[part.part].format
        if (format === 'text') continue
        const whole = text(content)
        const { head, headStart } = format === 'markdown' ? splitMarkdown(whole)! : { head: whole, headStart: 0 }
        for (const { word, isName, path: place } of words(head)) {
          if (!isName || FREE.test(place)) continue
          const [from, to] = word.range!
          asked++
          const now = whole.slice(0, headStart + from) + whole.slice(headStart + to)
          const found = hintsAt(files, path, now, headStart + from)
          if (!found?.hints.some(({ label }) => label === String(word.value))) missing.push(`${path}${place}.${String(word.value)}`)
        }
      }
      expect(missing).toEqual([])
      expect(asked).toBeGreaterThan(100)
    }, 60_000)
  }
})

test('what a field means, and what a name stands for', () => {
  const about = (path: string, word: string, files = refund) => {
    const whole = text(files.get(path))
    const start = whole.indexOf(word)
    const found = aboutAt(files, path, whole, start + 1)
    return found && [whole.slice(found.from, found.to), found.title, found.type]
  }
  expect(about(REFUND, 'time_zone')).toEqual(['time_zone', 'time_zone', 'text'])
  expect(about(REFUND, 'attempts')).toEqual(['attempts', 'attempts', 'whole'])
  expect(about(REFUND, 'letter-reader')).toEqual(['letter-reader', 'Reads the letter of the customer', undefined])
  expect(about('skills/refund-letters/SKILL.md', 'description')).toEqual(['description', 'description', 'text'])
  for (const word of ['Refund a customer', 'Two letters', 'any_error']) expect(about(REFUND, word)).toBeNull()
  expect(about('policies/refund.cedar', 'permit')).toBeNull()
})

describe('the place in a text', () => {
  const place = (written: string) => placeAt(written.replace('§', ''), written.indexOf('§'))
  test.each([
    ['a: 1\nb: x§y\n', 'value', ['b'], 'x'],
    ['a: "x§ y"\n', 'value', ['a'], 'x'],
    ['a: [1, §]\n', 'value', ['a', 1], ''],
    ['a:\n  - b: 1\n    c§\n', 'field', ['a', 0], 'c'],
    ['a: { b: 1, § }', 'field', ['a'], ''],
    ['a: 😀 x§', 'value', ['a'], '😀 x'],
    ['§', 'value', [], ''],
  ] as const)('%j', (written, is, path, word) => {
    expect(place(written)).toMatchObject({ is, path: [...path], word })
  })
  test('a text over several lines is long, and a comment is no place', () => {
    expect(place('a: |\n  b§\nc: 1\n')).toMatchObject({ isLong: true, path: ['a'] })
    expect(place('a: 1 # b§\n')).toBeNull()
  })
})

test('5,000 lines are read in a moment', () => {
  const files = largePackage()
  const whole = text(files.get('workflows/large.yaml'))
  const long = `${Array.from({ length: 5_000 - whole.split('\n').length }, (_, line) => `# line ${line}`).join('\n')}\n${whole}`
  const offset = long.lastIndexOf('${steps.') + 8
  const times = Array.from({ length: 5 }, () => {
    const start = performance.now()
    expect(hintsAt(files, 'workflows/large.yaml', long, offset)!.hints.length).toBeGreaterThan(50)
    return performance.now() - start
  }).sort((a, b) => a - b)
  console.log(`hints in 5,000 lines: ${times.map((ms) => ms.toFixed(0)).join(', ')} ms`)
  expect(times[2]!).toBeLessThan(1_000)
})

describe('conditions over rows and formulas', () => {
  const sales = good('sales')
  const [ORDER, TURNOVER] = ['ontology/objects/order.yaml', 'ontology/numbers/turnover.yaml']
  test('a formula gets the columns of its table by their names, and the functions of a formula', () => {
    const inside = ask(sales, TURNOVER, 'sum(net_amount)', 'sum(ne§)')
    expect(inside.replaced).toBe('ne')
    expect(inside.pick('net_amount')).toMatchObject({ kind: 'name', title: 'Net amount', about: 'What the customer pays without tax.' })
    expect(inside.labels).toEqual(expect.arrayContaining(['sum', 'count_different', 'is_missing', 'and']))
    expect(inside.labels).not.toContain('matches')
    expect(checkedWith(sales, TURNOVER, inside.take('net_amount'))).toEqual([])
    expect(ask(sales, TURNOVER, 'state != "cancelled"', 'sta§ != "cancelled"').labels).not.toContain('sum')
  })
  test('the rows of a role can name the person who asks, and a number cannot', () => {
    const person = ask(sales, ORDER, '${person.email}', '${§}')
    expect(person.labels).toEqual(['person.email', 'person.id'])
    expect(checkedWith(sales, ORDER, person.take('person.id'))).toEqual([])
    expect(ask(sales, ORDER, 'where: region == "DE"', 'where: reg§ == "DE"').pick('region').title).toBe('Region')
    expect(ask(sales, TURNOVER, 'state != "cancelled"', '"${§}"').found).toBeNull()
  })
  test('names: the database, the tables that are asked, the columns that hold a day', () => {
    expect(ask(sales, ORDER, 'connection: warehouse', 'connection: §').labels).toEqual(['warehouse'])
    expect(ask(sales, TURNOVER, 'object: order', 'object: §').labels).toEqual(['customer', 'order', 'product'])
    expect(ask(sales, TURNOVER, 'day: order_day', 'day: §').labels).toEqual(['order_day', 'promised_day', 'shipped_day'])
    const values = ask(sales, ORDER, 'column: qty, also: [quantity], agents_may: [show, add_up]', 'column: qty, also: [quantity], agents_may: [§]').labels
    expect(values).toEqual(['show', 'group', 'add_up', 'join'])
  })
  test('a number over a thing gets the other numbers, the tables beside it and their fields, and the tables of rates', () => {
    const customers = good('one-customer')
    const [FREIGHT, SHARE, RATE] = ['ontology/numbers/freight-cost.yaml', 'ontology/numbers/freight-share.yaml', 'ontology/objects/rate.yaml']
    const share = ask(customers, SHARE, 'freight_cost * 100', 'fre§ * 100')
    expect(share.pick('freight_cost')).toMatchObject({ kind: 'name', insert: 'freight_cost' })
    expect(share.labels).toEqual(expect.arrayContaining(['turnover', 'order_line.', 'invoice.', 'sum']))
    expect(share.labels).not.toContain('freight_share')
    expect(checkedWith(customers, SHARE, share.take('freight_cost'))).toEqual([])
    // what stands behind the name of another table are its fields alone, those of a thing by its own names
    const fields = ask(customers, FREIGHT, 'sum(cost)', 'sum(invoice.ne§)')
    expect(fields.replaced).toBe('ne')
    expect(fields.labels).toEqual(expect.arrayContaining(['net_amount', 'state']))
    expect(fields.labels).not.toContain('sum')
    expect(ask(customers, FREIGHT, 'sum(cost)', 'sum(customer.§)').labels).toEqual(expect.arrayContaining(['name', 'account_no', 'kunnr']))
    expect(ask(customers, FREIGHT, 'sum(cost)', 'sum(nothing.§)').labels).toContain('cost')
    expect(ask(customers, FREIGHT, 'object: rate', 'object: §').labels).toEqual(['rate'])
    expect(ask(customers, FREIGHT, 'day: sent_on', 'day: §').labels).toContain('sent_on')
    expect(ask(customers, RATE, 'currency: currency', 'currency: §').labels).toContain('valid_from')
  })
  test('the currency of an amount can stand in a table to which a link leads', () => {
    const customers = good('one-customer')
    const inside = ask(customers, 'ontology/objects/invoice.yaml', 'currency: EUR', 'currency_field: §')
    expect(inside.labels).toEqual(expect.arrayContaining(['state', 'customer.name', 'customer.account_no']))
    for (const other of ['net_amount', 'customer.credit_limit', 'parcel.currency']) expect(inside.labels).not.toContain(other)
    // the other part of the same thing
    expect(ask(customers, 'ontology/objects/order-line.yaml', 'currency_field: parcel.currency', 'currency_field: §').labels.toSorted()).toEqual(['country', 'line_no', 'order_no', 'parcel.country', 'parcel.currency', 'parcel.depot', 'parcel.ref', 'plant'])
    expect(ask(refund, BOOK, /format: decimal.*/, 'format: decimal, currency_field: § }').labels).toEqual(['invoiceId'])
  })
  test('a column with the name of a word of the language', () => {
    const files = new Map(sales).set(ORDER, bytes(text(sales.get(ORDER)).replace('  pieces: {', '  not: { type: boolean, agents_may: [show] }\n  pieces: {')))
    expect(ask(files, TURNOVER, 'state != "cancelled"', 'n§').pick('not').insert).toBe('${row.not}')
  })
})

test('the ready questions of a law are offered under it, those that are there no more, and each kind of find has a name (GRD-4)', () => {
  const offered = (rules: string) => {
    const at = rules.indexOf('|')
    return hintsAt(refund, 'agent-package.yaml', rules.replace('|', ''), at)!.hints
  }
  const questions = offered('content_rules:\n  judged:\n    sets:\n      gdpr:\n        - refuses-rights\n        - |\n')
  expect(questions.map(({ label }) => label)).toEqual(['asks-health-data', 'asks-private-life', 'tells-about-others'])
  expect(questions[0]).toMatchObject({ title: 'Asks for health data that is not needed', about: expect.stringContaining('health') })
  expect(offered('content_rules:\n  judged:\n    sets:\n      |\n').map(({ label }) => label)).toEqual(expect.arrayContaining(['gdpr', 'hipaa', 'pci-dss', 'common']))
  const kinds = offered('content_rules:\n  severity:\n    of:\n      card: critical\n      |\n')
  expect(kinds.map(({ label }) => label)).toEqual(expect.arrayContaining(['iban', 'speaks_to_model', 'legal-advice']))
  expect(kinds.some(({ label }) => label === 'card')).toBe(false)
  expect(offered('content_rules:\n  severity:\n    then:\n      high: |\n').map(({ label }) => label)).toEqual(['note', 'warn', 'ask', 'refuse'])
})
