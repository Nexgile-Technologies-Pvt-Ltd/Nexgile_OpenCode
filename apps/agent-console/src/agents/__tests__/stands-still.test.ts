import { expect, test } from 'bun:test'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import { linesOf } from '../pages/StandsStill.tsx'

const WRITER = { package: 'letters', agent: 'writer', title: 'Writer' }

test('several limits or alerts for the same agent are one line, and what has no title is called by its name', () => {
  const lines = linesOf([
    { kind: 'budget', id: 'a', ...WRITER }, { kind: 'budget', id: 'b', ...WRITER }, { kind: 'budget', id: 'c', package: 'letters', title: 'Letters' }, { kind: 'alert', id: 'a', ...WRITER },
    { kind: 'channel', id: 'slack', program: 'Slack', ...WRITER }, { kind: 'channel', id: 'telegram', program: 'Telegram', ...WRITER },
    { kind: 'schedule', id: 'letters.letter._a', package: 'letters', workflow: 'letter', title: null }, { kind: 'offer', id: 'desk', package: 'letters', workflow: 'letter', title: null }, { kind: 'quality', id: 'x', package: 'letters', agent: 'writer', title: null },
  ])
  expect(lines.map(({ kind, title, count, program }) => [kind, title, count, program])).toEqual([
    ['budget', 'Writer', 2, ''], ['budget', 'Letters', 1, ''], ['alert', 'Writer', 1, ''], ['channel', 'Writer', 1, 'Slack'], ['channel', 'Writer', 1, 'Telegram'],
    ['schedule', 'letters.letter._a', 1, ''], ['offer', 'letter', 1, ''], ['quality', 'writer', 1, ''],
  ])
  for (const language of LANGUAGES) {
    const { t } = textsOf(language)
    const said = lines.map(({ kind, ...rest }) => t(`agents.release.still.${kind}`, rest))
    expect(new Set(said).size).toBe(lines.length)
    for (const one of said) expect(one).not.toMatch(/agents\.release|\{\{/)
  }
})
