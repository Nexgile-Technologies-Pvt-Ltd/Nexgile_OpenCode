/** The box in which a visitor of a preview writes (SHW-4): what has no words there has 3 to 1 (WCAG 1.4.11), in light and in dark (#2497). */
import { describe, expect, test } from 'bun:test'
import { PreviewComments } from '../comments.ts'
import type { PreviewsDoor } from '../door.ts'

const door = { o: { previews: { address: new URL('https://previews.example.net') }, deps: { config: { publicOrigin: 'https://app.example.net' } } }, lookUps: async () => null } as unknown as PreviewsDoor
const answer = await new PreviewComments(door).answer(new Request('https://comment.previews.example.net/brave-otter-41'), new URL('https://comment.previews.example.net/brave-otter-41'), {} as never)
const style = /<style>([\s\S]*)<\/style>/.exec(await answer.text())![1]!

const light = (color: string) => {
  const long = color.length === 4 ? color.replace(/[0-9a-f]/g, '$&$&') : color
  return [1, 3, 5].map((at) => Number.parseInt(long.slice(at, at + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)).reduce((sum, part, i) => sum + part * [0.2126, 0.7152, 0.0722][i]!, 0)
}
const contrast = (one: string, other: string) => {
  const [bright, dark] = [light(one), light(other)].sort((a, b) => b - a) as [number, number]
  return (bright + 0.05) / (dark + 0.05)
}
/** The two colours of a property of the first rule that begins with these words. */
const colors = (rule: string, property: string): [string, string] => {
  const words = style.slice(style.indexOf(`\n${rule}{`))
  const found = new RegExp(`[{;]${property}:[^;}]*light-dark\\((#[0-9a-f]+),(#[0-9a-f]+)\\)`).exec(words.slice(0, words.indexOf('}') + 1))
  if (!found) throw new Error(`${rule} has no ${property}`)
  return [found[1]!, found[2]!]
}

describe.each([['light', 0], ['dark', 1]] as const)('the box for a comment, in %s', (_, at) => {
  const ground = colors('body', 'background')[at]

  test.each(['textarea', 'button'])('the edge of a %s can be seen, from outside and from inside', (rule) => {
    const edge = colors(rule, 'border')[at]
    expect(contrast(edge, ground)).toBeGreaterThanOrEqual(3)
    expect(contrast(edge, colors(rule, 'background')[at])).toBeGreaterThanOrEqual(3)
  })

  test('the line of the focus too', () => {
    expect(contrast(colors(':is(button,textarea,input,a):focus-visible', 'outline')[at], ground)).toBeGreaterThanOrEqual(3)
  })
})
