/** Steps that encrypt, open, sign and check, in TypeScript (./packages/salaries.ts), say the same as in YAML (packages/agent-spec/fixtures/v1/salaries). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, file, list, role, workflow } from '@nexgile/adk'
import type { BooleanExpr, DecimalExpr, IntegerExpr, ListExpr, StepBuilder, TextExpr } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import salaries from './packages/salaries.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/salaries')

test('three workflows with keys are the same in TypeScript and in YAML', () => {
  const built = build(salaries)
  if (!built.ok) throw new Error(built.problems.map(({ file: at, path, message }) => `${at} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.workflows).toEqual(theirs.package.model.workflows)
  expect(mine.package.model.tests).toEqual(theirs.package.model.tests)
})

const INPUT = { letter: 'text', paper: file(), rows: list({ iban: 'text', pay: 'decimal', bank: { code: 'text', name: 'text' } }), person: { iban: 'text', age: 'integer' } } as const
type W = StepBuilder<typeof INPUT>

/** What a function that writes steps down gives: the steps of the file, or what is wrong. */
function written(describe: (w: W) => unknown): { steps?: any[]; messages: string[] } {
  const one = workflow('one', { timeZone: 'UTC', case: { key: '${run.id}' }, input: INPUT, deadline: '1h' }, (w) => {
    describe(w as unknown as W)
    w.end('done')
  })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('lead'), contents: [one] }))
  if (!built.ok) return { messages: built.problems.map(({ message }) => message) }
  const read = readPackage(built.files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return { steps: read.package.model.workflows.one!.steps, messages: checkPackage(built.files).findings.filter(({ severity }) => severity === 'error').map(({ message }) => message) }
}

describe('a step with a key', () => {
  test('says what was written and no more', () => {
    const { steps, messages } = written((w) => {
      w.encrypt('lock', { value: w.input.letter, way: 'aes-256-gcm', key: 'k' })
      w.decrypt('open', { file: w.input.paper, way: 'openpgp', key: 'k', agentsMayRead: true })
      w.sign('sign', { value: w.input.person, way: 'openpgp', key: 'k', moreKeys: ['l'], onFailure: 'continue' })
      w.checkSignature('look', { file: w.input.paper, signature: w.input.letter, way: 'rsa-pss-sha256', key: 'k', when: w.input.letter.is('a') })
      w.end('no', { when: 'not is_missing(${steps.look.output.valid}) and not ${steps.look.output.valid}' })
    })
    expect(messages).toEqual([])
    const KIND = { kind: 'protect', key: 'k' }
    expect(steps!.slice(0, 4)).toEqual([
      { id: 'lock', title: 'Lock', ...KIND, do: 'encrypt', way: 'aes-256-gcm', value: '${input.letter}' },
      { id: 'open', title: 'Open', ...KIND, do: 'decrypt', way: 'openpgp', value: '${input.paper}', agents_may_read: true },
      { id: 'sign', title: 'Sign', ...KIND, do: 'sign', way: 'openpgp', more_keys: ['l'], value: '${input.person}', on_failure: 'continue' },
      { id: 'look', title: 'Look', ...KIND, do: 'check', way: 'rsa-pss-sha256', value: '${input.paper}', signature: '${input.letter}', when: '${input.letter} == "a"' },
    ])
  })

  test('the types know what comes out: a new file, a text, or the same value with other fields', () => {
    const { messages } = written((w) => {
      const locked = w.encrypt('lock', { value: w.input.rows, fields: ['pay'], way: 'aes-256-gcm', key: 'k' })
      const pays: ListExpr<'text'> = locked.output.value.pick('pay')
      const same: ListExpr<'text'> = locked.output.value.pick('iban')
      const one = w.encrypt('one', { value: w.input.person, fields: ['age'], way: 'aes-256-gcm', key: 'k' })
      const [age, iban]: [TextExpr, TextExpr] = [one.output.value.age, one.output.value.iban]
      const whole: TextExpr = w.encrypt('whole', { value: w.input.person, way: 'aes-256-gcm', key: 'k' }).output.value
      const paper = w.encrypt('paper', { file: w.input.paper, way: 'openpgp', key: 'k' })
      const [file, name, key]: [TextExpr, TextExpr, TextExpr] = [paper.output.file, paper.output.name, paper.output.key]
      const opened = w.decrypt('open', { value: whole, way: 'aes-256-gcm', key: 'k', output: { iban: 'text', age: 'integer', pay: 'decimal' } })
      const [years, pay]: [IntegerExpr, DecimalExpr] = [opened.output.value.age, opened.output.value.pay]
      const by: ListExpr<'text'> = w.decrypt('signed', { value: w.input.letter, way: 'openpgp', key: 'k', signedBy: 'l' }).output.signedBy
      const seals: ListExpr<'text'> = w.sign('seals', { value: w.input.rows, fields: ['iban'], way: 'ed25519', key: 'k' }).output.value.pick('signature')
      const seal: TextExpr = w.sign('seal', { value: w.input.person, fields: ['iban'], way: 'ed25519', key: 'k' }).output.signature
      const look = w.checkSignature('look', { value: w.input.letter, signature: seal, way: 'ed25519', key: 'k' })
      const [valid, problem]: [BooleanExpr, TextExpr] = [look.output.valid, look.output.problem]
      const inside: TextExpr = w.checkSignature('inside', { value: w.input.letter, way: 'openpgp', key: 'k' }).output.value
      w.data('all', () => ({ whole, pays, same, age, iban, file, name, key, years, pay, by, seals, valid, inside, problem }))
      w.end('no', { when: valid.not() })
      // @ts-expect-error: what was encrypted as a whole has no fields
      expect(whole.age).toBeUndefined()
    })
    // the signature that nobody asks about is the only thing that is left to say, and a warning
    expect(messages).toEqual([])
  })

  test('what does not go together is no type, and it says what to write', () => {
    const says = (describe: (w: W) => unknown) => written(describe).messages[0]
    const way = { way: 'aes-256-gcm', key: 'k' } as const
    expect(says((w) => w.encrypt('a', { value: w.input.paper, ...way }))).toContain('write { file: … } in place of { value: … }')
    expect(says((w) => w.encrypt('a', { file: w.input.letter, ...way }))).toContain('write { value: … } in place of { file: … }')
    // @ts-expect-error: one of them
    expect(says((w) => w.encrypt('a', { ...way }))).toContain('works on one thing')
    // @ts-expect-error: a signature is no way to encrypt
    expect(says((w) => w.encrypt('a', { value: w.input.letter, way: 'ed25519', key: 'k' }))).toContain('"ed25519" signs, and encrypts nothing')
    // @ts-expect-error: only OpenPGP has several keys
    expect(says((w) => w.encrypt('a', { value: w.input.letter, ...way, moreKeys: ['l'] }))).toContain('works with one key')
    // the types let a name through that no step has, as everywhere where the rest of the object is looked at
    expect(says((w) => w.decrypt('a', { value: w.input.letter, ...way, signWith: 'l' }))).toContain('signWith')
    // @ts-expect-error: a layout has two fields
    expect(says((w) => w.encrypt('a', { value: w.input.letter, ...way, layout: { form: 'hex' } }))).toContain('form')
  })
})
