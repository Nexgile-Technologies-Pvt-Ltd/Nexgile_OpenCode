/** What the page of a design works out by itself (STP-3). The rest: apps/web/e2e/studio/mail-designs.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { cleanMailHtml, MAIL_PLACES, type MailDesign, namesOfPictures } from '@nexgile/agent-spec/mail-designs'
import { STUDIO_MAIL_DESIGN_REFUSALS, StudioMailDesignName } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { nameOfPicture, plainName } from '../pictures'
import { wrongIn } from '../use-design'
import { designProblem, firstHtml, OPTIONAL_PLACES, placesList } from '../words'

setupI18n()
const t = i18n.t.bind(i18n)
const design: MailDesign = { colours: { header: '#0b3d2e', button: '#1f7a4d' }, texts: { en: { header: 'Acme Purchasing', footer: '' } } }
const logo = { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mOQr/L9DwADiAHmw1tgUgAAAABJRU5ErkJggg==', alt: 'Acme', width: 40 } as const

describe('a name out of what a person wrote', () => {
  test('is one that a package can hold: small letters without their marks, digits, and one line between them', () => {
    for (const [title, name] of [
      ['Suppliers', 'suppliers'], ['Büro in Köln', 'buro-in-koln'], ['Mülltonnen', 'mulltonnen'], ['  2027: Prices & offers!  ', 'prices-offers'], ['Ａｃｍｅ', 'acme'], ['a -- b', 'a-b'],
    ] as const) {
      expect(plainName(title, 64)).toBe(name)
      expect(StudioMailDesignName.safeParse(name).success).toBe(true)
    }
  })
  test('is empty when nothing of it can stand in one, so that the person writes it', () => {
    for (const title of ['', '2027', '購買部', 'العربية', '—']) expect(plainName(title, 64)).toBe('')
  })
  test('is never longer than allowed, and does not end with a line where it was cut', () => {
    expect(plainName('a'.repeat(80), 64)).toHaveLength(64)
    expect(plainName(`${'a'.repeat(63)} b`, 64)).toBe('a'.repeat(63))
  })
})

test('a picture of an own HTML gets a name that no other one has, and never the one of the logo', () => {
  expect(nameOfPicture('Map of the store.png', [])).toBe('map-of-the-store')
  expect(nameOfPicture('Map.png', ['map', 'map-2'])).toBe('map-3')
  expect([nameOfPicture('logo.svg', []), nameOfPicture('Logo.png', ['logo-2'])]).toEqual(['logo-2', 'logo-3'])
  expect([nameOfPicture('地図.png', []), nameOfPicture('.png', ['picture'])]).toEqual(['picture', 'picture-2'])
})

describe('the HTML that an own design begins with', () => {
  test('has every place, and nothing of it is taken out', () => {
    const light = ['#ffe066', '#ffffff', '#5aa9e6', '#777777'].map((header) => ({ ...design, colours: { ...design.colours, header } }))
    for (const one of [design, { ...design, logo }, ...light]) {
      const html = firstHtml(one)
      const clean = cleanMailHtml(html, { pictures: namesOfPictures(one) })
      expect([clean.taken, clean.problems]).toEqual([[], []])
      for (const place of MAIL_PLACES) if (place !== 'logo') expect([place, html.split(`{{${place}}}`).length]).toEqual([place, 2])
      expect(html.includes('{{logo}}')).toBe('logo' in one)
    }
  })
  test('the places that may be left out are the others than those that are needed', () => {
    expect(OPTIONAL_PLACES).toEqual(['title', 'facts', 'logo', 'header', 'footer'])
    expect(placesList(t, ['button', 'no'])).toMatch(/^\{\{button\}\} \(.+\) and \{\{no\}\} \(.+\)$/)
  })
})

describe('what is wrong with a design', () => {
  test('nothing, or it is named where it stands', () => {
    expect([...wrongIn({ title: 'Suppliers', design })]).toEqual([])
    expect([...wrongIn({ title: '  ', design }).keys()]).toEqual(['title'])
    expect([...wrongIn({ title: 'Suppliers', design: { ...design, colours: { header: 'green', button: '#1f7a4d' } } }).keys()]).toEqual(['colours.header'])
    expect([...wrongIn({ title: 'Suppliers', design: { ...design, texts: { en: { header: 'x'.repeat(201), footer: '' } } } }).keys()]).toEqual(['texts.en.header'])
  })
})

describe('why a step did not go through', () => {
  const words = (error: object) => {
    const problem = designProblem(t, error)
    return 'text' in problem ? problem.text : problem.key
  }
  test('every reason of the service has words of its own, and none of them is a key', () => {
    for (const reason of STUDIO_MAIL_DESIGN_REFUSALS) {
      const said = words({ code: 'conflict', status: 409, details: { reason } })
      expect([reason, /^studio\.|\{\{/.test(said), said.length > 20]).toEqual([reason, false, true])
    }
  })
  test('an installation that sends no email says so (CTL-10)', () => {
    expect(words({ code: 'conflict', status: 409, details: { reason: 'no_mail' } })).toBe('This installation sends no email, so there is no test.')
  })
  test('a limit says its number, and what is not known stays what it is', () => {
    expect(words({ code: 'limit_reached', status: 422, details: { limit: 'studio_mail_designs', max: 100 } })).toContain('100')
    expect(words({ code: 'limit_reached', status: 422, details: { limit: 'studio_mail_fronts', max: 50 } })).toContain('50')
    expect(words({ code: 'conflict', status: 409, details: { reason: 'something_new' } })).toBe(t('studio.mailDesigns.refused.changed'))
    expect(words({ code: 'network' })).toBe('cloud.common.offline')
  })
})
