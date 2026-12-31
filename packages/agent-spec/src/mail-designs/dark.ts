/** What a dark screen makes of an email: its own colours for the dark, or those that a mail program turns around. The preview shows with it, and the tests look with it. */

const ASKS = /\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi
/** It has colours of its own for a dark screen. */
export const hasDarkColours = (html: string): boolean => /<meta name="color-scheme" content="light dark">/.test(html)
/** As a program shows it that asks the email, whatever the screen of the person is who looks at the preview. */
export const onScreen = (html: string, screen: 'light' | 'dark'): string =>
  html
    .replace(/(<style>)([\s\S]*?)(<\/style>)/g, (_, open: string, css: string, close: string) => open + css.replace(ASKS, (_all, asked: string) => (asked.toLowerCase() === screen ? '(min-width:0)' : '(max-width:0)')) + close)
    .replaceAll(/(name="(?:supported-)?color-schemes?" content=")light dark"/g, `$1${screen}"`).replaceAll('color-scheme:light dark', `color-scheme:${screen}`)

/**
 * Turns the colours of a page around, as some programs do on a dark screen. It runs in the page, or in the frame that it is given. `light_grounds`: a light
 * ground gets dark and dark words get light, and everything else stays. `everything`: each colour gets as light as it was dark.
 */
export function turnColours(night: 'light_grounds' | 'everything', inside: object = globalThis): void {
  type Doc = { querySelectorAll(what: string): Iterable<{ style: { setProperty(name: string, value: string, how: string): void } }> }
  const { document } = inside as unknown as { document: Doc }
  const styleOf = (one: unknown) => (inside as unknown as { getComputedStyle(one: unknown): { color: string; backgroundColor: string } }).getComputedStyle(one)
  const turned = (said: string, is: 'words' | 'ground'): string | null => {
    const [red = 0, green = 0, blue = 0, through = 1] = (said.match(/[\d.]+/g) ?? []).map(Number)
    if (through === 0) return null
    const light = (Math.max(red, green, blue) + Math.min(red, green, blue)) / 510
    if (night === 'light_grounds' && (is === 'ground' ? light < 0.5 : light > 0.5)) return null
    // the same colour, as light as this one is dark. Never whiter than white is black on such a screen
    const goal = is === 'ground' ? Math.max(0.12, 1 - light) : Math.min(0.95, 1 - light)
    const mix = (part: number) => Math.round(goal > light ? part + (255 - part) * ((goal - light) / (1 - light || 1)) : part * (goal / (light || 1)))
    return `rgb(${mix(red)}, ${mix(green)}, ${mix(blue)})`
  }
  const all = [...document.querySelectorAll('body, body *')].map((one) => ({ one, now: styleOf(one) })).map(({ one, now }) => ({ one, words: turned(now.color, 'words'), ground: turned(now.backgroundColor, 'ground') }))
  for (const { one, words, ground } of all) {
    if (words !== null) one.style.setProperty('color', words, 'important')
    if (ground !== null) one.style.setProperty('background-color', ground, 'important')
  }
}
