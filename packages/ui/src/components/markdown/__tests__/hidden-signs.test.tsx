import { expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { I18nextProvider } from 'react-i18next'
import type { MessageUnderRules } from '@nexgile/core'
import { UnderRulesNote } from '../../chat/UnderRulesNote'
import { Markdown } from '../Markdown'

setupI18n()
const show = (what: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{what}</I18nextProvider>)

it('a sign of a hidden value reads as what was hidden (CTL-13), in every kind of text but code', () => {
  for (const rawHtml of [true, false]) {
    const html = show(<Markdown rawHtml={rawHtml}>{'Mail **[person 1 kfzqt]** and [person 2.1 kfzqt], account [iban 1 kfzqt].\n\n| a |\n|-|\n| [key 1 kfzqt] |\n\n`[email 1 kfzqt]` and [a link](https://example.test) [x] [email 1]'}</Markdown>)
    expect(html.match(/data-hidden="[a-z_]+"/g)).toEqual(['data-hidden="name"', 'data-hidden="name"', 'data-hidden="iban"', 'data-hidden="secret"'])
    expect(html).toContain('>[hidden: name]</mark>')
    expect(html).toContain('>[hidden: name 2.1]</mark>')
    expect(html).toContain('>[hidden: bank account]</mark>')
    expect(html).toContain('[email 1 kfzqt]</code>')
    expect(html).toContain('[x] [email 1]')
  }
  // nobody writes one by hand
  expect(show(<Markdown>{'<hidden-sign data-hidden-kind="nonsense"></hidden-sign>'}</Markdown>)).not.toContain('chat.hidden')
})

it('a message says which rule did what, and whom to ask', () => {
  const note = (underRules: MessageUnderRules) => show(<UnderRulesNote underRules={underRules} />).replace(/<[^>]*>/g, '')
  expect(note({ did: 'hid', rules: ['Keys', 'Mail'], contact: 'Kim' })).toBe('Hidden from the model by the rules “Keys”, “Mail”. Whom to ask: Kim')
  expect(note({ did: 'asks', rules: ['Keys'] })).toBe('Hidden for now: the rule “Keys” asks first.')
  expect(note({ did: 'let_through', rules: ['Keys'], contact: 'Kim' })).toBe('The rule “Keys” asked first, and it went on as it is.')
  expect(note({ did: 'refused', rules: ['Keys'] })).toBe('')
  expect(note({ did: 'hid', rules: [] })).toBe('')
})
