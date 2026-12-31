/** A step that encrypts, opens, signs or checks a signature (STP-1): what its file may say, what it gives, and what is found before anybody runs it. */
import { describe, expect, test } from 'bun:test'
import { hiddenIn, typeOfData, type ExprType } from '../../expr/index.ts'
import { PROTECT_DOES, PROTECT_WAYS, waysFor } from '../../protect/index.ts'
import { howColumn, outputOfProtect } from '../../protect/output.ts'
import { problemsOf } from '../../schema/__tests__/helpers.ts'
import { PACKAGE_LIMITS, pathText, WorkflowSchema, type DataSchema, type ProtectStep } from '../../schema/index.ts'
import { ProtectInTestSchema } from '../../schema/protect-step.ts'
import { swap } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const [TAKE, RECEIPT] = ['workflows/take-salaries.yaml', 'workflows/take-receipt.yaml']
const step = (more: object) => ({ id: 'lock', title: 'Lock it', kind: 'protect', key: 'our-key', value: '${input.a}', ...more })
const says = (more: object) => problemsOf(WorkflowSchema, { id: 'w', title: 'W', time_zone: 'UTC', case: { key: '${run.id}' }, triggers: [], input: { type: 'object', properties: {} }, steps: [step(more)] })
  .filter(({ path }) => path[0] === 'steps').map(({ path, message }) => `${pathText(path.slice(2))}: ${message}`)
const where = (more: object) => says(more).map((line) => line.split(':')[0])

