import { describe, expect, test } from 'bun:test'
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { checkPackage } from '../../check/index.ts'
import { edit, rightOf, undo, type Command } from '../index.ts'
import type { PackageFiles } from '../../files/index.ts'
import { after, difference, done, refund, refused, textIn } from './helpers.ts'

const WHO = { part: 'workflows', id: 'refund' } as const
const POLICIES = 'policies/refund.cedar'
const withText = (files: PackageFiles, path: string, text: string | null) => {
  const next = new Map(files)
  if (text === null) next.delete(path)
  else next.set(path, new TextEncoder().encode(text))
  return next
}
/** The refund example with one more action that nobody may use yet. */
const action = { id: 'send-letter', title: 'Send "the"\nletter', object: 'invoice', input: { type: 'object', properties: {} }, connection: 'finance', effect: 'final' }
const more = after(refund, { do: 'addThing', part: 'actions', id: 'send-letter', value: action })

describe('what a policy can allow', () => {
  test('is seen without a check of the whole package', () => {
    expect(rightOf(refund, WHO, 'book-refund')).toBe('allowed')
    expect(rightOf(more, WHO, 'send-letter')).toBe('nobody')
    expect(rightOf(more, { part: 'agents', id: 'refund' }, 'book-refund')).toBe('nobody')
    expect(rightOf(withText(refund, POLICIES, 'permit (principal, action, resource);\nforbid (principal, action == Action::"book-refund", resource);'), WHO, 'book-refund')).toBe('forbidden')
    expect(rightOf(withText(refund, POLICIES, 'permit (principal'), WHO, 'book-refund')).toBe('unknown')
    expect(rightOf(withText(refund, POLICIES, null), WHO, 'book-refund')).toBe('nobody')
  })
})

describe('a role', () => {
  const role = (id: string) => ({ part: 'roles', id }) as const
  const policies = (text: string) => withText(refund, POLICIES, text)
  test('has the right that a policy gives to everybody, to it, or to a list of roles with it', () => {
    const right = (text: string, id = 'clerk') => rightOf(policies(text), role(id), 'get-invoice')
    expect(right('permit (principal, action == Action::"get-invoice", resource);')).toBe('allowed')
    expect(right('permit (principal in Role::"clerk", action == Action::"get-invoice", resource);')).toBe('allowed')
    expect(right('permit (principal in Role::"clerk", action == Action::"get-invoice", resource);', 'finance')).toBe('nobody')
    expect(right('permit (principal == Workflow::"refund", action == Action::"get-invoice", resource);')).toBe('nobody')
    const list = '// for "Role"\npermit (principal, action == Action::"get-invoice", resource) when { principal in Role::"clerk" || principal in Role::"finance" };\npermit (principal in Role::"boss", action, resource);'
    expect(['clerk', 'finance', 'boss', 'other'].map((id) => right(list, id))).toEqual(['allowed', 'allowed', 'allowed', 'nobody'])
    // a condition that names no role can hold for everybody
    expect(right('permit (principal, action == Action::"get-invoice", resource) when { context.input.amount == 1 };')).toBe('allowed')
    expect(right('permit (principal, action, resource);\nforbid (principal in Role::"clerk", action, resource);')).toBe('forbidden')
  })
  test('gets a policy of its own, once', () => {
    const before = policies('permit (principal == Workflow::"refund", action, resource);\n')
    const after_ = after(before, { do: 'allow', who: role('clerk'), id: 'get-invoice' })
    expect(textIn(after_, POLICIES)).toContain('may use')
    expect(textIn(after_, POLICIES)).toMatch(/\/\/ Whoever has the role "clerk" may use "[^"]+"\.\npermit \(\n {2}principal in Role::"clerk",\n {2}action == Action::"get-invoice",\n {2}resource\n\);\n$/)
    expect(rightOf(after_, role('clerk'), 'get-invoice')).toBe('allowed')
    expect(textIn(after(after_, { do: 'allow', who: role('clerk'), id: 'get-invoice' }), POLICIES)).toBe(textIn(after_, POLICIES))
    // beside several files it stands in one that is named after what they may use
    const two = withText(withText(withText(refund, POLICIES, null), 'policies/a.cedar', '// a\n'), 'policies/b.cedar', '// b\n')
    expect([...after(two, { do: 'allow', who: role('clerk'), id: 'get-invoice' }).keys()].filter((file) => file.startsWith('policies/')).sort()).toEqual(['policies/a.cedar', 'policies/b.cedar', 'policies/get-invoice.cedar'])
  })
})

