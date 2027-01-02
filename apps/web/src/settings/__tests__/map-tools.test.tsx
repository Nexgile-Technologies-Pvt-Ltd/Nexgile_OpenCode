/** USE-8: what the card "The company map in other AI tools" says, with the English sentences. With the real API: `apps/web/e2e/company-map-from-other-tools.e2e.ts`. */
import { expect, test } from 'bun:test'
import { GUIDE_FILES } from '../../guides/guides'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { MapToolsRow } from '../pages/MapToolsCard'

const markup = (isOpen: boolean, busy = false) => render(<MapToolsRow isOpen={isOpen} busy={busy} onPress={() => {}} />)
const switchOf = (html: string) => html.match(/<input[^>]*data-map-tools-switch[^>]*>/)![0]

test('the switch stands for "may", has its name and its sentence, a guide that the app has, and is not pressed twice', () => {
  const html = markup(true)
  expect(switchOf(html)).toContain('checked=""')
  expect(switchOf(markup(false))).not.toContain('checked=""')
  expect(switchOf(markup(true, true))).toContain('aria-disabled="true"')
  const [, name] = switchOf(html).match(/aria-labelledby="([^"]+)"/)!
  const [, hint] = switchOf(html).match(/aria-describedby="([^"]+)"/)!
  expect(html).toContain(`<h3 id="${name}"`)
  expect(html).toContain(`<p id="${hint}"`)
  expect(textOf(html)).toContain(en('web.settings.apiTokens.map.intro'))
  expect(textOf(html)).not.toMatch(/web\.settings|undefined/)
  expect(html).toContain('href="/guides/company-map-tools"')
  expect(Object.keys(GUIDE_FILES)).toContain('company-map-tools')
})
