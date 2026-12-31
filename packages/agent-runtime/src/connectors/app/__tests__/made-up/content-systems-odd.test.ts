/** What the five systems for contents say about answers that are only half there, and about names and questions that lead nowhere (APP-3, #2148). */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { readExamples } from '@nexgile/agent-connectors/files'
import { algoliaKey, DEV_ALGOLIA } from '../../../../../../../infra/dev/fake-apps/algolia.ts'
import { contentfulToken, DEV_CONTENTFUL } from '../../../../../../../infra/dev/fake-apps/contentful.ts'
import { DEV_N8N, n8nKey, n8nPassphrase } from '../../../../../../../infra/dev/fake-apps/n8n.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld } from './world.ts'

const contentful = () => madeUpWorld({ app: 'contentful', service: 'contentful', secretOf: () => contentfulToken('fabrikam'), person: 'fabrikam', fields: { host: 'contentful.com', space: DEV_CONTENTFUL.fabrikam, environments: 'master, staging' } })
const none = (app: string, service: 'arxiv' | 'hacker_news') => madeUpWorld({ app, service, signIn: 'none', secretOf: () => null, person: 'nobody' })
const WORLDS = {
  arxiv: () => none('arxiv', 'arxiv'), 'hacker-news': () => none('hacker-news', 'hacker_news'), contentful,
  algolia: () => madeUpWorld({ app: 'algolia', service: 'algolia', person: 'fabrikam', secretOf: () => algoliaKey('fabrikam'), fields: { app: DEV_ALGOLIA.fabrikam, region: 'us' } }),
  n8n: () => madeUpWorld({ app: 'n8n', service: 'n8n', person: 'fabrikam', secretOf: () => JSON.stringify({ key: n8nKey(), signing_key: n8nPassphrase() }), fields: { host: DEV_N8N.host } }),
}

const XML = ['<feed/>', '<feed><entry/></feed>', '<feed><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/2103.21003v1</id></entry></feed>', '<OAI-PMH/>', '<OAI-PMH><ListSets><set/></ListSets></OAI-PMH>', '<html>It works</html>']
const LISTS = ['items', 'hits', 'data', 'results', 'nbHits']
const JSONS = ['{}', '[]', 'null', '[null]', '[{}]', '"yes"', '7', ...[[], [null], [{}], [{ sys: {} }], 'yes'].map((all) => JSON.stringify(Object.fromEntries(LISTS.map((name) => [name, all]))))]

describe.each(Object.entries(WORLDS))('half an answer from %s', (app, open) => {
  const world = open()
  const { actions } = readExamples(app)
  test.each(Object.keys(APPS[app]!.actions))('"%s" is no answer, and never a good end', async (action) => {
    for (const body of app === 'arxiv' ? XML : JSONS) {
      world.onTheWay(async () => new Response(body, { headers: { 'content-type': app === 'arxiv' ? 'application/xml' : 'application/json' } }))
      const wants = world.call(action, actions[action]![0]!.input as JsonObject)
      const outcome = await (APPS[app]!.actions[action]!.changes ? world.connector.write(wants) : world.connector.read(wants))
      // an index of which Algolia says nothing has no settings that we know, and a list may be empty
      if (outcome.kind === 'done') expect([body, Object.values(action === 'read-settings-of-index' ? { ...(outcome.output as JsonObject), index: [], others: [] } : [outcome.output]).flat()]).toEqual([body, []])
      else expect([body, outcome.code]).toEqual([body, expect.stringMatching(/^(bad_answer|bad_input|too_many_calls|version_changed)$/)])
    }
  })
})

describe.each(Object.entries(WORLDS).filter(([app]) => Object.values(APPS[app]!.actions).some(({ changes }) => changes)))('what never began at %s', (app, open) => {
  const world = open()
  const { actions } = readExamples(app)
  test.each(Object.entries(APPS[app]!.actions).flatMap(([action, { changes }]) => (changes ? [action] : [])))('"%s" is not found, and nobody is asked about it', async (action) => {
    let asked = 0
    world.onTheWay((_, send) => (asked++, send()))
    expect([(await world.connector.findWrite!(world.call(action, actions[action]![0]!.input as JsonObject)))?.kind, asked]).toEqual(['not_found', 0])
  })
})
