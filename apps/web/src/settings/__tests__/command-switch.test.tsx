/**
 * DOR-9: commands in the comments of pull requests, in the lists of Settings › Git (`CommandSwitch.tsx`) and in the dialog with their limits. Whoever may change
 * them is the route's own check (`git.installation.manage`); the others read whether it is on. What a press does with the platform is in
 * `apps/web/e2e/pull-request-commands.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { render, textOf } from '../../specs/__tests__/fixtures'
import { commandBody, commandForm, commandFormProblems, commandProblem, commandsOf, rebasedCommandForm, type CommandSetting } from '../command-repositories'
import { CommandSwitch } from '../CommandSwitch'
import { commandFunction } from '../pages/git-model'
import { HookValues, type HooksHost } from '../pages/HostHooksDialog'

const words = en as Record<string, string>
const MIA = { userId: '0190b0a0-0000-7000-8000-00000000000a', name: 'Mia Member' }
const ADAM = { userId: '0190b0a0-0000-7000-8000-00000000000b', name: 'Adam Admin' }
const ON: CommandSetting = { isOn: true, budgetUsd: null, actsFor: null, version: 0 }
const OFF: CommandSetting = { ...ON, isOn: false, version: 1 }
const view = (setting: CommandSetting | null, over: { canEdit?: boolean; isBusy?: boolean; archived?: boolean; fullName?: string } = {}) =>
  render(createElement(CommandSwitch, { repository: { fullName: over.fullName ?? 'acme/shop', archived: over.archived ?? false }, setting, canEdit: over.canEdit ?? true, isBusy: over.isBusy ?? false, onTurn: () => {}, onOpen: () => {} }))

describe('the commands of a repository', () => {
  test('on until somebody switches them off: one switch that names its repository, and its limits', () => {
    const on = view(ON)
    expect(on.match(/role="switch"/g)).toHaveLength(1)
    expect(on).toContain('checked=""')
    expect(on).toContain('aria-label="Take commands from the pull request comments of acme/shop"')
    expect(on).toContain('aria-label="Limits of the commands in acme/shop"')
    // the usual needs no words
    expect(on).not.toContain('data-commands-set')
    const off = view(OFF)
    expect(off).not.toContain('checked=""')
    expect(off).not.toContain('data-commands-limits')
  })
  test('what differs from the usual stands below, as long as commands count', () => {
    const both = { ...ON, budgetUsd: 2.5, actsFor: MIA }
    expect(textOf(view(both))).toContain('At most $2.50 each')
    expect(textOf(view(both))).toContain('Unknown people: as Mia Member')
    expect(textOf(view({ ...ON, budgetUsd: 5 }))).toContain('At most $5 each')
    expect(view({ ...ON, budgetUsd: 5 })).not.toContain('Unknown people')
    expect(view({ ...both, isOn: false })).not.toContain('data-commands-set')
  })
  test('a name is text and nothing else', () => {
    const html = view({ ...ON, actsFor: { ...MIA, name: '<img src=x onerror=alert(1)>' } })
    expect(html).not.toContain('<img')
  })
  test('while it is saved it takes no press, and keeps the focus', () => {
    const busy = view(ON, { isBusy: true })
    expect(busy).toContain('aria-disabled="true"')
    expect(busy).not.toContain('disabled=""')
  })
  test('editors and viewers read it, and get nothing to press and no name', () => {
    expect(textOf(view({ ...ON, budgetUsd: 5, actsFor: MIA }, { canEdit: false }))).toBe('On')
    expect(textOf(view(OFF, { canEdit: false }))).toBe('Off')
    expect(view(ON, { canEdit: false })).not.toMatch(/<input|<button/)
  })
  test('nothing is said before it is known, nor of an archived repository', () => {
    expect(view(null)).toBe('')
    expect(view(ON, { archived: true })).toBe('')
  })
  test('a repository that the answer does not name has the usual', () => {
    expect(commandsOf(new Map([['a', OFF]]), 'a')).toEqual(OFF)
    expect(commandsOf(new Map([['a', OFF]]), 'b')).toEqual(ON)
  })
})

describe('the limits of the commands', () => {
  const form = (budget: string, actsFor = '') => ({ budget, actsFor })
  test('only what the person changed is sent, with the version that they saw', () => {
    const before: CommandSetting = { isOn: true, budgetUsd: 5, actsFor: ADAM, version: 3 }
    expect(commandBody(commandForm(before), before)).toEqual({ version: 3 })
    // the person whom another administrator named is not named again
    expect(commandBody(form('2.50', ADAM.userId), before)).toEqual({ budgetUsd: 2.5, version: 3 })
    expect(commandBody(form('  ', ADAM.userId), before)).toEqual({ budgetUsd: null, version: 3 })
    expect(commandBody(form('5', ''), before)).toEqual({ actsFor: null, version: 3 })
    expect(commandBody(form('5.00', MIA.userId), before)).toEqual({ actsFor: MIA.userId, version: 3 })
  })
  test('an amount: what a person may type, and what not', () => {
    const problem = (typed: string) => commandFormProblems(form(typed), 25, 'en').budget
    for (const fine of ['', '   ', '1', '0.01', '25', '2.5', '2,5', ' 7 ', '５']) expect([fine, problem(fine)]).toEqual([fine, undefined])
    for (const wrong of ['abc', '-1', '1e3', '$5', '0.001', 'NaN', '٣.٣.٣']) expect([wrong, problem(wrong)?.key]).toEqual([wrong, 'web.settings.git.commands.form.budgetWrong'])
    // a thousand or a little more than one is asked again, and a thousand is more than one command may cost
    expect([problem('1.234')?.key, problem('1,500')?.key, problem('1 000')?.key]).toEqual(['common.number.twoWaysWhole', 'common.number.twoWays', 'web.settings.git.commands.form.budgetRange'])
    for (const far of ['0', '0.00', '25.01', '99999999']) expect([far, problem(far)]).toEqual([far, { key: 'web.settings.git.commands.form.budgetRange', values: { min: '$0.01', max: '$25' } }])
  })
  test('somebody else saved meanwhile: theirs, with the own change on top', () => {
    const before: CommandSetting = { isOn: true, budgetUsd: 5, actsFor: null, version: 3 }
    const now: CommandSetting = { isOn: true, budgetUsd: 9, actsFor: ADAM, version: 4 }
    expect(rebasedCommandForm(form('5', MIA.userId), before, now)).toEqual({ budget: '9', actsFor: MIA.userId })
    expect(rebasedCommandForm(form('2'), before, now)).toEqual({ budget: '2', actsFor: ADAM.userId })
  })
  test('each refusal has words of its own, at its field where it has one', () => {
    const refused = (status: number, code: string, details?: object) => commandProblem({ status, code, details })
    expect(refused(409, 'conflict', { reason: 'changed_meanwhile' })).toEqual({ key: 'web.settings.git.commands.form.changed', reason: 'changed_meanwhile' })
    expect(refused(409, 'conflict', { reason: 'person_not_possible' }).fieldProblems).toEqual({ actsFor: { key: 'web.settings.git.commands.form.personGone' } })
    expect(refused(422, 'budget_invalid', { max: 10 }).fieldProblems).toEqual({ budget: { key: 'web.settings.git.commands.form.budgetRange', values: { min: '$0.01', max: '$10' } } })
    expect(refused(403, 'forbidden').key).toBe('web.settings.notAllowed')
    expect(refused(403, 'feature_disabled').key).toBe('web.flags.disabled')
    expect(refused(404, 'not_found').key).toBe('web.settings.gone')
    for (const key of ['changed', 'personGone', 'budgetRange', 'budgetWrong']) expect(words[`web.settings.git.commands.form.${key}`]).toBeString()
  })
})

describe('what a connection can do for commands', () => {
  type Connection = Parameters<typeof commandFunction>[1]
  const says = (provider: string, over: Partial<Connection> = {}) => {
    const f = commandFunction(provider, { host: 'git.acme.test', scopes: ['api'], canPush: true, webhook: true, credentialState: 'valid', ...over } as Connection)
    expect(words[f.key]).toBeString()
    return [f.state, f.scope ?? (f.needs ? words[f.needs] : null)]
  }
  test('nobody looks for commands by itself: without the webhook there are none', () => {
    expect(says('gitlab')).toEqual(['works', null])
    expect(says('gitlab', { webhook: false })).toEqual(['webhook', null])
    expect(says('bitbucket', { webhook: false, scopes: [] })).toEqual(['webhook', null])
    expect(says('azure_devops', { scopes: [] })).toEqual(['works', 'Works with the permission Contribute to pull requests'])
    expect(says('azure_devops', { scopes: [], webhook: false })).toEqual(['webhook', null])
    expect(says('gitlab', { relay: { problem: null, webhooks: false } as never })).toEqual(['webhook', null])
    expect(says('gitlab', { relay: { problem: null, webhooks: true } as never, webhook: false })).toEqual(['works', null])
  })
  test('a token that only reads, or is refused, is told as one', () => {
    expect(says('gitlab', { scopes: ['read_api'] })).toEqual(['scope', 'api'])
    expect(says('gitlab', { credentialState: 'invalid' as never })).toEqual(['token', null])
  })
  test('the steps for the webhook name the event of comments, once', () => {
    const made = { url: 'https://nexgile.example.test/api/v1/hooks/x', secretToken: 's' } as never
    for (const host of ['gitlab', 'azure_devops', 'bitbucket', 'bitbucket_server'] as HooksHost[]) {
      const text = (over: object) => textOf(render(createElement(HookValues, { host, made, ...over })))
      expect(text({ hasCommands: true })).toContain('Without it Nexgile does not hear of commands in comments')
      expect(text({ hasCommands: true, hasReview: true })).toBe(text({ hasCommands: true }))
      expect(text({})).not.toContain('commands in comments')
      expect(text({ hasReview: true })).not.toContain('commands in comments')
    }
  })
})
