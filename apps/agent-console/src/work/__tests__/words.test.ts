import { expect, test } from 'bun:test'
import { LANGUAGES, LOCALES, textsOf } from '../../i18n/all.ts'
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
