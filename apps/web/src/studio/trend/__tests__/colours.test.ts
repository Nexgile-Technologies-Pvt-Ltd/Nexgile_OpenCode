/** The colours of the trend's lines: each can be seen on the card, in light and in dark (WCAG 1.4.11). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { contrastRatio, parseColor } from '../../../../../../packages/shared/src/config/theme-roles.ts'

const valuesOf = (file: string, block: RegExp) => Object.fromEntries([...block.exec(readFileSync(file, 'utf8'))![1]!.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/g)].map(([, name, color]) => [name!, color!]))
const TREND = join(import.meta.dir, '../trend.css')
const TOKENS = join(import.meta.dir, '../../../../../../packages/ui/src/styles/tokens.css')

describe('the lines of the trend', () => {
  test.each([
    ['light', /\n\.trend \{([^}]*)\}/, /:root \{([^}]*)\}/],
    ['dark', /\.dark \.trend \{([^}]*)\}/, /\.dark \{([^}]*)\}/],
  ] as const)('%s: each of the six colours has 3 to 1 on the card', (_, lines, tokens) => {
    const card = parseColor(valuesOf(TOKENS, tokens)['surface-raised']!)
    const colors = Object.entries(valuesOf(TREND, lines))
    expect(colors).toHaveLength(6)
    expect(colors.filter(([, color]) => contrastRatio(parseColor(color), card) < 3)).toEqual([])
  })
})
