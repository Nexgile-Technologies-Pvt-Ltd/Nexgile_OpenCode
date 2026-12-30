/** A page that this tab has shown and that is gone now (`was-here.ts`, `NotFoundPage`). */
import { afterEach, describe, expect, test } from 'bun:test'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import NotFoundPage from '../NotFoundPage'
import { PageHomeContext } from '../page-home'
import { forgetShownForTests, nameOfShown, rememberPage } from '../was-here'

setupI18n([])
afterEach(forgetShownForTests)

const drawn = (page: ReactElement) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{page}</I18nextProvider>)

describe('the pages of this tab', () => {
  test('are known by their newest name, and only the last ones', () => {
    rememberPage('/o/acme/specs/SHOP/s/basket', 'Basket')
    rememberPage('/o/acme/specs/SHOP/s/basket', 'Saved basket')
    expect(nameOfShown('/o/acme/specs/SHOP/s/basket')).toBe('Saved basket')
    expect(nameOfShown('/o/acme/specs/SHOP/s/other')).toBeNull()
    for (let n = 0; n < 200; n++) rememberPage(`/o/acme/specs/SHOP/items/SHOP-${n}`, `Item ${n}`)
    expect(nameOfShown('/o/acme/specs/SHOP/s/basket')).toBeNull()
    expect(nameOfShown('/o/acme/specs/SHOP/items/SHOP-0')).toBe('Item 0')
  })
})

describe('Page not found', () => {
  test('says nothing of a page that was not open here, also not where it would belong', () => {
    const page = drawn(<NotFoundPage />)
    expect(page).toContain('Page not found')
    expect(page).toContain('This page does not exist, or you do not have access to it.')
    expect(page).not.toContain('data-page-home')
  })
  test('names what was open here, and leads back to its project', () => {
    // (rendered without a browser, every page has the address "/")
    rememberPage('/', 'Saved <basket>')
    const page = drawn(<PageHomeContext.Provider value={{ href: '/o/acme/specs/SHOP', name: 'Shop & more' }}><NotFoundPage /></PageHomeContext.Provider>)
    expect(page).toContain('“Saved &lt;basket&gt;” was here when you opened it.')
    expect(page).toContain('href="/o/acme/specs/SHOP"')
    expect(page).toContain('Go to Shop &amp; more')
  })
  test('of an organisation that the person is no member of any more says so, and nothing of the page', () => {
    rememberPage('/', 'Saved basket')
    const page = drawn(<PageHomeContext.Provider value={{ href: '/o/acme/specs/SHOP', name: 'Shop' }}><NotFoundPage left="Acme & <Sons>" /></PageHomeContext.Provider>)
    expect(page).toContain('You are not a member of Acme &amp; &lt;Sons&gt; any more')
    expect(page).toContain('Its pages are closed to you, and what you made there stays in it.')
    expect(page).toContain('href="/"')
    expect(page).not.toContain('Saved basket')
    expect(page).not.toContain('Page not found')
  })
  test('tells no name to whoever is out of the whole project', () => {
    rememberPage('/', 'Saved basket')
    const page = drawn(<NotFoundPage wasOpen />)
    expect(page).not.toContain('Saved basket')
    expect(page).not.toContain('data-page-gone')
    expect(page).toContain('This page was open, but you cannot see it any more.')
  })
})
