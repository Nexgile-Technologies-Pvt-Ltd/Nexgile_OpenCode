/**
 * PRQ-6: "Whose name stands on a commit and a pull request?" on the organisation's Git page (`CommitNamesPanel.tsx`). Owners and
 * Admins choose, require it, see how many people have linked an account and remind the others; everybody else reads the choice in
 * words, without numbers. A choice that takes something away from people asks first.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { render, textOf } from '../../specs/__tests__/fixtures'
import { CommitNamesView, takesAway, type Commits, type CommitNamesViewProps } from '../CommitNamesPanel'

const words = en as Record<string, string>
const w = (key: string) => words[`web.settings.git.commitNames.${key}`]!
const nothing = () => {}
const view = (commits: Partial<Commits> = {}, over: Partial<CommitNamesViewProps> = {}) =>
  render(createElement(CommitNamesView, {
    commits: { identity: 'bot', required: false, people: { linked: 18, total: 22 }, ...commits }, canEdit: true, busy: false, said: null, problem: null,
    onChoose: nothing, onRequire: nothing, onRemind: nothing, ...over,
  }))

describe('whose name stands on commits (PRQ-6)', () => {
  test('three choices, a radio group that the heading names, each described by what follows from it', () => {
    const html = view()
    const labelled = /role="radiogroup" aria-labelledby="([^"]+)"/.exec(html)?.[1]
    expect(html).toContain(`<h2 id="${labelled}"`)
    expect(html.match(/type="radio"/g)).toHaveLength(3)
    expect(/<input[^>]*data-choice="commit-names:bot"[^>]*>/.exec(html)?.[0] ?? '').toContain('checked=""')
    for (const key of ['title', 'bot', 'botHint', 'botWithPerson', 'botWithPersonHint', 'person', 'personHint']) expect(textOf(html)).toContain(w(key))
    for (const id of [...html.matchAll(/aria-describedby="([^"]+)"/g)].map(m => m[1])) expect(html).toContain(`id="${id}"`)
  })

  test('with our bot there is nothing to require and nobody to remind; with a name of people there is', () => {
    expect(view()).not.toMatch(/data-commit-names-(required|people|remind)/)
    const beside = view({ identity: 'bot_with_person' })
    expect(beside).not.toContain('data-commit-names-required')
    expect(beside).toContain('data-commit-names-people="18/22"')
    const person = view({ identity: 'person', required: true })
    expect(/<input[^>]*data-commit-names-required[^>]*>/.exec(person)?.[0] ?? '').toContain('checked=""')
    expect(textOf(person)).toContain('18 of 22 people have linked their account')
    expect(person).toContain('data-commit-names-remind')
    expect(view({ identity: 'person', people: { linked: 22, total: 22 } })).not.toContain('data-commit-names-remind')
    expect(textOf(view({ identity: 'person', people: { linked: 0, total: 1 } }))).toContain('0 of 1 person has linked their account')
  })

  test('everybody else reads the choice in words, without a control and without numbers', () => {
    const html = view({ identity: 'person', required: true, people: null }, { canEdit: false })
    expect(html).not.toMatch(/<input|data-commit-names-people|data-commit-names-remind/)
    for (const key of ['person', 'personHint', 'requiredReadOnly', 'whoChanges']) expect(textOf(html)).toContain(w(key))
    expect(html).toContain('href="/account/git-accounts"')
  })

  test('nothing can be pressed while a change is saved, and what was done is said once', () => {
    const busy = view({ identity: 'person' }, { busy: true })
    expect(busy.match(/disabled=""/g)).toHaveLength(5)
    expect(textOf(view({ identity: 'person' }, { said: { kind: 'chosen' } }))).toContain(w('savedPerson'))
    expect(textOf(view({ identity: 'person' }, { said: { kind: 'reminded', people: 4 } }))).toContain('4 people were reminded.')
    expect(textOf(view({ identity: 'person' }, { said: { kind: 'reminded', people: 0 } }))).toContain(w('remindedToday'))
  })

  test('a choice that takes something away from people asks first', () => {
    const now = (identity: Commits['identity'], linked: number): Commits => ({ identity, required: false, people: { linked, total: 5 } })
    expect(takesAway(now('person', 3), 'bot')).toBe('accounts')
    expect(takesAway(now('bot_with_person', 3), 'bot')).toBe('accounts')
    expect(takesAway(now('person', 3), 'bot_with_person')).toBe('access')
    expect(takesAway(now('bot_with_person', 3), 'person')).toBeNull()
    expect(takesAway(now('person', 0), 'bot')).toBeNull()
    expect(takesAway(now('person', 3), 'person')).toBeNull()
  })

  test('nothing is taken while the accounts also say what each person may read, and our bot\'s hint says that they stay', () => {
    const now: Commits = { identity: 'person', required: false, people: { linked: 3, total: 5 } }
    expect(takesAway(now, 'bot', true)).toBeNull()
    expect(takesAway(now, 'bot_with_person', true)).toBeNull()
    expect(textOf(view())).toContain(w('botHint'))
    const stays = textOf(view({}, { accountsStay: true }))
    expect(stays).toContain(w('botHintStays'))
    expect(stays).not.toContain(w('botHint'))
  })
})
