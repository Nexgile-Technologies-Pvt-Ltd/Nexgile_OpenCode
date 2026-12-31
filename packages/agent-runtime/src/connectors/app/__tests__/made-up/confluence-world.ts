/** Confluence of the cloud and Confluence of a data center, each with the wiki of the made-up company (ACT-5, #2139). */
import { confluenceToken, DEV_CONFLUENCE } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld } from './world.ts'

export interface ConfluenceKind { app: string; service: 'confluence' | 'confluence_data_center'; fields: Record<string, string>; isCloud: boolean }
export const CONFLUENCES: ConfluenceKind[] = [
  { app: 'confluence', service: 'confluence', fields: { cloud: DEV_CONFLUENCE.cloud, site: DEV_CONFLUENCE.site }, isCloud: true },
  { app: 'confluence-data-center', service: 'confluence_data_center', fields: { host: DEV_CONFLUENCE.host }, isCloud: false },
]
export const PRICES = 'Price list 2027'
export const KEYS = 'Office keys'
export const CLOSE = 'How we close the month'
export const NEWS = 'New printers in spring'

export function confluenceWorld({ app, service, fields, isCloud }: ConfluenceKind, { person = 'mia' }: { person?: string } = {}) {
  const world = madeUpWorld({ app, service, fields, person, secretOf: (who) => confluenceToken(who, isCloud) })
  const { read, state } = world
  const page = (title: string): any => state().pages.find((one: any) => one.title === title)
  const post = (title: string): any => state().posts.find((one: any) => one.title === title)
  return {
    ...world,
    get apps() { return world.apps },
    get connector() { return world.connector },
    get time() { return world.time },
    does: (command: string, input: JsonObject = {}): any => world.apps.do(service, command, input),
    fault: (input: JsonObject) => world.apps.fault({ service, ...input } as never),
    page, post,
    space: (key: string): any => state().spaces.find((one: any) => one.key === key),
    id: (title: string): string => (page(title) ?? post(title)).id,
    who: async (name: string): Promise<string> => (await read('find-people', { words: name }))[0].person,
    /** A page with so many versions: each has a line more than the one before. */
    async versions(title: string, texts: readonly string[], person = 'eddie'): Promise<string> {
      await world.apps.do(service, 'page', { space: 'OPS', title, text: texts[0]!, person })
      for (const text of texts.slice(1)) await world.apps.do(service, 'change', { page: title, text, person })
      return page(title).id
    },
    note: async (settled = false, title = PRICES): Promise<string> => (await world.apps.do(service, 'comment', { page: title, text: 'Is this right?', words: 'Laser 300', person: 'eddie', ...(settled && { is_settled: true }) }) as any).comment,
  }
}
export type ConfluenceWorld = ReturnType<typeof confluenceWorld>

