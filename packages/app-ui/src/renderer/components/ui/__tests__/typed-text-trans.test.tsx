/** #1226: the question before a scheduled task named "Größe & <b>Head</b>" is deleted named it "Größe & &lt;b>Head&lt;/b>". */
import { expect, test } from 'bun:test'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { TypedTextTrans } from '../typed-text-trans'

// a provider, and not `initReactI18next`: every file runs in one process, and others show the keys of their texts
setupI18n()

/** What a person reads in the bold part of the sentence; React writes each sign once more as HTML. */
function shownName(name: string): string {
  const html = renderToStaticMarkup(
    <I18nextProvider i18n={i18n}><TypedTextTrans i18nKey="dialog.deleteSchedule.description" values={{ name }} components={{ strong: <strong /> }} /></I18nextProvider>,
  )
  const bold = /^Delete <strong>(.*)<\/strong>\? It will not run again\./.exec(html)?.[1]
  if (bold === undefined) throw new Error(`not one bold name in: ${html}`)
  return bold.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
}

test('a name shows as it was typed, whatever signs it holds', () => {
  for (const name of ['Nightly build', 'Größe & <b>Head</b>', 'a < b', 'a <strong>big</strong> one', '</strong> out', '"quoted" & \'single\'', '&lt; as text', '{{name}}', '$t(common.delete)']) {
    expect(shownName(name)).toBe(name)
  }
})
