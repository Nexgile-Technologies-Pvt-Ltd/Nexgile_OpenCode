import { describe, expect, test } from 'bun:test'
import { StudioChange, STUDIO_COMPARISON_LIMITS as L, STUDIO_RISKS, STUDIO_CHANGE_KINDS } from '@nexgile/platform-client'
import { CHANGE_KINDS, cutText, RISKS, shorten, wordsBetween } from '@nexgile/agent-spec/changes'
import { compareVersions } from '../compare.ts'
import { ACTION, AGENT, RULE, WORKFLOW, between, edit, keysOf, only, refund, texts, without } from './helpers.ts'

const ids = (list: { first: { id: string }[] }) => list.first.map(({ id }) => id)

describe('what is different between two versions', () => {
  test('the riskier ones come first, then what nobody can say, the rest, and the safer ones; actions before all others', () => {
    let next = edit(refund, WORKFLOW, 'deadline: 48h', 'deadline: 72h')
    next = edit(next, ACTION, 'max: "5000.00"', 'max: "8000.00"')
    next = edit(next, ACTION, 'by: role:finance-lead', 'by: role:clerk')
    next = edit(next, ACTION, 'title: Book a refund', 'title: Pay back')
    next = edit(next, AGENT, 'max_tool_calls: 5', 'max_tool_calls: 3')
    const compared = between([refund, next], 1, 2)
    expect(keysOf(compared)).toEqual(['riskier action.limit changed', 'riskier step.deadline changed', 'unclear approval.by changed', 'neutral entry.title changed', 'safer agent.max_tool_calls changed'])
    expect(compared.total).toEqual({ riskier: 2, unclear: 1, neutral: 1, safer: 1 })
    expect(compared.format).toEqual({ before: 'current', after: 'current' })
    for (const change of compared.changes) expect(StudioChange.safeParse(change).error?.issues).toBeUndefined()
  })

  test('the lines on each side, and what it touches', () => {
    const next = edit(edit(refund, ACTION, 'title: Book a refund\n', 'title: Book a refund\ndescription: Pays it back.\n'), ACTION, 'max: "5000.00"', 'max: "8000.00"')
    const compared = between([refund, next], 1, 2)
    const line = (files: typeof refund) => files[ACTION]!.split('\n').findIndex((text) => text.startsWith('limit:')) + 1
    const change = only(compared, 'action.limit')
    expect(change.line).toEqual({ before: line(refund), after: line(next) })
    expect(line(next)).toBe(line(refund) + 1)
    expect(only(compared, 'entry.description').line).toEqual({ after: 3 })
    const touched = compared.touched[change.touches]!
    expect([ids(touched.agents), ids(touched.workflows), ids(touched.tests).sort()]).toEqual([[], ['refund'], ['large-refund-refused', 'small-refund']])
    expect(touched.workflows.first).toEqual([{ id: 'refund', title: 'Refund a customer' }])
    // the same answer is there once
    expect(compared.touched).toHaveLength(1)
  })

  test('an agent touches itself; a connection what calls it; a policy those that it names; a test itself; the head nothing', () => {
    const touches = (path: string, from: string, to: string) => {
      const compared = between([refund, edit(refund, path, from, to)], 1, 2)
      const { agents, workflows, tests } = compared.touched[compared.changes[0]!.touches]!
      return [ids(agents), ids(workflows), ids(tests).length]
    }
    expect(touches(AGENT, 'timeout: 5m', 'timeout: 6m')).toEqual([['letter-reader'], ['refund'], 2])
    expect(touches('connections.yaml', 'access: itself', 'access: person')).toEqual([['letter-reader'], ['refund'], 2])
    expect(touches('policies/refund.cedar', 'Action::"get-invoice"', 'Action::"get-refund"')).toEqual([['letter-reader'], ['refund'], 2])
    expect(touches('tests/small-refund.yaml', 'title: ', 'title: Now ')).toEqual([[], [], 1])
    expect(touches('agent-package.yaml', 'title: ', 'title: Now ')).toEqual([[], [], 0])
  })

  test('something deleted touches those that used it before', () => {
    const next = edit(without(refund, 'skills/refund-letters/SKILL.md'), AGENT, 'skills:\n  - refund-letters\n', '')
    const compared = between([refund, next], 1, 2)
    expect(ids(compared.touched[only(compared, 'skill').touches]!.agents)).toEqual(['letter-reader'])
  })

  test('the first version: everything is new. Two equal versions: nothing is different', () => {
    const first = between([refund], null, 1)
    expect(first.changes.every(({ kind, by, sure }) => kind === 'added' && by[0] === 1 && sure)).toBe(true)
    expect(first.changes[0]).toMatchObject({ key: 'action', risk: 'riskier', id: 'book-refund', line: { after: 1 } })
    expect(first.format.before).toBeNull()
    expect(between([refund, refund], 1, 2)).toEqual({ changes: [], total: { riskier: 0, unclear: 0, neutral: 0, safer: 0 }, form: [], unreadable: [], touched: [], format: { before: 'current', after: 'current' } })
    // nothing at all on both sides
    expect(between([{}, {}], 1, 2).changes).toEqual([])
  })

  test('only the form, and a file that nobody can read', () => {
    const next = { ...edit(refund, ACTION, 'effect: final            # money that is gone does not come back by itself', 'effect: final'), [RULE]: `${refund[RULE]}more: yes\n` }
    expect(between([refund, next], 1, 2)).toMatchObject({ changes: [], form: [ACTION], unreadable: [{ file: RULE, before: false, after: true }] })
  })

  test('the quote of a source stands beside the values, and in no other value', () => {
    const next = edit(refund, ACTION, 'quote: Refunds above 500 euros need a second person.', 'quote: Refunds above 900 euros need a second person.')
    const change = only(between([refund, next], 1, 2), 'entry.source')
    expect(change.quotes).toEqual({
      before: [{ kind: 'document', ref: 'refund-policy.pdf', text: 'Refunds above 500 euros need a second person.' }],
      after: [{ kind: 'document', ref: 'refund-policy.pdf', text: 'Refunds above 900 euros need a second person.' }],
    })
    expect([change.before, change.after]).toEqual([[{ kind: 'document', ref: 'refund-policy.pdf' }], [{ kind: 'document', ref: 'refund-policy.pdf' }]])
    expect(JSON.stringify(between([refund], null, 1))).not.toContain('need a second person')
    expect(JSON.stringify(between([refund, without(refund, ACTION)], 1, 2))).not.toContain('need a second person')
  })

  test('a text of 20,000 characters: the words that are different, with a little around them', () => {
    // about the longest text that instructions can have
    const long = Array.from({ length: 2_190 }, (_, i) => `word${i}`).join(' ')
    const base = edit(refund, AGENT, '  Do not promise anything to the customer.', `  ${long}`)
    const change = only(between([base, edit(base, AGENT, 'word1300 ', 'never ')], 1, 2), 'agent.instructions')
    expect(change.words!.filter(({ kind }) => kind === 'removed' || kind === 'added')).toEqual([{ kind: 'removed', text: 'word1300' }, { kind: 'added', text: 'never' }])
    expect(change.words!.map(({ kind }) => kind)).toEqual(['gap', 'same', 'removed', 'added', 'same', 'gap'])
    expect([change.before, change.after, change.cut]).toEqual([undefined, undefined, undefined])
    // everything is different: as much as there is room for, and it says so
    const all = only(between([base, edit(base, AGENT, long, long.replaceAll('word', 'term'))], 1, 2), 'agent.instructions')
    expect(all.cut).toBe(true)
    expect(all.words!.reduce((sum, { text }) => sum + text.length, 0)).toBeLessThanOrEqual(L.valueChars)
  })

  test('500 changes, and more than the answer has room for', () => {
    const rows = (n: number, amount: number) => `  rows:\n${Array.from({ length: n }, (_, i) => `    - { id: r${i}, when: { status: paid, amount: { more: "${i * 10 + amount}.00" } }, then: { allowed: true, reason: R${i} } }\n`).join('')}`
    const table = (n: number, amount: number) => ({ ...refund, [RULE]: refund[RULE]!.replace(/  rows:\n[\s\S]*(?=state: approved)/, () => rows(n, amount)) })
    const some = between([table(500, 1), table(500, 2)], 1, 2)
    expect([some.changes.length, some.total.unclear]).toEqual([500, 500])
    // a rule has at most 1,000 rows
    const more = Object.fromEntries(['a', 'b', 'c'].map((id) => [`ontology/rules/${id}.yaml`, 0]))
    const many = (amount: number) => ({ ...refund, ...Object.fromEntries(Object.keys(more).map((path) => [path, table(900, amount)[RULE]!.replace('id: refund-allowed', `id: ${path.slice(15, -5)}`)])) })
    const all = between([many(1), edit(many(2), ACTION, 'max: "5000.00"', 'max: "8000.00"')], 1, 2)
    expect([all.changes.length, all.total.unclear, all.total.riskier, all.changes[0]!.key]).toEqual([L.changes, 2_700, 1, 'action.limit'])
  })

  test('200 files are compared in under a second', () => {
    const files = { ...refund }
    for (let i = 0; Object.keys(files).length < 200; i++) files[`ontology/rules/rule-${i}.yaml`] = refund[RULE]!.replace('id: refund-allowed', `id: rule-${i}`)
    let next = files
    for (let i = 0; i < 50; i++) next = edit(next, `ontology/rules/rule-${i}.yaml`, 'at most 5,000', 'at most 8,000')
    between([files, next], 1, 2)
    const start = performance.now()
    expect(between([files, next], 1, 2).changes).toHaveLength(50)
    expect(performance.now() - start).toBeLessThan(1_000)
  })
})

