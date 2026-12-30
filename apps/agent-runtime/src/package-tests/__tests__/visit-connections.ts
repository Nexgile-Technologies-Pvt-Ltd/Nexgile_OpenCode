/**
 * The three systems of the ready project "Prepare a visit", for the settings of a bench: the made-up ones, a world for each test. LinkedIn has no key, so its account is the one that an
 * administrator has connected. Google counts each question for its bill, and a question changes nothing else.
 */
import { apolloKey, DEV_GOOGLE_MAPS, DEV_LINKEDIN, type FakeApps, googleMapsKey } from '../../../../../infra/dev/fake-apps.ts'

export const VISIT_KEYS = { APOLLO_KEY: apolloKey('fabrikam'), MAPS_KEY: googleMapsKey(), LINKEDIN_SECRET: DEV_LINKEDIN.clientSecret }

export const withVisits = ({ url }: Pick<FakeApps, 'url'>) => (settings: string): string => {
  const line = (app: string, system: string, sign: object, env: keyof typeof VISIT_KEYS, more: object = {}) =>
    `      ${app}: ${JSON.stringify({ kind: 'app', settings: { app, ...sign, made_up: url }, secret: { env }, test: { worlds: `${url}/_dev/worlds`, system, ...more } })}\n`
  const lines = [
    line('apollo', 'apollo', { sign_in: 'key' }, 'APOLLO_KEY'),
    line('google-maps', 'google_maps', { sign_in: 'key', fields: { project: DEV_GOOGLE_MAPS.project } }, 'MAPS_KEY', { leaveOut: ['questions'] }),
    line('linkedin', 'linkedin', { sign_in: { area: { client_id: DEV_LINKEDIN.clientId } } }, 'LINKEDIN_SECRET', { account: 'mia' }),
  ].join('')
  return settings.replace('    connections:\n', `    features: [connections, files, flows]\n    connections:\n${lines}`)
}
