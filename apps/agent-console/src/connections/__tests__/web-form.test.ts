/** The form for the web, as far as commands and packages of a workbench are concerned (TOL-4). */
import { expect, test } from 'bun:test'
import { draftOf, type Form, settingsOf } from '../../http-services/form.ts'
import { lacksSites, webAllowsMore, webForm } from '../web-form.ts'

const list = (name: string, isRequired = false) => ({ name, type: 'list', isRequired }) as const
const mirror = (name: string) => ({
  name, type: 'group', isRequired: false,
  fields: [{ name: 'address', type: 'text', isRequired: true }, list('only'), list('hosts'), { name: 'login', type: 'group', isRequired: false, fields: [{ name: 'name', type: 'text', isRequired: true }] }],
}) as const
/** As the Runtime describes it (`packages/agent-runtime/src/connectors/forms.ts`). */
const FORM = webForm({
  kind: 'web', signIn: [], account: [], system: null, entra: { token_url: '', signed: {} },
  fields: [{ name: 'search', type: 'choice', isRequired: false, choices: ['brave'] }, list('sites', true), { name: 'browser', type: 'yes', isRequired: false }, { name: 'programs', type: 'yes', isRequired: false },
    { name: 'packages', type: 'group', isRequired: false, fields: [mirror('npm'), mirror('pypi'), mirror('maven')] }],
} as unknown as Form)
const draft = (settings: Record<string, unknown>) => draftOf(FORM, settings, false)
const NPM = { address: 'https://npm.example.test', only: ['prettier'] }

test('a connection that only gives packages names no site, and every other one has to', () => {
  const only = { sites: [], packages: { npm: NPM } }
  expect(settingsOf(FORM, draft(only))).toEqual(only)
  expect(lacksSites(draft(only))).toBe(false)
  for (const more of [{}, { packages: { npm: NPM }, programs: true }, { packages: { npm: NPM }, browser: true }, { packages: { npm: NPM }, search: 'brave' }]) {
    expect([more, lacksSites(draft({ sites: [], ...more }))]).toEqual([more, true])
    expect(lacksSites(draft({ sites: ['files.example.test'], ...more }))).toBe(false)
  }
})

test('what is written stays as it was: the lists line by line, and the account with it', () => {
  const settings = { sites: ['files.example.test'], programs: true, packages: { npm: { ...NPM, login: { name: 'robot' } }, pypi: { address: 'https://pypi.org/simple', only: ['pandas', 'numpy'], hosts: ['files.pythonhosted.org'] } } }
  expect(settingsOf(FORM, draft(settings))).toEqual(settings)
})

test('another administrator has to agree when more can come or go out, and not when less does', () => {
  const before = { sites: ['files.example.test'], packages: { npm: NPM } }
  const more = (now: Record<string, unknown>) => webAllowsMore(draft(before), draft(now))
  const npm = (change: object) => ({ ...before, packages: { npm: { ...NPM, ...change } } })
  const { only: _, ...withoutList } = NPM
  for (const now of [
    { ...before, programs: true }, { ...before, packages: { npm: NPM, pypi: { address: 'https://pypi.org/simple' } } }, npm({ address: 'https://other.example.test' }), npm({ only: ['prettier', 'left-pad'] }),
    { ...before, packages: { npm: withoutList } }, npm({ hosts: ['files.example.test'] }), npm({ login: { name: 'robot' } }),
  ]) expect([now, more(now)]).toEqual([now, true])
  for (const now of [before, { sites: ['files.example.test'] }]) expect([now, more(now)]).toEqual([now, false])
  // fewer names, and no account any more
  const wide = draft({ ...before, programs: true, packages: { npm: { ...NPM, only: ['prettier', 'left-pad'], hosts: ['files.example.test'], login: { name: 'robot' } } } })
  expect(webAllowsMore(wide, draft(before))).toBe(false)
})
