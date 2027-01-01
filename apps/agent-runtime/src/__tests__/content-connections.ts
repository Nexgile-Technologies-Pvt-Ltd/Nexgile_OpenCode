/** Contentful, Algolia, n8n, arXiv and Hacker News (APP-3) for the settings of tests with the made-up systems. The last two ask nobody who somebody is, so they have no key. */
import { type FakeApps, DEV_N8N, n8nKey, n8nPassphrase } from '../../../../infra/dev/fake-apps.ts'
import { algoliaKey, DEV_ALGOLIA } from '../../../../infra/dev/fake-apps/algolia.ts'
import { contentfulToken, DEV_CONTENTFUL } from '../../../../infra/dev/fake-apps/contentful.ts'

export const CONTENT_KEYS = { CONTENTFUL_TOKEN: contentfulToken(), ALGOLIA_KEY: algoliaKey('fabrikam', 'work'), N8N_KEY: JSON.stringify({ key: n8nKey(), signing_key: n8nPassphrase() }) }
const SETTINGS = {
  contentful: [{ sign_in: 'key', fields: { host: 'contentful.com', space: DEV_CONTENTFUL.fabrikam, environments: 'master' } }, 'CONTENTFUL_TOKEN'], algolia: [{ sign_in: 'key', fields: { app: DEV_ALGOLIA.fabrikam, region: 'us' } }, 'ALGOLIA_KEY'],
  n8n: [{ sign_in: 'key', fields: { host: DEV_N8N.host } }, 'N8N_KEY'], arxiv: [{ sign_in: 'none' }, null], 'hacker-news': [{ sign_in: 'none' }, null],
} as const
export const contentLines = ({ url }: Pick<FakeApps, 'url'>, apps = Object.keys(SETTINGS) as Array<keyof typeof SETTINGS>): string =>
  apps.map((app) => {
    const [settings, env] = SETTINGS[app]
    return `      ${app}: ${JSON.stringify({ kind: 'app', settings: { app, ...settings, made_up: url }, ...(env && { secret: { env } }), test: true })}\n`
  }).join('')
