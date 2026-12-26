/** The boxes of a task list had no name: a screen reader said "checkbox" for each. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { I18nextProvider } from 'react-i18next'
import { Markdown } from '../Markdown'

setupI18n()

describe('the boxes of a task list', () => {
  for (const mode of ['minimal', 'full'] as const) {
    test(`say whether the task is done (${mode})`, () => {
      const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><Markdown mode={mode}>{'- [x] Measure\n- [ ] Refuse'}</Markdown></I18nextProvider>)
      const boxes = html.match(/<input[^>]*>/g) ?? []
      expect(boxes.map(box => /aria-label="([^"]*)"/.exec(box)?.[1])).toEqual(['Done', 'Not done'])
    })
  }
})