describe('formats', () => {
  const HEAD = 'agent-package.yaml'
  const old = edit(refund, HEAD, 'nexgile.agents/v1', 'nexgile.agents/v0')
  const migration = { from: 'nexgile.agents/v0', to: 'nexgile.agents/v1', title: 'limit has a field for', change: (files: ReadonlyMap<string, Uint8Array>) => files }

  test('an older format is raised first, so that only what a person changed is a change', () => {
    const next = edit(refund, ACTION, 'max: "5000.00"', 'max: "8000.00"')
    const history = [{ path: ACTION, known: false, start: null, steps: [{ version: 2, content: null }] }]
    const compared = compareVersions({ before: texts(old), after: texts(next), histories: history, backwards: false }, [migration])
    expect(compared.format).toEqual({ before: 'raised', after: 'current' })
    expect(keysOf(compared)).toEqual(['riskier action.limit changed'])
    // the line is the one in the file as it was
    expect(compared.changes[0]!.line.before).toBe(refund[ACTION]!.split('\n').findIndex((text) => text.startsWith('limit:')) + 1)
  })

  test('a format that nobody knows is said, and the head without one is a file with a mistake', () => {
    const newer = edit(refund, HEAD, 'nexgile.agents/v1', 'nexgile.agents/v9')
    expect(between([refund, newer], 1, 2)).toMatchObject({ format: { before: 'current', after: 'unknown' }, changes: [], unreadable: [{ file: HEAD, before: false, after: true }] })
    const none = edit(refund, HEAD, 'format: nexgile.agents/v1\n', '')
    expect(between([refund, none], 1, 2)).toMatchObject({ format: { before: 'current', after: 'current' }, unreadable: [{ file: HEAD, before: false, after: true }] })
    expect(between([refund, without(refund, HEAD)], 1, 2)).toMatchObject({ format: { after: 'current' }, changes: [expect.objectContaining({ key: 'manifest', kind: 'removed' })] })
  })
})

