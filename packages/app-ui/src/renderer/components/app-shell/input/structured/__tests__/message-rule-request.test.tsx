import { expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import i18next from 'i18next'
import { I18nextProvider } from 'react-i18next'
import en from '@nexgile/shared/i18n/locales/en.json'
import type { PermissionRequest as Request } from '../../../../../../shared/types'
import { StructuredInput } from '../../StructuredInput'

const i18n = i18next.createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })

function card(messageRules: Request['messageRules']): string {
  const data: Request = { requestId: 'message-rule-1', sessionId: 's1', toolName: 'message_rule', type: 'message_rule', description: 'x', canRemember: false, messageRules }
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><StructuredInput state={{ type: 'permission', data }} onResponse={() => {}} /></I18nextProvider>)
}

it('says which rules ask (CTL-13), where it stands and what it is about, and offers no lasting yes', () => {
  const one = card({ names: ['Keys <b>'], place: 'command', about: 'cat people.csv' })
  expect(one).toContain('The rule “Keys &lt;b&gt;” of this organisation asks before this goes to a model')
  expect(one).toContain('It stands in what a command printed:')
  expect(one).toContain('cat people.csv')
  expect(one.match(/<button/g)).toHaveLength(2)
  const two = card({ names: ['Keys', 'Mail'], place: 'message' })
  expect(two).toContain('The rules “Keys”, “Mail” of this organisation ask before')
  expect(two).not.toContain('message-rule-about')
  // a place that this app does not know yet
  expect(card({ names: ['Keys'], place: 'moon' })).toContain('It stands in what the agent works with.')
})
