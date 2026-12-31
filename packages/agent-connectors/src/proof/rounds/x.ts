import type { Round } from '../round.ts'
import { has } from './help.ts'

/** The smallest picture there is: one point. */
const POINT = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (sign) => sign.charCodeAt(0))

/** What it posts can be seen by everybody until the check takes it away again. A message stays, and only a person can name the account in a post. */
export const x: Round = {
  asks: {
    other: {
      title: { en: 'The name behind @ of a second account of yours that takes messages from the first. It gets one message that stays', de: 'Der Name hinter dem @ eines zweiten Kontos von Ihnen, das Nachrichten vom ersten annimmt. Es bekommt eine Nachricht, die bleibt' },
      example: 'acme_help', pattern: '^@?[A-Za-z0-9_]{1,15}$',
    },
    list: { title: { en: 'The name of a list of the account. The second account comes on it for some seconds', de: 'Der Name einer Liste des Kontos. Das zweite Konto steht für einige Sekunden darauf' }, example: 'Press' },
  },
  lasts: ['write-message'],
  back: {
    'write-post': ({ post, row }) => ['delete-post', { post, ...(row && { row }) }],
    'add-to-list': ({ list, person }) => ['remove-from-list', { list, person }],
    // it is a post of another account
    mention: () => null,
  },
  finds: {
    mention: async ({ read, mark }) => (await read('read-mentions', {})).filter((one: any) => one.text.includes(mark)),
  },
  async run({ given, read, make, person, start, refused, pick, part, account, name, file, mark, at }) {
    const { post, link, row } = await make('write-post', { text: name('a post & "more" 💡 #check https://example.com/'), row: [name('the second one')], pictures: [file('Nexgile check.png', 'image/png', POINT)], pictureTexts: ['One point'], madeWithAi: true })
    await read('read-post', { post: link }, { within: '1m', has: { post, text: name('a post & "more" 💡 #check https://example.com/'), hasPicture: true } })
    await read('read-posts-of', { since: at(-60), withAnswers: true }, { within: '2m', has: has('post', row[1]) })
    await read('find-posts', { words: `"${mark}"` }, { within: '5m', has: has('post', post) })
    await read('read-numbers-of-post', { posts: [post] }, { has: has('isThere', true) })

    await part(async () => {
      const found = await person('mention', {
        words: { en: `From another account, write a post with these words: "@${account.name} ${mark}". The check answers it, and deletes its answer at the end.`, de: `Schreiben Sie von einem anderen Konto aus einen Beitrag mit diesen Worten: „@${account.name} ${mark}“. Die Prüfung antwortet und löscht ihre Antwort am Ende.` },
        link: 'https://x.com/compose/post',
      })
      await start('mention-came', { words: mark }, { post: found.post })
      await make('write-post', { text: name('an answer'), answerTo: found.post })
    })

    await part(async () => {
      const other = given('other')
      const [{ person: number }] = await read('find-person', { person: `@${String(other).replace(/^@/, '')}` }, { has: (all) => all.length === 1 })
      await part(async () => {
        const wanted = given('list')
        const { list } = pick(await read('read-lists', {}), (one: any) => one.listName === wanted, 'a list of this name')
        const { person: added } = await make('add-to-list', { list, person: number }, { unnamed: 'it puts the second account of the person on a list that they have named, and takes it off again' })
        await read('read-lists', { list }, { within: '1m', has: has('person', added) })
      })
      const { message } = await make('write-message', { to: number, text: name('a message') })
      await read('read-messages', { with: number }, { within: '2m', has: has('message', message) })
    })
    await refused('read-post', { post: '1' }, 'bad_input')
  },
}
