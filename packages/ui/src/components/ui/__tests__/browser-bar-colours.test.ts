import { describe, expect, test } from 'bun:test'
import { coloursOn } from '../browser-bar-colours'

const light = (rgb: number[]) => {
  const [r = 0, g = 0, b = 0] = rgb.map((c) => c / 255).map((s) => s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** How far the ink (with its share) is from the ground that it lies on. */
const contrast = (ink: string, ground: number[]) => {
  const [r = 0, g = 0, b = 0, share = 1] = (ink.match(/[\d.]+/g) ?? []).map(Number)
  const [a, z] = [light([r, g, b].map((c, i) => c * share + (ground[i] ?? 0) * (1 - share))), light(ground)].sort((x, y) => y - x) as [number, number]
  return (a + 0.05) / (z + 0.05)
}

describe('the bar of the browser in the colour of a website', () => {
  test('words have 4.5 to 1, signs and the edge of the address 3 to 1, on each colour', () => {
    let words = 99, signs = 99
    for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
      const said = coloursOn(`#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`)
      if (!said) throw new Error('not read')
      words = Math.min(words, contrast(said.words, [r, g, b]))
      signs = Math.min(signs, contrast(said.signs, [r, g, b]))
    }
    expect(words).toBeGreaterThanOrEqual(4.5)
    expect(signs).toBeGreaterThanOrEqual(3)
  })

  test('the short way, the way with a share and rgb() say the same as the long way; what cannot be read leaves the bar its own', () => {
    const white = coloursOn('#1a1a1a'), black = coloursOn('#ffffff')
    expect(white?.words).toBe('rgb(255,255,255)')
    expect(black?.words).toBe('rgb(0,0,0)')
    for (const way of ['#111', '#111f', '#111111ff', 'rgb(17, 17, 17)', 'rgba(17 17 17 / 1)', 'RGB(17,17,17)']) expect({ way, said: coloursOn(way) }).toEqual({ way, said: white })
    for (const way of ['#FFF', 'rgb(255 255 255)']) expect({ way, said: coloursOn(way) }).toEqual({ way, said: black })
    for (const way of ['oklch(0.2 0 0)', 'hsl(0 0% 10%)', '#12', '#12345']) expect({ way, said: coloursOn(way) }).toEqual({ way, said: null })
  })
})
