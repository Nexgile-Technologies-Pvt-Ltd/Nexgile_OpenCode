import { expect, test } from 'bun:test'
import { PAGES } from '../../pages/index.ts'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import { pageOf, titleOf, TROUBLES } from '../troubles.ts'

test('each trouble has a title of its own in each language, and one that nobody knows here is shown with its code', () => {
  for (const language of LANGUAGES) {
    const { t } = textsOf(language)
    expect(new Set(TROUBLES.map((code) => t(titleOf(code)))).size).toBe(TROUBLES.length)
    expect(t(titleOf('moon.full'), { code: 'moon.full' })).toContain('moon.full')
    expect(t(titleOf('constructor'), { code: 'constructor' })).toContain('constructor')
  }
})

test('the page on which it is repaired is one of the Console', () => {
  const page = (code: string, about: Record<string, string> = {}) => pageOf({ code, about })?.parts ?? null
  for (const code of TROUBLES) expect([undefined, ...PAGES.map(({ path }) => path)]).toContain(page(code)?.[0])
  expect(page('release.taken_back', { release: 'r1' })).toEqual(['releases', 'r1'])
  expect(page('release.refused', { file: 'a.tar.gz' })).toEqual(['releases'])
  expect(page('record.wrong', { run: 'run-1' })).toEqual(['runs', 'run-1'])
  expect(page('model.not_allowed')).toEqual(['models'])
  expect([page('record.wrong'), page('mail.not_sent'), page('secret.unreadable')]).toEqual([null, null, null])
  // whatever is wrong with a connection, its own page is the place, also when only its new secret does not work
  for (const code of ['connection.refused', 'connection.secret_ends', 'connection.certificate_ends', 'connection.account', 'connection.day_used_up', 'worker.missing']) expect(page(code, { connection: 'crm' })).toEqual(['connections', 'all', 'crm'])
  expect(page('secret.new_refused', { secret: 'crm' })).toEqual(['connections', 'all', 'crm'])
  expect([pageOf({ code: 'connection.refused', about: { connection: 'crm' } })?.feature, pageOf({ code: 'tools.changed', about: { connection: 'crm' } })?.feature]).toEqual(['connections', undefined])
  expect([page('alert.not_sent', { alert: 'runs-fail' }), pageOf({ code: 'alert.not_sent', about: {} })?.feature]).toEqual([['alerts'], 'alerts'])
  expect([page('budget.near'), page('budget.used_up')]).toEqual([['cost', 'budgets'], ['cost', 'budgets']])
  expect([page('map.stopped'), page('tools.changed'), page('start.refused'), page('pages.nobody'), page('key.ends_soon'), page('release.key_ends_soon')]).toEqual([['sources'], ['tools'], ['starts'], ['pages'], ['access'], ['releases']])
})
