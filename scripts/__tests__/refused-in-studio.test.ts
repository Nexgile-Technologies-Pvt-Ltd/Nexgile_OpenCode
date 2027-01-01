/**
 * Whoever is refused in Studio reads why (#2215). The service names what keeps something from happening in `details`: a `reason`, or the `limit` that is
 * reached. A page never shows the English message of the service, so a name that no page of Studio knows becomes "Something unexpected happened", although
 * nothing unexpected did. Each name that `apps/platform-api/src/studio` gives has to stand in the pages, in a table of sentences or in a comparison.
 *
 * When this fails: add the name to the table of the part (`REFUSED`, `REASONS` or `LIMITS` in its words file; `studio-errors.ts` for what several pages can
 * meet) with a sentence that says what the person can do. A name that only a program reads, or that no page can lead to, goes into `NOT_ON_A_PAGE` with why.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const en = JSON.parse(readFileSync(join(ROOT, 'packages/shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>

const NOT_ON_A_PAGE: Readonly<Record<string, string>> = {
  code_invalid: 'a Runtime that connects reads it',
  replayed: 'a Runtime reads it',
  runtime_unknown: 'a Runtime reads it',
  signature_invalid: 'a Runtime reads it',
  reading_unavailable: 'goes with 503: the page says that the service is busy',
  packing_unavailable: 'goes with 503: the page says that the service is busy',
  draft_changed: 'the only other conflict of the assistant, which has the sentence of every conflict there',
  example_changed: 'comes with the example as it is now, and the page shows that',
  not_for_others: 'comes with the places, and the page lists them',
  cannot_pack: 'nobody expects it: the version was saved, so its files were fine',
  cannot_release: 'nobody expects it: nothing was missing before',
  is_branch: 'the page of a branch has no such button',
  is_main: 'the page of the main branch has no such button',
  no_such_entry: 'goes with 404, which has a sentence of its own',
  not_for_everybody: 'the page offers it only for a skill that all may take',
  text_twice: 'the page takes each text once',
}

const sources = (folder: string): Array<[file: string, text: string]> =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => /\.tsx?$/.test(file) && !/__tests__|\.test\./.test(file))
    .map((file) => [file, readFileSync(join(ROOT, folder, file), 'utf8')])

/** `{ reason: 'x' }`, `{ limit: 'x' }`, and the first word of the helpers that refuse: `refuse('x', …)`, `refuseWay('x', …)`, `conflict('x', …)`. */
const NAME = /\b(?:reason|limit): '([a-z]\w*)'|\b(?:refuse\w*|conflict\w*|refusal)\(\s*'([a-z]+(?:_[a-z]+)*)'/g
function namesIn(text: string): string[] {
  return /ApiError|refuse/.test(text) ? [...text.matchAll(NAME)].map(([, inDetails, first]) => (inDetails ?? first)!) : []
}

const pages = [...sources('apps/web/src/studio'), ...sources('apps/web/src/shell')].map(([, text]) => text).join('\n')
const beginnings = [...new Set([...pages.matchAll(/`(studio\.[\w.]*\.)\$\{/g)].map(([, beginning]) => beginning!))]
const camel = (name: string): string => name.replace(/_(\w)/g, (_, letter: string) => letter.toUpperCase())
function isOnAPage(name: string): boolean {
  return new RegExp(`['"\`]${name}['"\`]|[\\s{,(]${name}\\s*:`).test(pages) || beginnings.some((beginning) => beginning + name in en || beginning + camel(name) in en)
}

test('every reason and every limit that the service of Studio names is known to its pages', () => {
  const named = new Map<string, string>()
  for (const [file, text] of sources('apps/platform-api/src/studio')) for (const name of namesIn(text)) named.set(name, file)
  expect(named.size).toBeGreaterThan(300)
  const unknown = [...named].filter(([name]) => !isOnAPage(name))
  expect(unknown.filter(([name]) => !Object.hasOwn(NOT_ON_A_PAGE, name)).map(([name, file]) => `${name} (${file})`)).toEqual([])
  // nothing stays in the list that is not needed any more
  expect(Object.keys(NOT_ON_A_PAGE).filter((name) => !unknown.some(([one]) => one === name))).toEqual([])
})

test('a name without words is found', () => {
  expect(namesIn(`throw new ApiError('conflict', 'No.', { details: { reason: 'nobody_says_it' } }); refuseWay('nor_this', 'No.')`)).toEqual(['nobody_says_it', 'nor_this'])
  expect(isOnAPage('nobody_says_it')).toBe(false)
})
