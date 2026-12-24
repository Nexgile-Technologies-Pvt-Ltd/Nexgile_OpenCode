/** The bundled provider logos are black: in the dark look they have to turn white to be seen. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { providerIconClass, providerIcons, type ProviderIconKey } from '../provider-icons'

const FOLDER = join(import.meta.dir, '../../assets/provider-icons')
const FILE_OF: Partial<Record<ProviderIconKey, string>> = { anthropic: 'claude' }

/** Colours a drawing names, without black (also what `currentColor` and no colour at all are in a picture). */
function colours(key: ProviderIconKey): string[] {
  const svg = readFileSync(join(FOLDER, `${FILE_OF[key] ?? key}.svg`), 'utf8')
  const named = [...svg.matchAll(/(?:fill|stroke|stop-color)[=:]\s*"?(#[0-9a-f]{3,8}|[a-z]+)/gi)].map((m) => m[1]!.toLowerCase())
  return named.filter((c) => !['none', 'currentcolor', '#000', '#000000', 'black', 'evenodd', 'nonzero'].includes(c))
}

describe('logos of the providers', () => {
  test.each(Object.keys(providerIcons) as ProviderIconKey[])('%s: a black drawing turns white in the dark look, a coloured one stays', (key) => {
    expect(providerIconClass(providerIcons[key])).toBe(colours(key).length === 0 ? 'dark:invert' : '')
  })

  test("a provider's own favicon keeps its colours", () => {
    expect(providerIconClass('https://t2.gstatic.com/faviconV2?url=https://groq.com')).toBe('')
  })
})
