/**
 * The package of a team that speaks for its company on X, YouTube and Instagram and writes to people with Instantly (APP-2), for tests with a whole program and the
 * made-up systems. Its actions say that nobody has to be asked: what the systems want to have asked is asked all the same.
 */
import { DEV_GOOGLE, DEV_INSTAGRAM, DEV_X, type FakeApps, instantlyKey } from '../../../../infra/dev/fake-apps.ts'
import { type Decided, entry, filesOfOffice, FREE } from './google-office.ts'

export const SOCIAL_KEYS = { X_SECRET: DEV_X.clientSecret, GOOGLE_CLIENT: DEV_GOOGLE.client.clientSecret, INSTAGRAM_SECRET: DEV_INSTAGRAM.clientSecret, INSTANTLY_KEY: instantlyKey('fabrikam') }
/** Those with an account that somebody agrees with in a browser. */
export const WITH_ACCOUNT = ['x', 'youtube', 'instagram'] as const
const SIGN = {
  x: [{ sign_in: { area: { client_id: DEV_X.clientId } } }, 'X_SECRET'], youtube: [{ sign_in: { area: { client_id: DEV_GOOGLE.client.clientId } } }, 'GOOGLE_CLIENT'],
  instagram: [{ sign_in: { area: { client_id: DEV_INSTAGRAM.clientId } } }, 'INSTAGRAM_SECRET'], instantly: [{ sign_in: 'key' }, 'INSTANTLY_KEY'],
} as const
export const socialLines = ({ url }: Pick<FakeApps, 'url'>, more: Partial<Record<keyof typeof SIGN, object>> = {}): string =>
  Object.entries(SIGN).map(([app, [sign, env]]) => `      ${app}: ${JSON.stringify({ kind: 'app', settings: { app, ...sign, made_up: url, ...more[app as keyof typeof SIGN] }, secret: { env }, test: true })}\n`).join('')

const TEXT = { type: 'string', maxLength: 300 }
export const step = (id: string, title: string, more: object) => ({ id, title, on_failure: 'stop', ...more })
export const flow = (id: string, title: string, fields: Record<string, object>, steps: object[], more: object = {}): [string, string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title, time_zone: 'Europe/Berlin', case: { key: '${input.name}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: { name: TEXT, ...fields }, required: ['name'] }, steps, deadline: '30d', ...more,
})]
export const at = (app: string, id: string, action: string, title: string, more: Partial<Decided> = {}): [path: string, text: string] => entry(id, { app, values: {}, limit: 200, action, title, ...more })
/** Every action of these tests says itself how it ended, and nothing else is looked at. What comes of an answer that is lost stands in `social-systems-killed.integration.ts`. */
const NOT_LOOKED = { read: 'channel-of-x', with: { person: '@fabrikam' }, expect: 'true' }
export const often = (more: object = {}) => ({ key: ['${run.caseId}'], effect: 'final', undo: null, ...FREE, check: NOT_LOOKED, ...more })
/** With which system each workflow works. */
export const SYSTEM_OF: Record<string, string> = {}
/** An action, and the workflow of the same name that does it with what it gets. */
export function doing(app: string, id: string, action: string, title: string, takes: string[], more: Partial<Decided> = {}): Array<[string, string]> {
  SYSTEM_OF[id] = app
  const [path, text] = at(app, id, action, title, { takes, decides: often(), ...more })
  const its = JSON.parse(text) as { input: { properties: Record<string, object> }; output: { properties: Record<string, object> } }
  const { input: { properties }, output } = its
  // whoever looks after it is asked when the package names nobody
  return [[path, JSON.stringify({ ...its, owner: 'role:operator' })], flow(id, title, properties, [step('do', title, { kind: 'action', action: id, with: Object.fromEntries(takes.map((field) => [field, `\${input.${field}}`])) })], { output: Object.fromEntries(Object.keys(output.properties).map((field) => [field, `\${steps.do.output.${field}}`])) })]
}

