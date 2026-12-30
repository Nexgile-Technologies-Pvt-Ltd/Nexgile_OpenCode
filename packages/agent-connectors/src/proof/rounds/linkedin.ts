import type { Round } from '../round.ts'
import { has } from './help.ts'

/** The smallest picture there is: one point. */
const POINT = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (sign) => sign.charCodeAt(0))
const PAPER = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'

/** What it writes can be seen by everybody until the check takes it away again. Only a person can write the comment that it answers. */
export const linkedin: Round = {
  asks: {
    page: {
      title: { en: 'The number of a page that you administer. For some minutes the check writes a post there that everybody can see', de: 'Die Nummer einer Seite, die Sie verwalten. Die Prüfung schreibt dort für einige Minuten einen Beitrag, den alle sehen können' },
      example: '5515715', pattern: '^\\d{1,20}$',
    },
  },
  there: {
    'read-numbers-of-page': ({ page }) => (page === undefined ? null : { page, posts: 10 }),
    'read-company': ({ page }) => (page === undefined ? null : { company: page, withFollowers: true }),
  },
  back: {
    'write-post': ({ post }, { page }) => ['delete-post', { post, page }],
    'answer-comment': ({ comment }, { page }) => ['delete-comment', { comment, page }],
    // it goes with the post
    comment: () => null,
  },
  finds: {
    async comment({ read, mark }) {
      const found = []
      for (const { page } of await read('find-pages-i-look-after', { role: 'administrator' })) {
        const { posts } = await read('read-numbers-of-page', { page, posts: 10 })
        for (const { post } of posts.filter((one: any) => one.text.includes(mark))) found.push(...(await read('read-comments', { post })).filter((one: any) => one.text.includes(mark) && one.person !== undefined))
      }
      return found
    },
  },
  async run({ given, read, make, change, person, start, refused, name, file, mark, day }) {
    const page = given('page')
    const pages = await read('find-pages-i-look-after', { role: 'administrator' }, { has: has('page', page) })
    await read('read-company', { company: page, withFollowers: true }, { has: { page } })
    await read('read-company', { company: Array.isArray(pages) ? pages.find((one) => one.page === page)?.link : page }, { has: { page } })
    await read('read-numbers-of-page', { page, from: day(-10), to: day(-3) }, { has: { page } })

    const { post, link } = await make('write-post', { page, text: `${name('a post (with *signs*) & more')} #Check`, link: 'https://example.com/', linkTitle: name('a link'), linkPicture: file('Nexgile check.png', 'image/png', POINT) })
    await change('change-post', { page, post, text: name('a post that was changed') })
    await read('read-numbers-of-page', { page, posts: 5 }, { within: '2m', has: ({ posts }) => posts.some((one: any) => one.post === post && one.text === name('a post that was changed')) })
    await make('write-post', { text: name('in your own name'), document: file('Nexgile check.pdf', 'application/pdf', PAPER), seenBy: 'my_contacts' }, { isUnseen: true })

    const words = { en: `Open this post and write a comment on it: "${mark}". The check answers it, and deletes the post at the end.`, de: `Öffnen Sie diesen Beitrag und schreiben Sie einen Kommentar dazu: „${mark}“. Die Prüfung beantwortet ihn und löscht den Beitrag am Ende.` }
    const { comment } = await person('comment', { words, link })
    await start('comment-came', { page }, { comment })
    const answer = await make('answer-comment', { page, comment, text: name('an answer') })
    await read('read-comments', { post, comment }, { within: '1m', has: has('comment', answer.comment) })
    await change('delete-comment', { page, comment: answer.comment })
    await read('read-reactions', { post })
    await refused('read-comments', { post: 'urn:li:share:1' }, 'not_found')
  },
}
