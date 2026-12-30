/** The rules of a package for the texts of its runs (SAF-1) in the form of its head: offered where the switch is on, and in words for people. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit } from '@nexgile/agent-spec/edit'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { groupsOfField } from '@nexgile/agent-spec/new-parts'
import type { Json } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { choiceWord, fieldWord } from '../../form/labels'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const { t } = i18n
const HEAD = 'agent-package.yaml'
const refund = example('refund')
const withRules = (value: Json): PackageFiles => {
  const done = edit(refund, { do: 'setField', file: HEAD, path: ['content_rules'], value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const formOf = (files: PackageFiles, hasContentRules: boolean, path: Array<string | number> = []) => {
  const editing = { files, model: readPackage(files).package, findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(hasContentRules ? ['saf'] : []), run: () => null } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={HEAD} path={path} title="Refunds" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}

describe('the rules for texts in the head of a package', () => {
  test('are offered only where the group is on, and what the package has shows in any case', () => {
    expect(formOf(refund, false)).not.toContain('Rules for texts')
    expect(formOf(refund, true)).toContain('Rules for texts')
    const has = withRules({ data: [{ kinds: ['email'], places: ['to_model'], then: 'hide' }] })
    for (const isOn of [true, false]) expect(formOf(has, isOn)).toContain('Rules for texts')
    expect(groupsOfField('manifest', ['content_rules'])).toEqual(['saf'])
    expect([groupsOfField('manifest', ['title']), groupsOfField('agents', ['content_rules']), groupsOfField('manifest', ['content_rules', 'data'])]).toEqual([undefined, undefined, undefined])
  })

  test('have the words of the page about the content rules, for each field and each choice', () => {
    const word = (path: Array<string | number>, value: unknown) => choiceWord(t, 'manifest', ['content_rules', ...path], value)
    expect([word(['data', 0, 'kinds', 0], 'birth_date'), word(['data', 0, 'places', 0], 'to_model'), word(['data', 0, 'then'], 'ask')]).toEqual(['Dates of birth', 'What models read', 'A person decides'])
    expect([word(['harm', 0, 'kinds', 1], 'self_harm'), word(['harm', 0, 'places', 0], 'input'), word(['harm', 0, 'level'], 'medium')]).toEqual(['Self-harm', 'What comes in', 'Medium'])
    expect([word(['topics', 0, 'then'], 'approval'), word(['own', 0, 'then'], 'refuse')]).toEqual(['The next change waits for a person', 'Refused'])
    const field = (path: Array<string | number>) => fieldWord(t, 'manifest', ['content_rules', ...path])
    expect([field(['data']), field(['data', 0, 'then']), field(['topics', 0, 'about']), field(['harm', 0, 'level']), field(['orders_wait'])]).toEqual(['Personal data and passwords', 'What happens', 'What belongs to it', 'From which level on', 'After a hidden order the next change waits for a person'])
    // what agents speak about, and texts without sense (GRD-5)
    expect([word(['only_topics', 'sure'], 'strict'), word(['only_topics', 'several'], 'refuse'), word(['only_topics', 'then'], 'say'), word(['only_topics', 'away'], 'wait'), word(['sense', 'then'], 'ask_again')]).toMatchInlineSnapshot(`
      [
        "Strict",
        "It answers nothing",
        "The person reads a friendly sentence",
        "The text waits",
        "The person is asked for another text",
      ]
    `)
    expect([field(['only_topics']), field(['only_topics', 'topics']), field(['only_topics', 'sure']), field(['only_topics', 'several']), field(['only_topics', 'says']), field(['only_topics', 'away']), field(['sense']), field(['sense', 'least'])]).toMatchInlineSnapshot(`
      [
        "Only these topics",
        "What the agents speak about",
        "How sure it must be that a text belongs to one of them",
        "A text about two topics, one of them allowed",
        "What the person reads",
        "While nobody can say what a text is about",
        "Texts without sense",
        "From which chance on a text has no sense",
      ]
    `)
    // a field with the same name elsewhere keeps its own words
    expect(fieldWord(t, 'workflows', ['steps', 0, 'rows', 0, 'then'])).not.toBe('What happens')
  })

  test('a rule that cannot be right says why at its place', () => {
    const wrong = withRules({ own: [{ name: 'Price list', pattern: '(', then: 'hide' }] })
    expect(checkPackage(wrong).findings.some(({ path }) => path.join('.').startsWith('content_rules.own.0.pattern'))).toBe(true)
    expect(formOf(wrong, true, ['content_rules', 'own', 0])).toContain('data-field="pattern"')
  })
})
