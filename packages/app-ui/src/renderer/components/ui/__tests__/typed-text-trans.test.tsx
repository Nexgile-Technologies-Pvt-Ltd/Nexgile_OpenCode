/** #1226: the question before a scheduled task named "Größe & <b>Head</b>" is deleted named it "Größe & &lt;b>Head&lt;/b>". */
import { beforeAll, expect, test } from 'bun:test'
import { initReactI18next } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { setupI18n } from '@nexgile/shared/i18n'
import { TypedTextTrans } from '../typed-text-trans'

beforeAll(() => { setupI18n([initReactI18next]) })

/** What a person reads in the bold part of the sentence; React writes each sign once more as HTML. */
function shownName(name: string): string {
  const html = renderToStaticMarkup(<TypedTextTrans i18nKey="dialog.deleteSchedule.description" values={{ name }} components={{ strong: <strong /> }} />)
  const bold = /^Delete <strong>(.*)<\/strong>\? It will not run again\./.exec(html)?.[1]
  if (bold === undefined) throw new Error(`not one bold name in: ${html}`)
  return bold.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
}

test('a name shows as it was typed, whatever signs it holds', () => {
  for (const name of ['Nightly build', 'Größe & <b>Head</b>', 'a < b', 'a <strong>big</strong> one', '</strong> out', '"quoted" & \'single\'', '&lt; as text', '{{name}}', '$t(common.delete)']) {
    expect(shownName(name)).toBe(name)
  }
})
