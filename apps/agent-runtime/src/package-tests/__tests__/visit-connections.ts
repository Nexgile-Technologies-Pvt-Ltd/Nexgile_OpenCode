/**
 * The three systems of the ready project "Prepare a visit", for the settings of a bench: the made-up ones, a world for each test. LinkedIn has no key, so its account is the one that an
 * administrator has connected. Google counts each question for its bill, and a question changes nothing else.
 */
import { apolloKey, DEV_GOOGLE_MAPS, DEV_LINKEDIN, type FakeApps, googleMapsKey } from '../../../../../infra/dev/fake-apps.ts'

export const VISIT_KEYS = { APOLLO_KEY: apolloKey('fabrikam'), MAPS_KEY: googleMapsKey(), LINKEDIN_SECRET: DEV_LINKEDIN.clientSecret }

interface World {
  system: string
  leaveOut?: readonly string[]
  account?: string
}
/** The three lines of the settings. `testOf`: what the settings say of tests, and `true` for the one made-up service that everybody shares. */
export function visitLines(url: string, testOf: (world: World) => object | true): string {
  const line = (app: string, world: World, sign: object, env: keyof typeof VISIT_KEYS): string =>
    `      ${app}: ${JSON.stringify({ kind: 'app', settings: { app, ...sign, made_up: url }, secret: { env }, test: testOf(world) })}\n`
  return [
    line('apollo', { system: 'apollo' }, { sign_in: 'key' }, 'APOLLO_KEY'),
    line('google-maps', { system: 'google_maps', leaveOut: ['questions'] }, { sign_in: 'key', fields: { project: DEV_GOOGLE_MAPS.project } }, 'MAPS_KEY'),
    line('linkedin', { system: 'linkedin', account: 'mia' }, { sign_in: { area: { client_id: DEV_LINKEDIN.clientId } } }, 'LINKEDIN_SECRET'),
  ].join('')
}

export const withVisits = ({ url }: Pick<FakeApps, 'url'>) => (settings: string): string =>
  settings.replace('    connections:\n', `    features: [connections, files, flows]\n    connections:\n${visitLines(url, (world) => ({ worlds: `${url}/_dev/worlds`, ...world }))}`)
