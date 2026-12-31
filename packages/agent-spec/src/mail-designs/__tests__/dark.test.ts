/** What the preview of a design does for a dark screen (STP-3). `turnColours` runs in a browser: apps/web/e2e/studio/mail-designs.e2e.ts looks at it there. */
import { describe, expect, test } from 'bun:test'
import { drawMail, hasDarkColours, type MailDesign, onScreen, sampleToDesign, wordsToDesign } from '../index.ts'

const design: MailDesign = { colours: { header: '#0f3d66', button: '#0f3d66' }, texts: { en: { header: 'Acme', footer: '' } } }
const html = (style = ''): string => `${style === '' ? '' : `<style>${style}</style>`}<table><tr><td class="page">{{text}}{{button}}{{no}}{{who}}{{address}}</td></tr></table>`
const draw = (of: MailDesign): string => drawMail(of, wordsToDesign(sampleToDesign('en', { now: new Date('2027-01-04T09:00:00Z'), timeZone: 'UTC' }), null), () => null)

describe('a dark screen', () => {
  test('our own form has colours for it, and an own HTML only when somebody wrote them', () => {
    expect(hasDarkColours(draw(design))).toBe(true)
    expect(hasDarkColours(draw({ ...design, html: html() }))).toBe(false)
    expect(hasDarkColours(draw({ ...design, html: html('.page { color: #111111 }') }))).toBe(false)
    expect(hasDarkColours(draw({ ...design, html: html('@media (prefers-color-scheme: dark) { .page { background-color: #111827; color: #ffffff } }') }))).toBe(true)
  })

  test('the preview shows one of both, whatever the screen of the person has', () => {
    for (const own of [undefined, html('@media (prefers-color-scheme: dark) { .page { background-color: #111827; color: #ffffff } } @media (prefers-color-scheme: light) { .page { color: #123456 } }')]) {
      const drawn = draw(own === undefined ? design : { ...design, html: own })
      const [light, dark] = [onScreen(drawn, 'light'), onScreen(drawn, 'dark')]
      expect(drawn).toContain('prefers-color-scheme')
      for (const one of [light, dark]) expect(one).not.toContain('prefers-color-scheme')
      expect([light.includes('(max-width:0)'), dark.includes('(min-width:0)')]).toEqual([true, true])
      expect([light.includes('content="light"'), dark.includes('content="dark"')]).toEqual([true, true])
      expect([light.includes('color-scheme:light}'), dark.includes('color-scheme:dark}')]).toEqual([true, true])
    }
  })

  test('words about dark screens in the text of an email stay as they are', () => {
    const drawn = draw({ ...design, texts: { en: { header: '(prefers-color-scheme:dark)', footer: '' } } })
    expect(onScreen(drawn, 'light')).toContain('>(prefers-color-scheme:dark)<')
  })
})
