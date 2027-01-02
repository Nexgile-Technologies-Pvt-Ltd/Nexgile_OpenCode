/** What a page of a workspace says of a time ("3m ago") goes on by itself while the page stays open: it is drawn with `EachMinute` or `useDrawnEachMinute`. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import i18n from 'i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { formatShortRelativeTime } from '../../components/automations/utils'

const RENDERER = resolve(import.meta.dir, '../..')
/** Who says an age and does not have to draw it again. */
const SHORT = new Map([
  ['components/app-shell/SearchPalette.tsx', 'the search is open for the time of a search'],
  ['components/pages/grant-visuals.tsx', 'until when a yes holds, in a window with the question of it'],
])

test('every part that says an age draws it again each minute', () => {
  const says: string[] = []
  const stands: string[] = []
  for (const file of new Bun.Glob('**/*.tsx').scanSync({ cwd: RENDERER })) {
    const path = file.replaceAll('\\', '/')
    const source = readFileSync(join(RENDERER, file), 'utf8')
    if (path.includes('__tests__/') || !/\bformatShort(Age|RelativeTime)\(/.test(source)) continue
    says.push(path)
    if (!/@nexgile\/ui\/each-minute'|setInterval\(tick/.test(source)) stands.push(path)
  }
  expect(says.length).toBeGreaterThan(8)
  expect(stands.sort()).toEqual([...SHORT.keys()].sort())
})

test('a run\'s age is said in the language of the page', () => {
  setupI18n()
  const was = i18n.resolvedLanguage
  const at = (minutes: number) => formatShortRelativeTime(Date.now() - minutes * 60_000 - 5_000)
  expect([at(3), at(2 * 60), at(5 * 24 * 60)]).toEqual(['3m ago', '2h ago', '5d ago'])
  try {
    i18n.resolvedLanguage = 'de'
    expect([at(3), at(2 * 60), at(5 * 24 * 60)]).toEqual(['vor 3 Min.', 'vor 2 Std.', 'vor 5 Tagen'])
  } finally {
    i18n.resolvedLanguage = was
  }
})
