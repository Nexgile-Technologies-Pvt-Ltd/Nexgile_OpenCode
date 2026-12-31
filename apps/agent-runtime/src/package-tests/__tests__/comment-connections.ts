/** The four systems of the ready project "Answer mentions and comments", for the settings of a bench: the made-up ones, a world for each test, with the account that an administrator has connected. */
import { DEV_GOOGLE, DEV_INSTAGRAM, DEV_X, type FakeApps, instantlyKey } from '../../../../../infra/dev/fake-apps.ts'

export const COMMENT_KEYS = { X_SECRET: DEV_X.clientSecret, YOUTUBE_SECRET: DEV_GOOGLE.client.clientSecret, INSTAGRAM_SECRET: DEV_INSTAGRAM.clientSecret, INSTANTLY_KEY: instantlyKey('fabrikam') }
const SIGN = {
  x: [{ area: { client_id: DEV_X.clientId } }, 'X_SECRET', { system: 'x', account: 'mia' }],
  youtube: [{ area: { client_id: DEV_GOOGLE.client.clientId } }, 'YOUTUBE_SECRET', { system: 'google', account: 'mia' }],
  instagram: [{ area: { client_id: DEV_INSTAGRAM.clientId } }, 'INSTAGRAM_SECRET', { system: 'instagram', account: 'mia' }],
  instantly: ['key', 'INSTANTLY_KEY', { system: 'instantly' }],
} as const

/** The four lines of the settings. */
export const commentLines = ({ url }: Pick<FakeApps, 'url'>): string =>
  Object.entries(SIGN).map(([app, [sign_in, env, world]]) => `      ${app}: ${JSON.stringify({ kind: 'app', settings: { app, sign_in, made_up: url }, secret: { env }, test: { worlds: `${url}/_dev/worlds`, ...world } })}\n`).join('')

export const withComments = (apps: Pick<FakeApps, 'url'>) => (settings: string): string => settings.replace('    connections:\n', `    connections:\n${commentLines(apps)}`)