describe('the file', () => {
  test('each way does what it can, and nothing else', () => {
    for (const does of PROTECT_DOES) {
      for (const way of PROTECT_WAYS) {
        const all = { do: does, way, ...(does === 'check' && { signature: '${input.b}' }) }
        expect([does, way, says(all).length]).toEqual([does, way, waysFor(does).includes(way) ? 0 : 1])
      }
    }
    expect(says({ do: 'sign', way: 'aes-256-gcm' })).toEqual(['way: "aes-256-gcm" encrypts, and signs nothing. For "sign" there are "hmac-sha256", "rsa-sha256", "rsa-pss-sha256", "ed25519", "openpgp".'])
    expect(says({ do: 'encrypt', way: 'des-cbc' })[0]).toContain('Older ways are weak, and are not offered: docs/agents/protect.md')
    expect(says({ do: 'lock', way: 'openpgp' })[0]).toContain('Write one of "encrypt", "decrypt", "sign", "check".')
  })

  test('more than one key, and a signature inside, belong to OpenPGP', () => {
    expect(says({ do: 'encrypt', way: 'openpgp', more_keys: ['a', 'b'], sign_with: 'c' })).toEqual([])
    expect(says({ do: 'decrypt', way: 'openpgp', signed_by: 'c' })).toEqual([])
    expect(says({ do: 'check', way: 'openpgp', more_keys: ['a'] })).toEqual([])
    expect(where({ do: 'encrypt', way: 'aes-256-gcm', more_keys: ['a'], sign_with: 'c' })).toEqual(['more_keys', 'sign_with'])
    expect(where({ do: 'decrypt', way: 'aes-256-gcm', signed_by: 'c' })).toEqual(['signed_by'])
    expect(where({ do: 'decrypt', way: 'openpgp', more_keys: ['a'] })).toEqual(['more_keys'])
    expect(says({ do: 'encrypt', way: 'openpgp', more_keys: ['our-key'] })).toEqual(['more_keys: "our-key" is the key already.'])
    const keys = (count: number) => says({ do: 'encrypt', way: 'openpgp', more_keys: Array.from({ length: count }, (_, at) => `k${at}`) }).length
    expect([PACKAGE_LIMITS.protectKeys, keys(20), keys(21)]).toEqual([20, 0, 1])
  })

  test('a signature is looked at where one stands', () => {
    expect(says({ do: 'check', way: 'ed25519' })).toEqual(['signature: Say where the signature is. Only a message of OpenPGP can have it inside.'])
    expect(says({ do: 'check', way: 'ed25519', fields: ['a'] })).toEqual([])
    expect(says({ do: 'check', way: 'ed25519', fields: ['a'], signature: '${input.b}' })[0]).toContain('each item has its signature in its field "signature"')
    expect(where({ do: 'sign', way: 'ed25519', signature: '${input.b}' })).toEqual(['signature'])
  })

  test('a layout of the partner', () => {
    const order = ['nonce', 'text', 'tag']
    expect(says({ do: 'encrypt', way: 'aes-256-gcm', layout: { as: 'hex', order } })).toEqual([])
    expect(says({ do: 'sign', way: 'ed25519', layout: { as: 'jws' } })).toEqual([])
    expect(where({ do: 'encrypt', way: 'aes-256-gcm', layout: { as: 'jws' } })).toEqual(['layout.as'])
    expect(where({ do: 'encrypt', way: 'rsa-oaep-256', layout: { order } })).toEqual(['layout.order'])
    expect(where({ do: 'encrypt', way: 'openpgp', layout: { as: 'hex' } })).toEqual(['layout'])
    for (const wrong of [['nonce', 'text'], ['nonce', 'text', 'text'], ['nonce', 'text', 'tag', 'tag'], ['iv', 'text', 'tag']]) expect(says({ do: 'encrypt', way: 'aes-256-gcm', layout: { order: wrong } }).length).toBeGreaterThan(0)
  })

  test('what it belongs to, what comes out, who may read it and how the file is called', () => {
    const [AES, OPEN] = [{ do: 'encrypt', way: 'aes-256-gcm' }, { do: 'decrypt', way: 'aes-256-gcm' }]
    expect(says({ ...AES, bound_to: 'contract ${input.a}' })).toEqual([])
    expect(where({ do: 'encrypt', way: 'openpgp', bound_to: 'a' })).toEqual(['bound_to'])
    expect(where({ do: 'sign', way: 'ed25519', bound_to: 'a' })).toEqual(['bound_to'])
    expect(says({ do: 'encrypt', way: 'rsa-oaep-256', bound_to: 'a' })).toEqual([])
    expect(where({ do: 'encrypt', way: 'rsa-oaep-256', bound_to: 'a', layout: { as: 'hex' } })).toEqual(['bound_to'])
    const output = { type: 'object', properties: { a: { type: 'string' } } }
    expect(says({ ...OPEN, output, agents_may_read: ['a'] })).toEqual([])
    expect(says({ ...OPEN, fields: ['a', 'b.c'], agents_may_read: ['a'] })).toEqual([])
    expect(where({ ...OPEN, fields: ['a'], output })).toEqual(['output'])
    expect(where({ ...OPEN, fields: ['a'], agents_may_read: ['b'] })).toEqual(['agents_may_read[0]'])
    expect(where({ ...AES, output, agents_may_read: true })).toEqual(['output', 'agents_may_read'])
    expect(says({ ...OPEN, agents_may_read: false })).toEqual(['agents_may_read: Write "true", or a list of fields: [number, until].'])
    expect(says({ ...OPEN, file_name: 'A' })).toEqual([])
    expect(where({ do: 'sign', way: 'ed25519', file_name: 'A' })).toEqual(['file_name'])
    expect(where({ ...AES, fields: ['a', 'a'] })).toHaveLength(1)
    expect(where({ ...AES, fields: ['a b'] })).toHaveLength(1)
    // a package names a key and never holds one
    for (const key of ['Our Key', 'a_b', '-----BEGIN', '', 'a'.repeat(64)]) expect(where({ ...AES, key })).toEqual(['key'])
  })

  test('what a test encrypts and signs before it begins', () => {
    const one = (more: object) => problemsOf(ProtectInTestSchema, { at: 'a', do: 'encrypt', way: 'aes-256-gcm', key: 'k', ...more }).map(({ path }) => pathText(path))
    expect(one({})).toEqual([])
    expect(one({ do: 'sign', way: 'ed25519', of: 'b' })).toEqual([])
    expect(one({ do: 'sign', way: 'ed25519', fields: ['b'] })).toEqual([])
    expect(one({ do: 'sign', way: 'ed25519' })).toEqual(['of'])
    expect(one({ of: 'b' })).toEqual(['of'])
    expect(one({ do: 'decrypt' })).toEqual(['do'])
    expect(one({ way: 'openpgp', bound_to: 'a' })).toEqual(['bound_to'])
  })
})