test('a file that is the same in both versions is read once', () => {
  // 1 MB, in which nothing but the reading takes long
  const tests = Object.fromEntries(Array.from({ length: 40 }, (_, one) => {
    const rows = Array.from({ length: 300 }, (_, row) => `      - { id: inv-${row}, customerId: cus-1, total: "${row}.00", description: Desk with drawers }`).join('\n')
    return [`tests/large-${one}.yaml`, `id: large-${one}\ntitle: A large test\nworkflow: refund\nstart:\n  ledgerly:\n    invoices:\n${rows}\ninput: { letter: x }\nexpect: { result: booked }\n`]
  }))
  const large = { ...refund, ...tests }
  const cost = (work: () => void) => Math.min(...Array.from({ length: 3 }, () => {
    const from = process.cpuUsage()
    work()
    const { user, system } = process.cpuUsage(from)
    return user + system
  }))
  // read once too, and everything in it is new
  const first = cost(() => void between([large], null, 1))
  const next = cost(() => expect(between([large, edit(large, ACTION, 'max: "5000.00"', 'max: "8000.00"')], 1, 2).total.riskier).toBe(1))
  // it takes 0.45 times as long, and 0.9 times when both are read whole
  expect(next / first).toBeLessThan(0.65)
}, 60_000)

describe('short values', () => {
  test('small fields stay and long ones go; a text and a list are cut', () => {
    const value = { id: 'a', text: 'x'.repeat(5_000), effect: 'final', steps: Array.from({ length: 100 }, (_, i) => ({ id: `s${i}`, title: 'y'.repeat(50) })) }
    expect(shorten(value, 1_000)).toEqual({ value: { id: 'a', effect: 'final' }, cut: true })
    expect(shorten('z'.repeat(5_000), 100)).toEqual({ value: 'z'.repeat(100), cut: true })
    expect((shorten(value.steps, 1_000).value as unknown[]).length).toBeLessThan(20)
    expect(shorten({ a: null }, 100)).toEqual({ value: { a: null }, cut: false })
    // no half of a character
    expect(cutText('ab😀', 3)).toBe('ab')
  })
  test('the words of two texts make the two texts again when nothing was left out', () => {
    const [a, b] = ['Ask finance about 500 euros, please.', 'Ask the lead about 900 euros.']
    const { words, cut } = wordsBetween(a, b, 4_000)
    const side = (kind: string) => words.filter((piece) => piece.kind === 'same' || piece.kind === kind).map(({ text }) => text).join('')
    expect([side('removed'), side('added'), cut]).toEqual([a, b, false])
  })
  test('the names of risks and kinds are the same as in the package', () => {
    expect([[...STUDIO_RISKS], [...STUDIO_CHANGE_KINDS]]).toEqual([[...RISKS], [...CHANGE_KINDS]])
  })
})
