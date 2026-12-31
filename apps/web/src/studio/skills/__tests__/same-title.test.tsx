/** Where somebody chooses one of the projects, two with one title can be told apart (#2211). */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { LastChange, sharesTitle } from '../same-title'

setupI18n()
const titled = (...titles: string[]) => titles.map((title) => ({ title }))
const shared = (...titles: string[]) => titled(...titles).filter(sharesTitle(titled(...titles))).map(({ title }) => title)

test('two that people read as the same share a title: capitals, spaces around it and another way to write the same letter do not count', () => {
  expect(shared('Help for customers', 'Refunds', 'Help for customers')).toEqual(['Help for customers', 'Help for customers'])
  expect(shared('Refunds', ' refunds ', 'REFUNDS', 'Refunds 2')).toEqual(['Refunds', ' refunds ', 'REFUNDS'])
  expect(shared('Gr\u00fc\u00dfe', 'Gru\u0308\u00dfe')).toHaveLength(2)
  expect(shared('constructor', 'toString')).toEqual([])
  expect(shared()).toEqual([])
})

test('each then says when it was changed last, to the minute, and by whom when that is known', () => {
  const said = (updatedBy: { id: string; name: string | null } | null) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><LastChange project={{ updatedAt: '2026-12-31T21:40:00.000Z', updatedBy } as never} /></I18nextProvider>).replace(/<[^>]+>/g, '')
  expect(said({ id: 'a', name: 'Adam <b>Admin</b>' })).toMatch(/^Changed .*2026.*\d+:\d\d.* by Adam &lt;b&gt;Admin&lt;\/b&gt;$/)
  for (const nobody of [null, { id: 'a', name: null }]) expect(said(nobody)).toMatch(/^Changed .*2026[^b]*$/)
})