const INPUT: DataSchema = { type: 'array', items: { type: 'object', properties: { iban: { type: 'string' }, bank: { type: 'object', properties: { code: { type: 'string' }, name: { type: 'string' } } }, pay: { type: 'string', format: 'decimal' } }, required: ['iban'] } } as DataSchema
const FILE: ExprType = { kind: 'text', isFile: true }
const gives = (more: object, value: ExprType = typeOfData(INPUT)) => outputOfProtect({ ...step({ way: 'openpgp', ...more }) } as ProtectStep, value)
const fieldsOf = (type: ExprType) => (type.kind === 'object' ? Object.keys(type.fields) : [])
const hiddenOf = (type: ExprType) => [...hiddenIn(type)].map(({ path, how, isFile }) => `${path.join('.')} ${how}${isFile ? ' file' : ''}`)

describe('what the step gives', () => {
  test('encrypted: a text, or the same value with some of its fields as texts', () => {
    expect(gives({ do: 'encrypt' })).toMatchObject({ fields: { value: { type: { kind: 'text' } }, key: { type: { kind: 'text' } } } })
    const some = gives({ do: 'encrypt', fields: ['iban', 'bank.code', 'pay'] })
    expect(some).toMatchObject({ fields: { value: { type: { kind: 'list', of: { fields: { iban: { type: { kind: 'text' } }, bank: { type: { fields: { code: { type: { kind: 'text' } }, name: { type: { kind: 'text' } } } } }, pay: { type: { kind: 'text' }, optional: true } } } } } } })
    expect(hiddenOf(some)).toEqual([])
    expect(fieldsOf(gives({ do: 'encrypt' }, FILE))).toEqual(['file', 'name', 'key'])
  })

  test('opened: hidden, apart from what agents may read', () => {
    expect(hiddenOf(gives({ do: 'decrypt' }, { kind: 'text' }))).toEqual(['value opened'])
    expect(hiddenOf(gives({ do: 'decrypt', agents_may_read: true }, { kind: 'text' }))).toEqual(['value readable'])
    expect(hiddenOf(gives({ do: 'decrypt', output: INPUT, agents_may_read: ['bank'] }, { kind: 'text' }))).toEqual(['value.iban opened', 'value.bank.code readable', 'value.bank.name readable', 'value.pay opened'])
    expect(hiddenOf(gives({ do: 'decrypt', fields: ['iban', 'bank.code'], agents_may_read: ['iban'] }))).toEqual(['value.iban readable', 'value.bank.code opened'])
    expect(hiddenOf(gives({ do: 'decrypt' }, FILE))).toEqual(['file opened file'])
    const file = gives({ do: 'decrypt', agents_may_read: ['Personnel Number'], signed_by: 'a' }, FILE)
    expect(fieldsOf(file)).toEqual(['file', 'name', 'key', 'signedBy'])
    const type = file.kind === 'object' ? file.fields.file!.type : null
    expect(type?.kind === 'text' && [howColumn(type, ' personnel number'), howColumn(type, 'IBAN')]).toEqual(['readable', 'opened'])
  })

  test('signed, and looked at', () => {
    expect(fieldsOf(gives({ do: 'sign' }))).toEqual(['signature', 'key'])
    expect(gives({ do: 'sign', fields: ['iban'] })).toMatchObject({ fields: { value: { type: { of: { fields: { signature: { type: { kind: 'text' } }, iban: {} } } } } } })
    expect(fieldsOf(gives({ do: 'check', signature: '${input.b}' }))).toEqual(['valid', 'problem', 'signedBy'])
    expect(fieldsOf(gives({ do: 'check', fields: ['iban'] }))).toEqual(['valid', 'problem', 'signedBy', 'wrong'])
    // a message with its signature inside: what stands in it may be missing, when the signature is wrong
    expect(gives({ do: 'check' }, { kind: 'text' })).toMatchObject({ fields: { value: { optional: true } } })
    expect(gives({ do: 'check' }, FILE)).toMatchObject({ fields: { file: { optional: true, type: { isFile: true } }, name: { optional: true } } })
  })
})

const OPEN = 'agents_may_read: [number, booked]'
const messages = (...given: Parameters<typeof found>) => found(...given).map(({ message }) => message)

