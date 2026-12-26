import { describe, expect, test } from 'bun:test'
import { describeChanges, type Risk } from '../index.ts'
import { versionOf } from './every-change/index.ts'

const policy = (text: string) => versionOf({ policies: { p: text } })
const changes = (before: string, after: string) => describeChanges(policy(before), policy(after)).changes
const says = (before: string, after: string) => changes(before, after).map(({ key, kind, risk }) => `${risk} ${key} ${kind}`)
const opposite: Record<Risk, Risk> = { riskier: 'safer', safer: 'riskier', neutral: 'neutral', unclear: 'unclear' }
function changed(before: string, after: string, risk: Risk) {
  expect([before, after, ...says(before, after)]).toEqual([before, after, `${risk} policy.statement changed`])
  expect([after, before, ...says(after, before)]).toEqual([after, before, `${opposite[risk]} policy.statement changed`])
}
const permit = (principal = 'principal == Agent::"reader"', action = 'action == Action::"book"', more = '') => `permit (${principal}, ${action}, resource)${more};`

describe('a policy', () => {
  test('that lets more through is riskier', () => {
    changed(permit(), permit('principal'), 'riskier')
    changed(permit(), permit(undefined, 'action'), 'riskier')
    changed(permit(), permit(undefined, 'action in [Action::"book", Action::"pay"]'), 'riskier')
    changed(permit('principal == Role::"a"'), permit('principal in Role::"a"'), 'riskier')
    changed(permit(undefined, undefined, ' when { context.amount < 5 }'), permit(), 'riskier')
    changed(permit(undefined, undefined, ' when { context.a && context.b }'), permit(undefined, undefined, ' when { context.a }'), 'riskier')
    changed(permit(undefined, undefined, ' unless { context.a || context.b }'), permit(undefined, undefined, ' unless { context.b }'), 'riskier')
    changed(permit(), permit().replace('permit', 'forbid'), 'safer')
  })

  test('that forbids more is safer', () => {
    const forbid = (more: string) => `forbid (principal, action == Action::"book", resource)${more};`
    changed(forbid(' when { context.late }'), forbid(''), 'safer')
  })

  test('with other words in its condition, or wider here and narrower there, is not clear', () => {
    changed(permit(undefined, undefined, ' when { context.amount < 5 }'), permit(undefined, undefined, ' when { context.amount < 9 }'), 'unclear')
    changed(permit(), permit('principal', undefined, ' when { context.amount < 5 }'), 'unclear')
    changed(permit(), permit('principal == Agent::"other"'), 'unclear')
  })

  test('comments, spaces, the order of the statements and one condition in two parts are only the form', () => {
    const other = 'permit (principal, action == Action::"look", resource);'
    const same: [string, string][] = [
      [permit(), `// Who books.\n${permit().replaceAll(', ', ' ,\n  ')} // and nobody else\n`],
      [`${permit()}\n${other}`, `${other}\n\n${permit()}`],
      [permit(undefined, undefined, ' when { context.a && context.b }'), permit(undefined, undefined, ' when { context.a } when { context.b }')],
    ]
    for (const [before, after] of same) expect(says(before, after)).toEqual([])
  })

  test('says which statement is new, gone or different, by its name or its head', () => {
    const named = (id: string, amount: number) => `@id("${id}")\n${permit(undefined, undefined, ` when { context.amount < ${amount} }`)}`
    expect(says(`${named('one', 1)}${named('two', 2)}`, `${named('two', 3)}${named('three', 2)}`)).toEqual(['unclear policy.statement changed', 'safer policy.statement removed', 'riskier policy.statement added'])
    const [change] = changes(named('one', 1), named('one', 2))
    expect(change!.inside).toEqual([{ what: 'statement', id: 'one', title: 'permit principal == Agent::"reader", action == Action::"book", resource' }])
    expect(change!.before).toBe(named('one', 1))
    expect(changes(permit(), '// nobody\n')[0]!.inside[0]!.id).toBeUndefined()
  })

  test('a text in quotes with brackets, a semicolon or a comment in it ends nothing', () => {
    const tricky = (text: string) => permit(undefined, undefined, ` when { resource.name == "${text}" }`)
    changed(tricky('a); // } \\" ;'), tricky('b); // } \\" ;'), 'unclear')
    expect(says(tricky('a && b'), tricky('a && b'))).toEqual([])
  })

  test('that nobody can read is one change of the whole text, and is not clear', () => {
    for (const text of ['permit everybody;', 'permit (principal, action);', 'permit (principal, action, resource', 'permit (principal, action, resource) when { a ;', 'allow (principal, action, resource);', '@id("a") ;', 'permit (principal, action, resource) extra;']) {
      expect([text, ...says(permit(), text)]).toEqual([text, 'unclear policy changed'])
    }
  })

  test('a new file counts by what is in it', () => {
    const added = (text: string) => describeChanges(versionOf({}), policy(text)).changes.map(({ key, kind, risk }) => `${risk} ${key} ${kind}`)
    expect(added(permit())).toEqual(['riskier policy added'])
    expect(added(permit().replace('permit', 'forbid'))).toEqual(['safer policy added'])
    expect(added(permit() + permit().replace('permit', 'forbid'))).toEqual(['unclear policy added'])
    expect(added('// nothing yet')).toEqual(['neutral policy added'])
  })
})
