import { describe, expect, test } from 'bun:test'
import { ActionSchema, addedUpIn, knownPlaceIn, PACKAGE_LIMITS as L, limitsOf, needsApproval, type Action } from '../index.ts'
import { bookRefund, digest, long } from './examples.ts'
import { onlyProblem, places, problemsOf, valid, without } from './helpers.ts'

const action = (change: Record<string, unknown>) => ({ ...bookRefund, ...change })

describe('an action', () => {
  test('the action of the plan is valid', () => {
    valid(ActionSchema, bookRefund)
  })

  test('a field that is left out gives one message for each', () => {
    const fields = ['effect', 'key', 'limit', 'approval', 'check'] as const
    expect(places(ActionSchema, without(bookRefund, ...fields)).sort()).toEqual(fields.map((field) => `${field} missing`).sort())
    for (const field of Object.keys(bookRefund) as (keyof Action)[]) {
      expect(onlyProblem(ActionSchema, without(bookRefund, field), field)).toStartWith(`The field "${field}" is missing. `)
    }
  })

  test('no limit and no approval need a reason', () => {
    expect(onlyProblem(ActionSchema, action({ limit: 'none' }), 'limit')).toContain('Without a limit write { max: none, reason: "why" }')
    expect(onlyProblem(ActionSchema, action({ approval: 'never' }), 'approval')).toContain('Without an approval write { when: never, reason: "why" }')
    expect(onlyProblem(ActionSchema, action({ limit: { max: 'none' } }), 'limit.reason')).toContain('"reason" is missing')
    expect(onlyProblem(ActionSchema, action({ approval: { when: 'never' } }), 'approval.reason')).toContain('"reason" is missing')
    expect(onlyProblem(ActionSchema, action({ limit: { max: 'none', reason: '  ' } }), 'limit.reason')).toContain('empty')
    const free = action({ limit: { max: 'none', reason: 'It only sets a mark.' }, approval: { when: 'never', reason: 'It only sets a mark.' } }) as Action
    valid(ActionSchema, free)
    expect(limitsOf(free)).toEqual([])
    expect(needsApproval(free.approval)).toBe(false)
    expect(needsApproval(bookRefund.approval)).toBe(true)
  })

  test('an amount as a number is refused with what to write', () => {
    expect(onlyProblem(ActionSchema, action({ limit: { ...bookRefund.limit, max: 0.1 } }), 'limit.max')).toContain('Write "0.10".')
    expect(onlyProblem(ActionSchema, action({ limit: { ...bookRefund.limit, max: 5000 } }), 'limit.max')).toContain('Write "5000.00".')
    expect(onlyProblem(ActionSchema, action({ limit: { ...bookRefund.limit, max: '5,000.00' } }), 'limit.max')).toContain('without a separator')
    expect(onlyProblem(ActionSchema, action({ limit: { ...bookRefund.limit, max: '0.00' } }), 'limit.max')).toContain('more than zero')
    expect(onlyProblem(ActionSchema, action({ limit: { ...bookRefund.limit, max: '-1' } }), 'limit.max')).toContain('more than zero')
  })

  test('undo fits the effect', () => {
    expect(onlyProblem(ActionSchema, action({ undo: 'cancel-refund' }), 'undo')).toContain('cannot be taken back')
    expect(onlyProblem(ActionSchema, action({ effect: 'reversible' }), 'undo')).toContain('takes it back')
    expect(onlyProblem(ActionSchema, action({ effect: 'compensated' }), 'undo')).toContain('makes up for it')
    expect(onlyProblem(ActionSchema, action({ effect: 'reversible', undo: 'book-refund' }), 'undo')).toContain('cannot take itself back')
    valid(ActionSchema, action({ effect: 'reversible', undo: 'cancel-refund' }))
    valid(ActionSchema, action({ effect: 'compensated', undo: 'book-invoice' }))
  })

  test('the days of an entry exist and are in order', () => {
    const day = (from: unknown, until: unknown) => action({ valid: { from, until } })
    expect(onlyProblem(ActionSchema, day('2027-02-01', '2027-01-31'), 'valid.until')).toContain('before the first day')
    expect(onlyProblem(ActionSchema, day('01-15', null), 'valid.from')).toContain('year, month and day')
    expect(onlyProblem(ActionSchema, day('2027-02-29', null), 'valid.from')).toContain('no day 2027-02-29')
    expect(onlyProblem(ActionSchema, day('1900-02-29', null), 'valid.from')).toContain('no day')
    expect(onlyProblem(ActionSchema, day(new Date('2027-01-01'), null), 'valid.from')).toContain('Put it in quotes')
    for (const [from, until] of [['2028-02-29', null], ['2000-02-29', '2000-02-29'], ['2027-01-01', '2027-01-01']]) valid(ActionSchema, day(from, until))
  })

  test('limits: money, a count, several, and none of them twice in one', () => {
    const count = { count_of: 'actions', max: 50, per: 'hour', for: 'area' }
    valid(ActionSchema, action({ limit: count }))
    valid(ActionSchema, action({ limit: [bookRefund.limit, count] }))
    expect(limitsOf(action({ limit: [bookRefund.limit, count] }) as Action)).toHaveLength(2)
    expect(limitsOf(bookRefund)).toHaveLength(1)
    // 5000 without "sum_of" must never become 5,000 actions.
    expect(problemsOf(ActionSchema, action({ limit: { max: 5000, per: 'day', for: 'agent' } })).length).toBeGreaterThan(0)
    expect(places(ActionSchema, action({ limit: { ...count, currency: 'EUR' } }))).toEqual(['limit.currency unknown_field'])
    expect(places(ActionSchema, action({ limit: [] }))).toEqual(['limit wrong_value'])
    expect(places(ActionSchema, action({ limit: Array.from({ length: L.limitsOfAction }, () => count) }))).toEqual([])
    expect(places(ActionSchema, action({ limit: Array.from({ length: L.limitsOfAction + 1 }, () => count) }))).toEqual(['limit too_large'])
    expect(problemsOf(ActionSchema, action({ limit: [{ max: 'none', reason: 'x' }] })).length).toBeGreaterThan(0)
  })

  test('what has to stay as it was: where it goes, for whom, how long it is known, and why not', () => {
    const AS_BEFORE = { to: ['${input.iban}'], for: ['${input.supplierId}'], within: '366d' }
    const asBefore = (as_before: unknown, change: object = {}) => action({ approval: { ...bookRefund.approval, ...change, as_before } })
    for (const one of [AS_BEFORE, { ...AS_BEFORE, name: 'payments' }, { ...AS_BEFORE, first: 'fine' }, { ...AS_BEFORE, first: 'ask', within: '1d' }, { ...AS_BEFORE, to: ['${input.bank}', '${input.account}'] }, { to: 'anywhere', reason: 'The bank asks the owner.' }]) valid(ActionSchema, asBefore(one))
    valid(ActionSchema, asBefore(AS_BEFORE, { when: 'always', in_parts: undefined }))
    expect(knownPlaceIn((asBefore(AS_BEFORE) as Action).approval)).toMatchObject({ to: ['${input.iban}'], within: '366d' })
    for (const none of [undefined, { to: 'anywhere', reason: 'Why not.' }]) expect(knownPlaceIn((asBefore(none) as Action).approval)).toBeNull()
    expect(knownPlaceIn({ when: 'never', reason: 'Why not.' })).toBeNull()
    expect(onlyProblem(ActionSchema, asBefore('no'), 'approval.as_before')).toContain('When it may go anywhere, write { to: anywhere, reason: "why" }')
    expect(places(ActionSchema, asBefore({ to: 'anywhere' }))).toEqual(['approval.as_before.reason missing'])
    for (const field of ['to', 'for', 'within']) expect(places(ActionSchema, asBefore({ ...AS_BEFORE, [field]: undefined })).join()).toContain('approval.as_before')
    expect(onlyProblem(ActionSchema, asBefore({ ...AS_BEFORE, within: '23h' }), 'approval.as_before.within')).toContain('a day or longer')
    expect(onlyProblem(ActionSchema, asBefore({ ...AS_BEFORE, within: '367d' }), 'approval.as_before.within')).toContain('at most 366 days')
    expect(onlyProblem(ActionSchema, asBefore({ ...AS_BEFORE, first: 'no' }), 'approval.as_before.first')).toContain('Write "ask" or "fine"')
    expect(onlyProblem(ActionSchema, asBefore({ ...AS_BEFORE, to: ['${input.iban}', '${input.supplierId}'] }), 'approval.as_before.to[1]')).toContain('This stands in "for" too')
    for (const [field, name] of [['to', 'iban'], ['for', 'supplierId']]) expect(onlyProblem(ActionSchema, asBefore({ ...AS_BEFORE, [field!]: [name] }), `approval.as_before.${field}[0]`)).toContain(`Take a field of the input: "\${input.${name}}"`)
    expect(places(ActionSchema, asBefore({ ...AS_BEFORE, for: ['supplier', '${input.supplierId}'] }))).toEqual([])
    for (const field of ['to', 'for']) expect(onlyProblem(ActionSchema, asBefore({ ...AS_BEFORE, [field]: [] }), `approval.as_before.${field}`)).not.toBe('')
  })

  test('small ones that are added up: what, for whom, in which time, and why not', () => {
    const IN_PARTS = { sum_of: '${input.amount}', currency: 'EUR', over: '500.00', within: '30d', same: ['${input.invoiceId}'] }
    const inParts = (in_parts: unknown, change: object = {}) => action({ approval: { ...bookRefund.approval, ...change, in_parts } })
    for (const one of [IN_PARTS, { ...IN_PARTS, name: 'refunds' }, { ...IN_PARTS, currency: undefined, over: '3' }, { ...IN_PARTS, within: '1h' }, { ...IN_PARTS, within: '366d' }, { over: 'none', reason: 'The bank adds them up.' }]) valid(ActionSchema, inParts(one))
    expect(addedUpIn((inParts(IN_PARTS) as Action).approval)).toMatchObject({ over: '500.00', same: ['${input.invoiceId}'] })
    for (const none of [undefined, { over: 'none', reason: 'Why not.' }]) expect(addedUpIn((inParts(none) as Action).approval)).toBeNull()
    expect(onlyProblem(ActionSchema, inParts('no'), 'approval.in_parts')).toContain('When several small ones are fine, write { over: none, reason: "why" }')
    expect(places(ActionSchema, inParts({ over: 'none' }))).toEqual(['approval.in_parts.reason missing'])
    for (const field of ['sum_of', 'within', 'same']) expect(places(ActionSchema, inParts({ ...IN_PARTS, [field]: undefined }))).toEqual([`approval.in_parts.${field} missing`])
    expect(onlyProblem(ActionSchema, inParts({ ...IN_PARTS, within: '59m' }), 'approval.in_parts.within')).toContain('an hour or longer')
    expect(onlyProblem(ActionSchema, inParts({ ...IN_PARTS, within: '367d' }), 'approval.in_parts.within')).toContain('at most 366 days')
    expect(onlyProblem(ActionSchema, inParts({ ...IN_PARTS, same: [] }), 'approval.in_parts.same')).not.toBe('')
    expect(onlyProblem(ActionSchema, inParts(IN_PARTS, { when: 'always' }), 'approval.in_parts')).toContain('Leave "in_parts" out')
  })

  test('who must not decide: an address, or a value that holds one', () => {
    const never = (never_by: unknown) => action({ approval: { ...bookRefund.approval, never_by } })
    for (const one of [['${input.employee}'], ['mia@acme.test', '${input.guests}'], ['${input.name}@acme.test'], undefined]) valid(ActionSchema, never(one))
    for (const wrong of ['role:finance-lead', 'person:mia@acme.test', 'mailto:mia@acme.test', 'Mia']) expect(onlyProblem(ActionSchema, never([wrong]), 'approval.never_by[0]')).not.toBe('')
    expect(onlyProblem(ActionSchema, never(['Mia']), 'approval.never_by[0]')).toContain('email address')
    expect(places(ActionSchema, never([]))).toHaveLength(1)
    expect(places(ActionSchema, never('${input.employee}'))).toContain('approval.never_by wrong_type')
    expect(places(ActionSchema, never(Array.from({ length: L.neverBy + 1 }, (_, at) => `p${at}@acme.test`)))).toEqual(['approval.never_by too_large'])
    expect(problemsOf(ActionSchema, action({ approval: { when: 'never', reason: 'It is small.', never_by: ['mia@acme.test'] } })).length).toBeGreaterThan(0)
  })

  test('approvals: two people, a last end after the deadline, and who may not approve', () => {
    const approval = (change: object) => action({ approval: { ...bookRefund.approval, ...change } })
    valid(ActionSchema, approval({ when: 'always', in_parts: undefined, people: 2, give_up: '96h', own: { reason: 'The branch has one person.' }, together: { max_amount: { amount: '100.00', currency: 'EUR' }, reason: 'Many small ones.' } }))
    expect(onlyProblem(ActionSchema, approval({ give_up: '48h' }), 'approval.give_up')).toContain('longer than the deadline (48h)')
    expect(onlyProblem(ActionSchema, approval({ people: 3 }), 'approval.people')).toContain('One or two')
    expect(onlyProblem(ActionSchema, approval({ stand_in: 'role:finance-lead' }), 'approval.stand_in')).toContain('another role')
    expect(onlyProblem(ActionSchema, approval({ by: 'person:mia@acme.test' }), 'approval.by')).toContain('"role:" and an id')
    expect(places(ActionSchema, approval({ own: {} }))).toEqual(['approval.own.reason missing'])
    // alone about their own request, and never with a second person, who would have to read it too
    const own = { reason: 'It is their own ticket.', only: true }
    valid(ActionSchema, approval({ own }))
    valid(ActionSchema, approval({ people: 1, own }))
    expect(onlyProblem(ActionSchema, approval({ people: 2, own }), 'approval.own.only')).toContain('cannot say yes twice')
    expect(onlyProblem(ActionSchema, approval({ own: { ...own, only: false } }), 'approval.own.only')).toContain('leave it out')
    expect(places(ActionSchema, approval({ together: { max_amount: { amount: '100.00', currency: 'EUR' } } }))).toEqual(['approval.together.reason missing'])
    expect(onlyProblem(ActionSchema, approval({ deadline: '30s' }), 'approval.deadline')).toContain('between one minute')
    expect(onlyProblem(ActionSchema, approval({ deadline: '1m', give_up: '367d' }), 'approval.give_up')).toContain('366 days')
    valid(ActionSchema, approval({ deadline: '1m', give_up: '366d' }))
    expect(places(ActionSchema, action({ approval: { when: 'never', reason: 'x', by: 'role:a' } }))).toEqual(['approval.by unknown_field'])
  })

  test('which part of the time counts for an approval, and a day of work is no 24 hours', () => {
    const approval = (change: object) => action({ approval: { ...bookRefund.approval, ...change } })
    valid(ActionSchema, approval({ clock: 'working_days', deadline: '2d', give_up: '96h' }))
    valid(ActionSchema, approval({ clock: 'working_hours', deadline: '90m', give_up: '2000h' }))
    expect(onlyProblem(ActionSchema, approval({ clock: 'always' }), 'approval.clock')).toContain('Without this field all of the time counts')
    expect(onlyProblem(ActionSchema, approval({ clock: 'working_hours', deadline: '2d', give_up: '60h' }), 'approval.deadline')).toContain('"16h" are 2 days of eight hours')
    expect(onlyProblem(ActionSchema, approval({ clock: 'working_hours', deadline: '8h', give_up: '2d' }), 'approval.give_up')).toContain('"16h" are 2 days')
    expect(onlyProblem(ActionSchema, approval({ clock: 'working_hours', deadline: '8h', give_up: '2001h' }), 'approval.give_up')).toContain('at most 2000 hours of work')
    // the time of those outside goes by the same clock
    const mail = { texts: { en: { subject: 'A', text: 'B' } } }
    const outside = (times: object) => approval({ clock: 'working_hours', deadline: '24h', mail, outside: { people: [{ email: 'a@example.test' }], ...times } })
    valid(ActionSchema, outside({ remind: '8h', end: '16h' }))
    expect(places(ActionSchema, outside({ remind: '8h', end: '1d' }))).toEqual(['approval.outside.end wrong_value'])
    expect(onlyProblem(ActionSchema, outside({ end: '1d' }), 'approval.outside.end')).toContain('"8h" is one day of eight hours')
  })

  test('the call holds no address, no secret and no way out of its path', () => {
    const call = (change: object) => action({ call: { method: 'POST', path: '/refunds', ...change } })
    for (const path of ['https://ledgerly.test/refunds', '//ledgerly.test/refunds']) expect(onlyProblem(ActionSchema, call({ path }), 'call.path')).toContain('Write only the path')
    expect(onlyProblem(ActionSchema, call({ path: 'refunds' }), 'call.path')).toContain('"/refunds"')
    for (const path of ['/a/../b', '/a/%2e%2e/b', '/a/..', '/./a']) expect(onlyProblem(ActionSchema, call({ path }), 'call.path')).toContain('".."')
    expect(onlyProblem(ActionSchema, call({ path: '/a?b=1' }), 'call.path')).toContain('query')
    expect(onlyProblem(ActionSchema, call({ path: '/a/${input.b}' }), 'call.path')).toContain('without a dollar sign')
    expect(onlyProblem(ActionSchema, call({ path: '/a/{b-c}' }), 'call.path')).toContain('name of one field')
    expect(onlyProblem(ActionSchema, call({ path: '/a/{b' }), 'call.path')).toContain('name of one field')
    expect(onlyProblem(ActionSchema, call({ path: '/a b' }), 'call.path')).toContain('no spaces')
    expect(onlyProblem(ActionSchema, call({ token: 'x' }), 'call.token')).toContain('A secret never stands in a package')
    expect(onlyProblem(ActionSchema, call({ url: 'x' }), 'call.url')).toContain('settings of the area')
    expect(onlyProblem(ActionSchema, call({ headers: { Authorization: 'x' } }), 'call.headers.Authorization')).toContain('set by the connection')
    expect(onlyProblem(ActionSchema, call({ headers: { 'X-Case': '${input.a}' } }), 'call.headers.X-Case')).toContain('fixed value')
    expect(onlyProblem(ActionSchema, call({ method: 'GET' }), 'call.method')).toContain('"POST"')
    valid(ActionSchema, call({ path: '/customers/{customerId}/refunds', query: { dry: 'false' }, headers: { 'X-Api-Version': '3' }, body: { refund: { amount: '${input.amount}', tags: ['agent', 1, true, null] } }, is_error: "${output.error} != ''" }))
  })

  test('the other ways to call a system', () => {
    valid(ActionSchema, action({ call: { tool: 'create_refund', digest } }))
    valid(ActionSchema, action({ call: { function: 'bookRefund', version: '2.0' } }))
    valid(ActionSchema, action({ call: { table: 'incident', change: 'create', values: { short_description: '${input.title}' } } }))
    valid(ActionSchema, action({ call: { table: 'incident', change: 'update', record: '${input.id}', values: { state: 6 } } }))
    expect(places(ActionSchema, action({ call: { tool: 'create_refund' } }))).toEqual(['call.digest missing'])
    expect(places(ActionSchema, action({ call: { tool: 'create_refund', digest: 'sha256:abc' } }))).toEqual(['call.digest wrong_value'])
    expect(places(ActionSchema, action({ call: { table: 'incident', change: 'update', values: { state: 6 } } }))).toEqual(['call.record wrong_value'])
    expect(places(ActionSchema, action({ call: { table: 'incident', change: 'create', record: 'x', values: { state: 6 } } }))).toEqual(['call.record wrong_value'])
    // A database is only read.
    expect(problemsOf(ActionSchema, action({ call: { query: 'delete from invoices', limit: 1 } })).length).toBeGreaterThan(0)
  })

  test('the key, how it is sent, and the check', () => {
    expect(places(ActionSchema, action({ key: [] }))).toEqual(['key wrong_value'])
    expect(places(ActionSchema, action({ key: Array.from({ length: L.keyParts }, (_, index) => `\${input.f${index}}`) }))).toEqual([])
    expect(places(ActionSchema, action({ key: Array.from({ length: L.keyParts + 1 }, () => 'a') }))).toEqual(['key too_large'])
    for (const key_sent_as of ['none', { header: 'X-Key' }, { field: 'correlation_id' }]) valid(ActionSchema, action({ key_sent_as }))
    expect(onlyProblem(ActionSchema, action({ key_sent_as: 'header' }), 'key_sent_as')).toContain('{ header: Idempotency-Key }')
    expect(places(ActionSchema, action({ key_sent_as: { header: 'Authorization' } }))).toEqual(['key_sent_as.header wrong_value'])
    valid(ActionSchema, action({ check: { read: 'get-refund', with: { invoiceId: '${input.invoiceId}' }, expect: 'true', times: 'len(${output.items})', late: '15m' } }))
    expect(places(ActionSchema, action({ check: { read: 'get-refund', expect: 'true', times: '' } }))).toEqual(['check.times wrong_value'])
    expect(places(ActionSchema, action({ check: { read: 'get-refund' } }))).toEqual(['check.expect missing'])
  })

  test('what happens when somebody has changed it since: a person is asked, or it is done for a reason that is written down', () => {
    const since = (changed_since: unknown) => action({ check: { read: 'get-refund', expect: 'true', changed_since } })
    for (const good of [{ then: 'ask' }, { then: 'ask', reason: 'Finance sets this by hand.' }, { then: 'do_it', reason: 'The stock changes all day.' }]) valid(ActionSchema, since(good))
    expect(onlyProblem(ActionSchema, since({ then: 'do_it' }), 'check.changed_since.reason')).toContain('Say why')
    expect(onlyProblem(ActionSchema, since({ then: 'never' }), 'check.changed_since.then')).toContain('"do_it" when others change this all the time')
    expect(places(ActionSchema, since('ask'))).toEqual(['check.changed_since wrong_type'])
    expect(places(ActionSchema, since({ then: 'ask', role: 'role:lead' }))).toEqual(['check.changed_since.role unknown_field'])
  })

  test('what has to stand there as it was sent, and what may differ, by the names of the own fields', () => {
    const check = (more: object) => action({ check: { read: 'get-refund', expect: 'true', ...more } })
    const [first, second] = Object.keys((action({}) as { input: { properties: object } }).input.properties) as [string, string]
    valid(ActionSchema, check({ same: { [first]: '${output.total}' }, may_differ: { [second]: 'The read shows the whole invoice.' } }))
    expect(onlyProblem(ActionSchema, check({ same: { nobody: '${output.total}' } }), 'check.same.nobody')).toContain(`The action has no field "nobody". Here stand the names of its own fields: ${first}, ${second}`)
    expect(places(ActionSchema, check({ may_differ: { nobody: 'So it is.' } }))).toEqual([expect.stringMatching(/^check\.may_differ\.nobody /)])
    expect(onlyProblem(ActionSchema, check({ same: { [first]: '${output.total}' }, may_differ: { [first]: 'It rounds.' } }), `check.may_differ.${first}`)).toContain('Either it has to be the same, or it may differ.')
    expect(places(ActionSchema, check({ may_differ: { [first]: '' } }))).toHaveLength(1)
    expect(places(ActionSchema, check({ same: 'all' }))).toEqual(['check.same wrong_type'])
  })

  test('the fields that must not have changed', () => {
    valid(ActionSchema, action({ depends_on: ['status', 'open_amount', 'customer-account.country'] }))
    for (const field of ['a.b.c', 'a-b', '*', '']) expect(places(ActionSchema, action({ depends_on: [field] }))).toEqual(['depends_on[0] wrong_value'])
  })

  test('the largest values are valid, and one more is not', () => {
    const quote = { kind: 'document', ref: long(L.value), place: long(L.value), quote: long(L.quote), digest, read_at: '2027-01-31T14:30:00+01:00', found_by: { method: 'model', model: long(L.title), prompt: 'v3' } }
    const largest = action({ id: long(L.id, 'a'), title: long(L.title), description: long(L.description), limit: { ...bookRefund.limit, max: `${long(18, '9')}.999999` }, source: Array.from({ length: L.sources }, () => quote), approved: { by: 'person:mia@acme.test', at: '2027-01-31T14:30:00Z', digest, tested: true, note: long(L.reason) } })
    valid(ActionSchema, largest)
    expect(places(ActionSchema, { ...largest, id: long(L.id + 1, 'a') })).toEqual(['id wrong_value'])
    expect(places(ActionSchema, { ...largest, title: long(L.title + 1) })).toEqual(['title wrong_value'])
    expect(places(ActionSchema, { ...largest, description: long(L.description + 1) })).toEqual(['description wrong_value'])
    expect(places(ActionSchema, { ...largest, limit: { ...bookRefund.limit, max: `1${long(18, '0')}` } })).toEqual(['limit.max wrong_value'])
    expect(places(ActionSchema, { ...largest, source: Array.from({ length: L.sources + 1 }, () => quote) })).toEqual(['source too_large'])
    expect(places(ActionSchema, { ...largest, source: [] })).toEqual(['source wrong_value'])
    expect(places(ActionSchema, action({ source: { ...quote, quote: long(L.quote + 1) } }))).toEqual(['source.quote wrong_value'])
  })
})