describe('the check', () => {
  test('the good package has nothing to say', () => expect(codes('salaries')).toEqual([]))

  test('an opened value is a sign wherever nothing puts it in again', () => {
    // a branch is asked with the true value, and what a person reads is not
    const when = (text: string) => codes('salaries', swap(TAKE, '    title: Write the table\n', `    title: Write the table\n    when: ${text}\n`), swap(TAKE, 'value: ${steps.table.output.file}', 'value: ${input.file}'))
    expect(when('${steps.sums.output.gross} > 100')).toEqual([])
    const signs = (value: string) => codes('salaries', swap(TAKE, 'value: ${steps.answer.output}\n', `value: ${value}\n`))
    expect(signs('${steps.answer.output.gross} * 2')).toEqual([`hidden_value ${TAKE} steps[6].value`])
    expect(signs('lower(join(pick(${steps.sums.output.people}, "name"), ","))')).toEqual([`hidden_value ${TAKE} steps[6].value`])
    // how many there are is no secret, and what is handed on stays hidden
    expect(signs('len(${steps.sums.output.people}) + 1')).toEqual([])
    expect(signs('join(pick(${steps.sums.output.people}, "name"), ",")')).toEqual([])
  })

  test('what a model reads', () => {
    const reads = (from: string, to = '') => found('salaries', swap(RECEIPT, OPEN, from), ...(to ? [swap(RECEIPT, 'booked: "${steps.open.output.value.booked}"', to)] : [])).map(({ severity, code, path }) => `${severity} ${code} ${pathText(path)}`)
    expect(reads('agents_may_read: [number]')).toEqual(['warning OPENED_VALUE_IS_A_SIGN steps[3].with.booked'])
    expect(reads('agents_may_read: true')).toEqual([])
    expect(reads('agents_may_read: [number, bocked]')).toEqual(['error PROTECT_FIELD_NOT_THERE steps[2].agents_may_read[1]', 'warning OPENED_VALUE_IS_A_SIGN steps[3].with.booked'])
    expect(messages('salaries', swap(RECEIPT, OPEN, 'agents_may_read: [number, bocked]'))[0]).toBe('There is no field "bocked" in "output". There are "number", "booked", "account", "amount".')
  })

  test('a file that was opened: its rows are hidden by their columns, and an agent gets it only when it may read all of it', () => {
    const AGENT = (value: string) => `  - { id: tell, title: Tell, kind: agent, agent: note-writer, with: { number: '${value}', booked: 2027-01-31 } }\n  - { id: taken, title:`
    const told = (value: string, may = '') => codes('salaries', swap(TAKE, '  - { id: taken, title:', AGENT(value)), swap(TAKE, '      gross: sum(', '      numbers: join(pick(${steps.sums.output.people}, "number"), ",")\n      small: lower(join(pick(${steps.sums.output.people}, "number"), ","))\n      gross: sum('), ...(may ? [swap(TAKE, '    signed_by: provider-pgp\n', `    signed_by: provider-pgp\n    agents_may_read: ${may}\n`)] : []))
    const NUMBER = '${steps.sums.output.numbers}'
    expect(told(NUMBER)).toEqual([`OPENED_VALUE_IS_A_SIGN ${TAKE} steps[8].with.number`])
    expect(told(NUMBER, '[Personnel number]')).toEqual([])
    expect(told(NUMBER, '[Name]')).toEqual([`OPENED_VALUE_IS_A_SIGN ${TAKE} steps[8].with.number`])
    expect(told('${steps.open.output.file}')).toContain(`OPENED_VALUE_NOT_HERE ${TAKE} steps[8].with.number`)
    expect(told('${steps.open.output.file}', 'true')).not.toContain(`OPENED_VALUE_NOT_HERE ${TAKE} steps[8].with.number`)
    // what was calculated with an opened value is one too, also when one of the columns could be read
    expect(told('${steps.sums.output.small}', '[Personnel number]')).toEqual([`OPENED_VALUE_IS_A_SIGN ${TAKE} steps[8].with.number`])
  })

  test('what does not fit to a file, and to a value', () => {
    const file = (from: string, to: string) => codes('salaries', swap(TAKE, from, to))
    expect(file('    file_name: Salaries ${input.month}.csv\n', '    output: { type: string }\n')).toEqual([`PROTECT_DOES_NOT_FIT ${TAKE} steps[0].output`])
    expect(file('    more_keys: [audit-pgp]\n', '    fields: [a]\n')).toEqual([`PROTECT_DOES_NOT_FIT ${TAKE} steps[4].fields`])
    const AES = (more: string) => codes('salaries', swap(TAKE, '    way: openpgp\n    key: bank-pgp\n    more_keys: [audit-pgp]\n    sign_with: salary-pgp\n', `    way: aes-256-gcm\n    key: bank\n    layout: ${more}\n`))
    expect(AES('{ order: [nonce, text, tag] }')).toEqual([])
    expect(AES('{ order: [tag, nonce, text] }')).toEqual([`PROTECT_DOES_NOT_FIT ${TAKE} steps[4].layout.order`])
    expect(AES('{ as: hex }')).toEqual([`PROTECT_DOES_NOT_FIT ${TAKE} steps[4].layout.as`])
    expect(codes('salaries', swap(TAKE, '    bound_to: salaries ${input.month}\n', '    bound_to: salaries ${input.month}\n    file_name: A\n'))).toEqual([`PROTECT_DOES_NOT_FIT ${TAKE} steps[2].file_name`])
    expect(codes('salaries', swap(TAKE, 'value: ${steps.sums.output.people}\n', 'value: ${input.month}\n'))).toContain(`PROTECT_DOES_NOT_FIT ${TAKE} steps[2].fields`)
    expect(messages('salaries', swap(TAKE, 'fields: [iban]', 'fields: [iban, iban2]'))).toEqual(['There is no field "iban2" in the value. There are "number", "name", "iban", "gross", "net".'])
  })

  test('a signature that is asked about in any way is asked about', () => {
    const asked = (when: string) => codes('salaries', swap(RECEIPT, 'when: "not ${steps.is-right.output.valid}"', `when: "${when}"`))
    expect(asked('is_missing(${input.month})')).toContain(`SIGNATURE_NOT_ASKED ${RECEIPT} steps[0].do`)
    expect(asked('not is_missing(${steps.is-right.output.problem})')).toEqual([])
  })
})