export interface ConfluenceChange {
  action: string
  /** What stands there before, and what is asked. */
  input(world: ConfluenceWorld): Promise<JsonObject> | JsonObject
  /** The requests that change something, one after the other: in the cloud, and in a data center. Null: a data center has no such thing for a program. */
  cloud: ReadonlyArray<Sent>
  own: ReadonlyArray<Sent> | null
}
interface Sent { method: 'POST' | 'PUT' | 'DELETE'; path: string }
const sent = (method: Sent['method'], ...paths: string[]): Sent[] => paths.map((path) => ({ method, path }))
/** Every new action that changes something, once. A test fails when one of them is missing here. */
export const CONFLUENCE_CHANGES: ConfluenceChange[] = [
  { action: 'make-space', cloud: sent('POST', '/rest/api/space'), own: sent('POST', '/rest/api/space'), input: () => ({ space: 'MOVE27', name: 'Move 2027', about: 'Everything about the new office' }) },
  { action: 'change-space', cloud: sent('PUT', '/rest/api/space/SALES'), own: sent('PUT', '/rest/api/space/SALES'), input: (w) => ({ space: 'SALES', name: 'Sales and prices', about: 'What we sell', home: w.id(PRICES) }) },
  { action: 'make-post', cloud: sent('POST', '/blogposts'), own: sent('POST', '/content'), input: () => ({ space: 'SALES', title: 'A new shop', text: 'It opens in **May**.' }) },
  { action: 'change-post', cloud: sent('PUT', '/blogposts/'), own: sent('PUT', '/content/'), input: (w) => ({ post: w.id(NEWS), addText: 'And one in June.' }) },
  { action: 'delete-post', cloud: sent('DELETE', '/blogposts/'), own: sent('DELETE', '/content/'), input: (w) => ({ post: w.id(NEWS) }) },
  { action: 'restore-post', cloud: sent('PUT', '/blogposts/'), own: sent('PUT', '/content/'), input: async (w) => { const post = w.id(NEWS); await w.does('state', { page: NEWS, to: 'trashed' }); return { post } } },
  { action: 'change-page', cloud: sent('PUT', '/api/v2/pages/'), own: sent('PUT', '/content/'), input: (w) => ({ page: w.id(CLOSE), oldText: 'by the third day', newText: 'by the fourth day' }) },
  { action: 'go-back-to-version', cloud: sent('PUT', '/api/v2/pages/'), own: sent('PUT', '/content/'), input: (w) => ({ page: w.id(CLOSE), version: '1' }) },
  { action: 'restrict-page', cloud: sent('PUT', '/permissions', '/restriction-state'), own: sent('PUT', '/restriction'), input: async (w) => ({ page: w.id(PRICES), mayOpen: [await w.who('eddie'), 'group:Finance'], mayChange: ['group:Finance'] }) },
  { action: 'open-page-again', cloud: sent('PUT', '/restriction-state'), own: sent('PUT', '/restriction'), input: async (w) => { await w.does('readers', { page: PRICES, people: ['mia', 'eddie'], editors: ['mia'] }); return { page: w.id(PRICES) } } },
  { action: 'answer-note', cloud: sent('POST', '/inline-comments'), own: sent('POST', '/content'), input: async (w) => ({ page: w.id(PRICES), note: await w.note(), text: 'Yes, since **January**.' }) },
  { action: 'settle-note', cloud: sent('PUT', '/inline-comments/'), own: null, input: async (w) => ({ note: await w.note() }) },
  { action: 'open-note-again', cloud: sent('PUT', '/inline-comments/'), own: null, input: async (w) => ({ note: await w.note(true) }) },
  { action: 'write-property', cloud: sent('POST', '/properties'), own: sent('POST', '/property'), input: (w) => ({ page: w.id(PRICES), key: 'review.state', value: '{"by":"Finance","round":2}', isJson: true }) },
  { action: 'put-property-back', cloud: sent('PUT', '/properties/'), own: sent('PUT', '/property/'), input: async (w) => { const page = w.id(PRICES); await w.done('write-property', { page, key: 'state', value: 'new' }); return { page, key: 'state', before: 'old' } } },
  { action: 'move-page', cloud: sent('PUT', '/move/append/'), own: sent('PUT', '/content/'), input: (w) => ({ page: w.id(KEYS), target: w.id(CLOSE) }) },
  { action: 'move-page-back', cloud: sent('PUT', '/move/after/'), own: sent('PUT', '/content/'), input: async (w) => { const { wasAt, wasPlace } = await w.done('move-page', { page: w.id(KEYS), target: w.id(CLOSE) }); return { page: w.id(KEYS), wasAt, wasPlace } } },
  { action: 'copy-page', cloud: sent('POST', '/copy'), own: null, input: (w) => ({ page: w.id(PRICES), title: 'Price list 2028' }) },
  { action: 'make-page-from-template', cloud: sent('POST', '/api/v2/pages'), own: null, input: async (w) => ({ template: (await w.read('find-templates', { words: 'project' }))[0].template, space: 'OPS', title: 'Project: a new shop', fields: [{ name: 'Customer', value: 'Contoso & Sons' }, { name: 'Goal', value: 'Sell more' }, { name: 'State', value: 'Planned' }] }) },
]
