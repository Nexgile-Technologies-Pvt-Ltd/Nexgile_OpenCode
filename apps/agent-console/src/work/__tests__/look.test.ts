import { afterEach, expect, test } from 'bun:test'
import { contrast, giveColour, isColour, MODES, rolesOf } from '../look.ts'

const tokens = await Bun.file(new URL('../../../../../packages/ui/src/styles/tokens.css', import.meta.url)).text()
const mix = (top: string, bottom: string, part: number): string =>
  `#${[1, 3, 5].map((at) => Math.round(Number.parseInt(top.slice(at, at + 2), 16) * part + Number.parseInt(bottom.slice(at, at + 2), 16) * (1 - part)).toString(16).padStart(2, '0')).join('')}`

/** Every eighth value of each channel, and the ends. */
const STEPS = [0, 36, 73, 109, 146, 182, 219, 255]
const COLOURS = STEPS.flatMap((red) => STEPS.flatMap((green) => STEPS.map((blue) => `#${[red, green, blue].map((one) => one.toString(16).padStart(2, '0')).join('')}`)))

for (const mode of ['light', 'dark'] as const) {
  const [from, to] = mode === 'light' ? [0, tokens.indexOf('.dark {')] : [tokens.indexOf('.dark {'), tokens.length]
  const own = tokens.slice(from, to)
  const surfaces = [...own.matchAll(/--surface-(?:navigator|paper|raised|sunken|floating): (#[0-9a-f]{6})/g)].map(([, value]) => value!)
  const strongest = Number(/--accent-tint-strong: color-mix\(in srgb, var\(--accent-raw\) (\d+)%/.exec(own)![1]) / 100

  test(`the surface with the least contrast and the strongest tint are those of the tokens (${mode})`, () => {
    expect(surfaces.length).toBe(5)
    const least = Math.min(...surfaces.map((one) => contrast(one, MODES[mode].towards)))
    expect([contrast(MODES[mode].surface, MODES[mode].towards), MODES[mode].tint]).toEqual([least, strongest])
    expect(surfaces).toContain(MODES[mode].paper)
  })

  test(`whatever colour a company has, everything can be read (${mode})`, () => {
    for (const colour of COLOURS) {
      const roles = rolesOf(colour, mode)
      const grounds = surfaces.flatMap((surface) => [surface, mix(colour, surface, strongest)])
      for (const ground of grounds) {
        expect([colour, ground, contrast(roles['--accent-text']!, ground) >= 4.5]).toEqual([colour, ground, true])
        expect([colour, ground, contrast(roles['--focus-ring']!, ground) >= 3]).toEqual([colour, ground, true])
      }
      expect([colour, contrast(roles['--on-accent']!, roles['--accent-solid']!) >= 4.5]).toEqual([colour, true])
      expect([colour, contrast(roles['--accent-solid']!, MODES[mode].paper) >= 1.5]).toEqual([colour, true])
    }
  })
}

test('the button has the colour itself wherever it is seen', () => {
  expect(rolesOf('#ffcc00', 'dark')).toMatchObject({ '--accent-solid': '#ffcc00', '--on-accent': '#0d0e10', '--accent-raw': '#ffcc00' })
  expect(rolesOf('#7a0019', 'light')).toMatchObject({ '--accent-solid': '#7a0019', '--on-accent': '#ffffff', '--accent-text': '#7a0019' })
  // white on white is none
  expect(rolesOf('#ffffff', 'light')['--accent-solid']).not.toBe('#ffffff')
})

class Sheet {
  text = ''
  replaceSync(text: string): void {
    this.text = text
  }
}
const own = { document: globalThis.document, CSSStyleSheet: globalThis.CSSStyleSheet }
afterEach(() => void Object.assign(globalThis, own))

test('a page has the colour as long as it is there, and gives it back alone', () => {
  const others = [new Sheet()]
  const page = { adoptedStyleSheets: others as Sheet[] }
  Object.assign(globalThis, { document: page, CSSStyleSheet: Sheet })
  const takeBack = giveColour('#00857a')
  expect(page.adoptedStyleSheets).toHaveLength(2)
  expect(page.adoptedStyleSheets[1]!.text).toMatch(/^:root\{--accent:#[0-9a-f]{6};.*\}\.dark\{--accent:#[0-9a-f]{6};.*\}$/)
  const takeBackPart = giveColour('#7a0019', 'preview')
  expect(page.adoptedStyleSheets[2]!.text).toMatch(/^\.preview\{.*\}\.dark \.preview\{.*\}$/)
  takeBack()
  expect(page.adoptedStyleSheets).toHaveLength(2)
  takeBackPart()
  expect(page.adoptedStyleSheets).toEqual(others)
})

test('what is no colour changes nothing, whatever stands in it', () => {
  // without a document, anything else than nothing would throw
  for (const colour of ['', 'teal', '#123', '#00857a}body{display:none', ' #00857a', '#00857a\n']) {
    expect([colour, isColour(colour)]).toEqual([colour, false])
    giveColour(colour)()
  }
})