describe('what a test encrypts and signs before it begins', () => {
  const [TAKEN, ACCOUNTS, BOOKED] = ['tests/taken.yaml', 'tests/new-accounts.yaml', 'tests/booked.yaml']
  const wrong = (file: string, from: string, to: string) => found('salaries', swap(file, from, to)).filter(({ file: at }) => at === file).map(({ code, path, message }) => [code, pathText(path), message])

  test('a name that is not there is found before anybody runs it', () => {
    expect(wrong(TAKEN, 'at: file', 'at: fill')).toEqual([['PROTECT_FIELD_NOT_THERE', 'protect[0].at', 'There is no field "fill" in the input. There are "month", "file".']])
    expect(wrong(BOOKED, 'of: receipt', 'of: receit')).toEqual([['PROTECT_FIELD_NOT_THERE', 'protect[1].of', 'There is no field "receit" in the input. There are "month", "receipt", "signature".']])
    expect(wrong(ACCOUNTS, 'fields: [number, iban]', 'fields: [number, account]')).toEqual([['PROTECT_FIELD_NOT_THERE', 'protect[1].fields[1]', expect.stringContaining('There is no field "account" in "changes".')]])
  })

  test('something that is no text, that has nothing in it, or that would lose its text', () => {
    expect(wrong(ACCOUNTS, 'key: new-accounts, fields: [iban]', 'key: new-accounts')).toEqual([['PROTECT_DOES_NOT_FIT', 'protect[0].at', 'What is encrypted is a text, and "changes" is a list.']])
    expect(wrong(ACCOUNTS, 'key: portal-signature, fields: [number, iban]', 'key: portal-signature, of: changes')[0]).toEqual(['PROTECT_DOES_NOT_FIT', 'protect[1].at', 'A signature is a text, and "changes" is a list.'])
    expect(wrong(BOOKED, 'at: signature, do: sign, of: receipt', 'at: receipt, do: sign, of: receipt')).toEqual([['PROTECT_DOES_NOT_FIT', 'protect[1].of', expect.stringContaining('Only OpenPGP can put a signature into the text that it signs.')]])
    expect(wrong(BOOKED, "  receipt: '", "  other: '").filter(([code]) => code!.startsWith('PROTECT'))).toEqual([
      ['PROTECT_DOES_NOT_FIT', 'protect[0].at', 'The input of the test has nothing in "receipt" that could be encrypted.'], ['PROTECT_DOES_NOT_FIT', 'protect[1].of', 'The input of the test has nothing in "receipt" that could be signed.'],
    ])
  })
})