describe('allowing an action', () => {
  test('adds one policy behind the others, and the check has nothing to say about it any more', () => {
    const edited = done(edit(more, { do: 'allow', who: WHO, id: 'send-letter' }))
    expect(difference(textIn(more, POLICIES), textIn(edited.files, POLICIES))).toMatchInlineSnapshot(`
      [
        "+// "Refund a customer" may use "Send "the" letter".",
        "+permit (",
        "+  principal == Workflow::"refund",",
        "+  action == Action::"send-letter",",
        "+  resource",
        "+);",
        "+",
      ]
    `)
    expect(rightOf(edited.files, WHO, 'send-letter')).toBe('allowed')
    const step: Command = { do: 'addStep', workflow: 'refund', where: { after: 'book' }, step: { id: 'letter', title: 'Letter', kind: 'action', action: 'send-letter' } }
    const codes = (files: PackageFiles) => checkPackage(files, { cedar }).findings.map(({ code }) => code)
    expect(codes(after(more, step))).toContain('WRITE_WITHOUT_RULE')
    expect(codes(after(edited.files, step))).not.toContain('WRITE_WITHOUT_RULE')
    expect(codes(after(edited.files, step)).filter((code) => code.startsWith('POLICY'))).toEqual([])
    const back = undo(edited.files, edited.change)
    expect(back.ok && textIn(back.files, POLICIES)).toBe(textIn(more, POLICIES))
  })

  test('a second time changes nothing', () => {
    const once = after(more, { do: 'allow', who: WHO, id: 'send-letter' })
    expect([...after(once, { do: 'allow', who: WHO, id: 'send-letter' }).keys()]).toEqual([...once.keys()])
    expect(textIn(after(once, { do: 'allow', who: WHO, id: 'send-letter' }), POLICIES)).toBe(textIn(once, POLICIES))
  })

  test('makes the first file of a package without policies, and a file of its own beside several', () => {
    const none = withText(more, POLICIES, null)
    const first = after(none, { do: 'allow', who: WHO, id: 'send-letter' })
    expect(textIn(first, POLICIES)).toStartWith('// "Refund a customer" may use "Send "the" letter".\npermit (')
    const two = withText(withText(withText(more, POLICIES, null), 'policies/a.cedar', '// a\n'), 'policies/b.cedar', '// b\n')
    const beside = after(two, { do: 'allow', who: WHO, id: 'send-letter' })
    expect([...beside.keys()].filter((file) => file.startsWith('policies/')).sort()).toEqual(['policies/a.cedar', 'policies/b.cedar', POLICIES])
    expect(textIn(beside, 'policies/a.cedar')).toBe('// a\n')
  })

  test('is refused where a person has to look at the policies first', () => {
    const forbids = withText(more, POLICIES, 'forbid (principal, action == Action::"send-letter", resource);')
    expect(refused(edit(forbids, { do: 'allow', who: WHO, id: 'send-letter' }))).toMatchObject({ code: 'by_hand' })
    expect(refused(edit(withText(more, POLICIES, 'permit ('), { do: 'allow', who: WHO, id: 'send-letter' }))).toMatchObject({ code: 'unreadable' })
    expect(refused(edit(more, { do: 'allow', who: WHO, id: 'gone' }))).toMatchObject({ code: 'not_there' })
    expect(refused(edit(more, { do: 'allow', who: { part: 'agents', id: 'gone' }, id: 'send-letter' }))).toMatchObject({ code: 'not_there' })
  })
})
