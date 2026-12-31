/** EAS-3: which list a message is gone through in, by its address, and what that list is called. */
import { beforeAll, describe, expect, test } from 'bun:test'
import i18n, { type TFunction } from 'i18next'
import type { Theme } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { listOfSearch, nameOfList, pathOfList, searchOfList } from '../walk'

const THEME = '01977a3e-0000-7000-8000-000000000001'
const themes = [{ id: THEME, key: 'THM-3', title: 'Lost basket' }] as unknown as Theme[]
let t: TFunction
beforeAll(async () => {
  setupI18n()
  await i18n.changeLanguage('en')
  t = i18n.t.bind(i18n) as TFunction
})

describe('the list that a message is gone through in', () => {
  test.each([
    ['', { of: 'new' }, '/o/acme/specs/SHOP/feedback', 'New messages'],
    ['?view=list', { of: 'list' }, '/o/acme/specs/SHOP/feedback?view=list', 'All feedback'],
    ['?status=new&q=checkout', { of: 'list' }, '/o/acme/specs/SHOP/feedback?status=new&q=checkout', 'Feedback: New, checkout'],
    [`?theme=${THEME}`, { of: 'list' }, `/o/acme/specs/SHOP/feedback?theme=${THEME}`, 'Feedback: Lost basket'],
    ['?status=declined&theme=none&source=api&days=30&q=%3Cb%3E+%C3%A4', { of: 'list' }, '/o/acme/specs/SHOP/feedback?status=declined&theme=none&source=api&days=30&q=%3Cb%3E+%C3%A4', 'Feedback: Declined, No theme, API, The last 30 days, <b> ä'],
    ['?in=THM-3', { of: 'theme' }, '/o/acme/specs/SHOP/feedback/themes/THM-3', 'Lost basket'],
  ])('%s', (search, of, path, name) => {
    const list = listOfSearch(search)
    expect(list).toMatchObject(of)
    // the address of the next message, and the way back
    expect(searchOfList(list)).toBe(search)
    expect(pathOfList('acme', 'SHOP', list)).toBe(path)
    expect(nameOfList(list, themes, t)).toBe(name)
  })
  test('what no list has is a link like any other: all that are new', () => {
    for (const search of ['?in=FB-3', '?in=', '?in=THM-0', '?in=THM-3%2F..', '?status=open', '?view=board', '?days=0']) expect([search, listOfSearch(search)]).toEqual([search, { of: 'new' }])
  })
  test('a theme that is gone, or was not read yet, is not called by its id', () => {
    const list = listOfSearch(`?theme=${THEME}`)
    expect([nameOfList(list, null, t), nameOfList(list, [], t), nameOfList({ of: 'theme', themeKey: 'THM-9' }, themes, t)]).toEqual(['Feedback: One theme', 'Feedback: One theme', 'THM-9'])
  })
})
