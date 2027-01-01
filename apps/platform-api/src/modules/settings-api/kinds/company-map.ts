/** The entries of the company map, one file each (USE-9, docs/cloud/company-map-as-code.md). What counts is decided by people on the page: here an entry is what the code says it is. */
import { COMPANY_MAP_KINDS, type CompanyMapKept, type CompanyMapKey } from '@nexgile/platform-client'
import type { SettingsValue } from '@nexgile/platform-client/schemas/settings-kinds'
import { digestOfContent } from '../../../company-map/files/kept.ts'
import { lockMap } from '../../../company-map/store.ts'
import { ApiError } from '../../../http/errors.ts'
import { driver, type Calls, type Found } from '../driver.ts'
import { refused } from './shared.ts'

type Value = SettingsValue<'company-map-entries'>
const idOf = ({ kind, id }: CompanyMapKey): string => `${kind}-${id}`
/** `number-turnover`: no kind has a hyphen in its name. */
function keyOf(id: string): CompanyMapKey | null {
  const kind = COMPANY_MAP_KINDS.find((one) => id.startsWith(`${one}-`))
  const entry = kind && id.slice(kind.length + 1)
  return kind && entry ? { kind, id: entry } : null
}
const entry = ({ content, digest, title, area, file, state, saidAt, ...key }: CompanyMapKept): Found<Value> => ({ id: idOf(key), value: { kind: key.kind, content }, about: { title, area, file, state, saidAt }, seen: digest })
const at = ({ kind, id }: CompanyMapKey) => ({ params: { kind, entryId: id } })

/** Null: for the code there is no such entry. */
async function read(c: Calls, key: CompanyMapKey): Promise<Found<Value> | null> {
  try {
    return entry(await c.call('companyMapFiles.entry', at(key)))
  } catch (err) {
    if (err instanceof ApiError && err.code === 'not_found') return null
    throw err
  }
}

/** The page of a file says `body.content.title`; here the content is a field of the value. */
async function keep(c: Calls, key: CompanyMapKey, content: Value['content']): Promise<string> {
  try {
    return idOf(await c.call('companyMapFiles.keep', { ...at(key), body: { content } }))
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'validation_failed' || !Array.isArray(err.details)) throw err
    throw new ApiError(err.code, err.message, { details: (err.details as Array<{ path: string; message: string }>).map(({ path, message }) => ({ path: path.replace(/^body\.content/, 'body.value.content'), message })) })
  }
}
const named = ({ kind, content: { id } }: Value): CompanyMapKey => (typeof id === 'string' && id !== '' ? { kind, id } : refused('content.id', 'is needed: the name of the file without its ending'))

export const companyMap = [
  driver('company-map-entries', {
    routes: { read: ['companyMapFiles.entries', 'companyMapFiles.entry'], create: ['companyMapFiles.keep'], change: ['companyMapFiles.keep'], delete: ['companyMapFiles.leave'] },
    lock: lockMap,
    async list(c, query) {
      const { items, nextCursor } = await c.call('companyMapFiles.entries', { query })
      return { items: items.map(entry), nextCursor }
    },
    async find(c, id) {
      const key = keyOf(id)
      return key && read(c, key)
    },
    async twin(c, value) {
      const there = await read(c, named(value))
      return there?.id ?? null
    },
    // a day that Terraform made a moment of, an address where the map has the id of a person, and words of a document that are not for this token: it is the same text
    async asKept(c, given, was) {
      const { content } = given as Partial<Value>
      const key = keyOf(was.id)!
      return content && typeof content === 'object' && (content.id ?? key.id) === was.value.content.id && (await digestOfContent(c.tx!, key, content)) === was.seen ? { ...given, content: was.value.content } : given
    },
    create: (c, value) => keep(c, named(value), value.content),
    async change(c, was, { content }) {
      if (content.id !== undefined && content.id !== was.value.content.id) refused('content.id', `stays "${String(was.value.content.id)}": another name is another entry`)
      await keep(c, keyOf(was.id)!, content)
    },
    delete: async (c, was) => void (await c.call('companyMapFiles.leave', at(keyOf(was.id)!))),
  }),
]
