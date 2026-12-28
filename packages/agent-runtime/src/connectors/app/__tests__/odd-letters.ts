/**
 * A made-up system that tells what is new through a service for messages, as a few large ones do: it has to be asked to do so again and again, its
 * events are packed into messages with a token that says who sent them, and they name a mailbox and no account. A question of a start takes several
 * requests. A service account can work here in the name of people. No real system is exactly like this.
 */
import type { AppFunctions } from '@nexgile/agent-connectors/run'
import { type AppDescription, AppDescriptionSchema, type Examples, ExamplesSchema } from '@nexgile/agent-connectors/schema'

const both = (text: string) => ({ en: text, de: text })
const words = { en: [], de: [] }
const docs = 'https://docs.letters.example.test/api'
const text = (title: string) => ({ type: 'string', title })
const input = { type: 'object', properties: { person: { type: 'string', format: 'email', title: 'In whose name' } } }
const letter = { type: 'object', properties: { id: text('Number'), subject: text('Subject'), cameAt: { type: 'string', format: 'date-time', title: 'Came at' } }, required: ['id', 'cameAt'] }
const about = (title: string) => ({ version: '1', title: both(title), words, docs, right: 'letters.read', input, output: letter })
const token = { issuer: 'https://accounts.letters.example.test', keys: 'https://accounts.letters.example.test/keys', email: 'sender' }

export const LETTERS: AppDescription = AppDescriptionSchema.parse({
  id: 'letters',
  name: 'Odd Letters',
  group: 'office',
  short: both('Letters'),
  words,
  docs: { url: docs, read: '2026-12-28' },
  tried_with: 'made_up_service',
  addresses: { api: 'https://letters.example.test/v1', told: 'https://messages.example.test' },
  settings: {
    topic: { title: both('Where it tells what is new'), example: 'topics/letters', pattern: '^topics/[a-z]+$', optional: true },
    sender: { title: both('Who sends the messages'), example: 'push@letters.example.test', pattern: '^[^\\s@]+@[^\\s@]+$', optional: true },
  },
  sign_in: {
    program: { token_url: 'https://accounts.letters.example.test/token' },
    service_account: { token_url: 'https://accounts.letters.example.test/token', person: 'person', title: both('Key file'), from: docs, page: docs },
  },
  rights: { 'letters.read': { title: both('Read letters') } },
  rights_page: docs,
  account: { request: { method: 'GET', path: '/me' }, name: 'mail', id: 'number' },
  actions: { 'read-letters': { ...about('Read letters'), changes: false, output: { type: 'array', items: letter }, request: { method: 'GET', path: '/letters' }, answer: { list: 'letters' } } },
  starts: {
    'letter-came': {
      ...about('A letter came'),
      event: { token, page: docs, inside: 'message.data', account: 'mailbox', account_by: 'name', tells_only: true, renew: { every: '1d', request: { method: 'POST', at: 'told', path: '/watch', body: { topic: '${settings.topic}' } } } },
      ask: { every: '5m', id: '{id}', time: 'cameAt', code: 'letters-since' },
    },
    'letter-read': {
      ...about('A letter was read'),
      event: { token, page: docs, inside: ['message', 'data'], is: { at: 'kind', one_of: ['read'] }, account: 'mailbox', account_by: 'name', value: 'letter' },
      ask: { every: '5m', id: '{id}', time: 'cameAt', request: { method: 'GET', path: '/read', query: { since: '${run.since}', until: '${run.until}' } }, answer: { list: 'letters' } },
    },
  },
})

export const LETTERS_FUNCTIONS: AppFunctions = {
  letters: {
    async 'letters-since'({ run, limit, ask }) {
      const { value } = await ask({ method: 'GET', path: '/new', query: { since: '${run.since}', until: '${run.until}' } })
      const { ids } = value as { ids: string[] }
      if (!Array.isArray(ids)) throw new TypeError(`No list since ${run.since!}`)
      // more than that is read again for a shorter time, so nobody needs to know what they are
      if (ids.length > limit) return ids.map((id) => ({ id }))
      return Promise.all(ids.map(async (id) => (await ask({ method: 'GET', path: '/letters/{id}' }, { id })).value!))
    },
  },
}

const [came, read] = [{ id: 'l-1', subject: 'Offer', cameAt: '2027-03-30T10:20:00Z' }, { id: 'l-2', subject: 'Bill', cameAt: '2027-03-30T10:40:00Z' }]
/** As the service for messages sends it. */
const message = (event: object) => ({ message: { data: { base64url: JSON.stringify(event) }, messageId: '1' }, subscription: 'letters' })
export const LETTERS_EXAMPLES: Examples = ExamplesSchema.parse({
  settings: { topic: 'topics/letters', sender: 'push@letters.example.test' },
  account: { request: { method: 'GET', path: '/me' }, answer: { mail: 'mia@acme.test', number: 'u-1' }, name: 'mia@acme.test', id: 'u-1' },
  actions: { 'read-letters': [{ input: {}, request: { method: 'GET', path: '/letters' }, answer: { letters: [came] }, output: [came] }] },
  starts: {
    'letter-came': [{
      input: {},
      event: { body: message({ mailbox: 'mia@acme.test', count: 7 }) },
      ask: { request: { method: 'GET', path: '/new', query: { since: '${run.since}', until: '${run.until}' } }, answer: { ids: ['l-1'] }, then: [{ request: { method: 'GET', path: '/letters/l-1' }, answer: came }], nothing: { ids: [] } },
      renew: { request: { method: 'POST', path: '/watch', body: { topic: 'topics/letters' } }, answer: { until: 'tomorrow' } },
      output: came,
    }],
    'letter-read': [{
      input: {},
      event: { body: message({ mailbox: 'Mia@acme.test', kind: 'read', letter: read }) },
      ask: { request: { method: 'GET', path: '/read', query: { since: '${run.since}', until: '${run.until}' } }, answer: { letters: [read] } },
      output: read,
    }],
  },
  tasks: [{ language: 'en', text: 'x', finds: 'read-letters' }, { language: 'de', text: 'x', finds: 'read-letters' }],
})
