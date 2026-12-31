import type { Look, Round } from '../round.ts'
import { has, POINT } from './help.ts'

const ID = { type: 'string', maxLength: 64 } as const
const PLACE = { type: 'object' as const, properties: { space: ID, environment: ID, id: ID }, required: ['space', 'environment', 'id'] }
/** The address of its page says where a thing lies. */
const placeOf = ({ link }: { link: string }) => {
  const [, space, environment, id] = /\/spaces\/([^/]+)\/environments\/([^/]+)\/\w+\/([^/]+)$/.exec(link) ?? []
  return { space, environment, id }
}

/** Contentful deletes nothing that is public, and the check can end while it is, or be forbidden to take it back. */
const backOf = (what: 'entry' | 'asset', made: any): Look => ({
  look: what === 'entry' ? ['read-entry', { entry: made.entry }] : ['find-assets', { words: made.title }], within: '1s', and: [[`delete-${what}`, placeOf(made)]],
  picks: (seen) => [seen].flat().filter((one) => one[what] === made[what] && ['published', 'changed'].includes(one.state)).map((one) => [`withdraw-${what}`, placeOf(one)] as const),
})

/** An entry and a picture of our own: written, public for a moment, taken back, and deleted at the end. */
export const contentful: Round = {
  asks: {
    kind: {
      title: {
        en: 'The name of a kind of content whose entries need a title and nothing else. The check makes one, publishes it for a moment, takes it back and deletes it',
        de: 'Der Name einer Inhaltsart, deren Einträge nur einen Titel brauchen. Die Prüfung macht einen, veröffentlicht ihn kurz, nimmt ihn zurück und löscht ihn',
      },
      example: 'Nexgile check',
    },
  },
  back: { 'make-entry': (made) => backOf('entry', made), 'put-asset': (made) => backOf('asset', made) },
  tidies: {
    // no agent gets this, because nobody can bring back what is deleted. https://www.contentful.com/developers/docs/references/content-management-api/entries/delete-an-entry/
    'withdraw-entry': { right: 'content_management_manage', input: PLACE, request: { method: 'DELETE', path: '/spaces/{space}/environments/{environment}/entries/{id}/published' } },
    'withdraw-asset': { right: 'content_management_manage', input: PLACE, request: { method: 'DELETE', path: '/spaces/{space}/environments/{environment}/assets/{id}/published' } },
    'delete-entry': { right: 'content_management_manage', input: PLACE, request: { method: 'DELETE', path: '/spaces/{space}/environments/{environment}/entries/{id}' } },
    'delete-asset': { right: 'content_management_manage', input: PLACE, request: { method: 'DELETE', path: '/spaces/{space}/environments/{environment}/assets/{id}' } },
  },
  async run({ given, read, make, change, choices, refused, pick, part, name, file }) {
    await read('list-environments', {}, { has: (all) => all.some((one: any) => one.isUsual) })
    await choices('environment')
    const { language } = (await read('list-languages', {}, { has: ([first]) => first.isMain }))[0]
    await choices('language', {}, { has: has('value', language) })
    const { kind, titleField } = pick(await read('list-kinds-of-content', { words: given('kind') }), (one: any) => one.name === given('kind'), 'a kind of content with this name')
    await choices('kind', {}, { has: has('value', kind) })

    await part(async () => {
      const { entry } = await make('make-entry', { kind, values: [{ field: titleField, value: name('an entry') }] })
      await read('read-entry', { entry }, { has: { title: name('an entry'), kind, state: 'draft', lacks: [], links: [] } })
      await read('find-entries', { kind, words: name('an entry') }, { within: '2m', has: has('entry', entry) })
      await change('change-entry', { entry, values: [{ field: titleField, language, value: name('an entry, changed') }] })
      await read('read-entry', { entry }, { has: { title: name('an entry, changed') } })
      await change('publish-entry', { entry })
      await read('read-entry', { entry }, { has: { state: 'published' } })
      await change('take-back-entry', { entry })
      await change('archive-entry', { entry })
      await read('find-entries', { kind, state: 'archived' }, { within: '1m', has: has('entry', entry) })
      await change('bring-back-entry', { entry })
      await read('read-entry', { entry }, { has: { state: 'draft', title: name('an entry, changed') } })
    })
    await part(async () => {
      const { asset } = await make('put-asset', { file: file('Nexgile check.png', 'image/png', POINT), title: name('a picture'), about: 'One point, for a check.' })
      await read('find-assets', { words: name('a picture'), kind: 'image' }, { within: '2m', has: has('asset', asset) })
      await change('publish-asset', { asset })
      await change('take-back-asset', { asset })
      await change('archive-asset', { asset })
      await change('bring-back-asset', { asset })
    })
    await refused('read-entry', { entry: 'nobody-has-this' }, 'bad_input')
  },
}
