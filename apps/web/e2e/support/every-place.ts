/** The pages of Cowork, of an organisation's settings and of the account, from the lists that the app itself works with: a new page is looked at from its first day. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from './people.ts'

export interface Place {
  name: string
  /** With `:orgSlug` where the organisation stands. */
  address: string
  /** It stands behind a part that is delivered off. */
  isPart: boolean
}

const source = (path: string): string => readFileSync(join(REPO_ROOT, 'apps/web/src', path), 'utf8')

/** The addresses of `shell/routes.tsx` that need no more than an organisation: no workspace, no link that somebody was sent. Specs, Studio and the company map have tests of their own for this. */
export function areas(): Place[] {
  return [...source('shell/routes.tsx').matchAll(/^ {2}\{ name: '(\w+)', pattern: '([^']+)',.*area: '(home|agents|workspace|settings|account)'(.*)$/gm)]
    .map(([, name, pattern, , rest]) => ({ name: name!, address: pattern!.replace(/\/\*$/, ''), isPart: rest!.includes('flagOffByDefault: true') }))
    .filter(({ name, address }) => !/:(?!orgSlug)/.test(address) && !['orgSettingsHome', 'unsubscribe'].includes(name))
}
export function settings(): Place[] {
  return [...source('settings/pages/index.ts').matchAll(/^registerOrgSettingsPage\(\{ id: '([\w-]+)',(.*)$/gm)]
    .filter(([, , rest]) => !rest!.includes('ofStudio: true'))
    .map(([, id, rest]) => ({ name: `settings ${id}`, address: `/o/:orgSlug/settings/${id}`, isPart: rest!.includes(" flag: '") || rest!.includes(' flag: GROUP') }))
}
export function account(): Place[] {
  return [...source('account/AccountLayout.tsx').matchAll(/^ {2}\{ id: '([\w-]+)', labelKey(.*)$/gm)]
    .filter(([, id]) => id !== 'profile')
    .map(([, id, rest]) => ({ name: `account ${id}`, address: `/account/${id}`, isPart: rest!.includes(' flag: ') }))
}