export const SOCIAL_FILES = (...own: Array<[string, string]>): Record<string, string> => filesOfOffice(
  Object.fromEntries(Object.entries({ x: 'X', youtube: 'YouTube', instagram: 'Instagram', instantly: 'Instantly' }).map(([app, title]) => [app, { kind: 'app', app, title, access: 'itself' }])),
  at('x', 'channel-of-x', 'find-person', 'Who is this', { takes: ['person'] }),
  ...doing('x', 'tell', 'write-post', 'Write a post on X', ['text', 'pictures', 'pictureTexts', 'answerTo']),
  ...doing('x', 'untell', 'delete-post', 'Delete a post on X', ['post']),
  ...doing('x', 'put-on-list', 'add-to-list', 'Put somebody on a list', ['list', 'person']),
  ...doing('youtube', 'film', 'upload-video', 'Bring a video', ['file', 'title', 'text', 'forChildren', 'captions', 'captionsLanguage', 'picture', 'madeWithAi']),
  ...doing('youtube', 'film-change', 'change-video', 'Change a video', ['video', 'who', 'title', 'goesPublicAt']),
  ...doing('youtube', 'film-picture', 'change-thumbnail', 'Another picture for a video', ['video', 'picture']),
  ...doing('youtube', 'film-answer', 'answer-comment', 'Answer under a video', ['comment', 'text']),
  ...doing('youtube', 'film-hide', 'hide-comment', 'Hide a comment under a video', ['comment']),
  ...doing('youtube', 'film-show', 'show-comment', 'Show a comment under a video', ['comment']),
  ...doing('instagram', 'picture', 'write-post', 'Post a picture', ['text', 'pictures', 'pictureTexts']),
  ...doing('instagram', 'picture-answer', 'answer-comment', 'Answer under a picture', ['comment', 'text']),
  ...doing('instagram', 'picture-hide', 'hide-comment', 'Hide a comment under a picture', ['comment']),
  ...doing('instagram', 'picture-show', 'show-comment', 'Show a comment under a picture', ['comment']),
  ...doing('instantly', 'campaign-on', 'start-campaign', 'Start a campaign', ['campaign']),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A post is written', workflow: 'tell', input: { name: 'one', text: 'x' }, must: true, expect: { actions: [{ action: 'tell', times: 1 }] } })],
  ...own,
)
/** Every mention of the last day gets an answer that somebody says yes or no to. A no ends that answer alone. */
export const MENTIONS: Array<[string, string]> = [
  at('x', 'mentions', 'read-mentions', 'Who spoke to us', { takes: ['since'], gives: ['post', 'text', 'handle', 'likes'] }),
  ...doing('x', 'answer', 'write-post', 'Answer on X', ['text', 'answerTo'], { decides: often({ key: ['${run.caseId}', '${input.answerTo}'] }) }),
  flow('mentions-of-the-day', 'Answer the mentions of a day', { since: { type: 'string', format: 'date-time' } }, [
    step('read', 'Read them', { kind: 'read', read: 'mentions', with: { since: '${input.since}' } }),
    step('sort', 'Those that many like first', { kind: 'data', results: { all: { value: 'sort(${steps.read.output}, "likes", "down")', schema: { type: 'array', items: { type: 'object', properties: { post: TEXT, text: { type: 'string', maxLength: 30_000 }, handle: TEXT, likes: { type: 'integer' } } } } } } }),
    step('each', 'An answer to each', { kind: 'each', items: '${steps.sort.output.all}', at_once: 10, max: 50, on_failure: 'continue', steps: [
      step('answer', 'Answer it', { kind: 'action', action: 'answer', with: { text: 'Thank you, ${item.handle}. We look at it.', answerTo: '${item.post}' } }),
    ], output: { post: '${steps.answer.output.post}' } }),
  ]),
]
