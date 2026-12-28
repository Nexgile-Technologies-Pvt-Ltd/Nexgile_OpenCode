import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { LANGUAGES, LOCALES, textsOf } from '../../i18n/all.ts'
import type { TextKey } from '../../i18n/index.ts'
import { textsAtWork } from '../words.ts'

test('what the parts of the Console say of the Runtime is said here without it, and everything else as it is there', () => {
  for (const language of LANGUAGES) {
    const texts = textsOf(language)
    const here = textsAtWork(texts)
    expect([here.language, here.t('shell.error.other') === texts.t('work.shell.error.other'), here.t('inbox.toAll') === texts.t('inbox.toAll')]).toEqual([language, true, true])
    // a value comes along
    expect(here.t('shell.away', { time: '10:12' })).toContain('10:12')
  }
})

test('no page for employees names what only the people who run it know', () => {
  for (const language of LANGUAGES) {
    const names = Object.entries(LOCALES[language]).filter(([key, text]) => key.startsWith('work.') && /Runtime|Console|Konsole/.test(text))
    expect([language, names]).toEqual([language, []])
  }
})

/** The files that the pages for employees are made of, without the pages of the Console, which `pages/index.ts` loads one by one. */
function filesOf(front: string): string[] {
  const files = new Set<string>()
  const follow = (file: string): void => {
    if (files.has(file) || !/\/src\/(?!pages\/).*\.tsx?$/.test(file)) return
    files.add(file)
    const imports = new Bun.Transpiler({ loader: file.endsWith('.tsx') ? 'tsx' : 'ts' }).scanImports(readFileSync(file, 'utf8'))
    for (const { path } of imports) if (path.startsWith('.')) follow(resolve(dirname(file), path))
  }
  follow(front)
  return [...files]
}

test('whatever a part of the Console says there has other words when it names the Runtime', () => {
  const names = (key: string): boolean => LANGUAGES.some((language) => /Runtime|Console|Konsole/.test((LOCALES[language] as Record<string, string>)[key] ?? ''))
  const files = filesOf(resolve(import.meta.dir, '../WorkApp.tsx'))
  expect(files.length).toBeGreaterThan(80)
  const said = new Set(files.filter((file) => !file.endsWith('/work/words.ts')).flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/'([a-z]\w*(?:\.\w+)+)'/g)].map(([, key]) => key!)).filter(names))
  const { t } = textsAtWork({ language: 'en', t: (key) => key })
  // the last one is for whoever makes keys for programs, and stands in the Console alone
  expect([...said].filter((key) => t(key as TextKey) === key)).toEqual(['starts.program.about'])
  expect([...said].filter((key) => ![key, `work.${key}`].includes(t(key as TextKey)))).toEqual([])
})
