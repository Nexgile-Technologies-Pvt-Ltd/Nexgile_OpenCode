import type { Round } from '../round.ts'
import { has } from './help.ts'

/** The smallest JPG that Instagram's measures allow: one point. What Instagram shows, it gets from the address that the person has named. */
const POINT = Uint8Array.from(atob('/9j/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k='), (sign) => sign.charCodeAt(0))

/** No program can delete a post on Instagram, so one stays until a person deletes it in the app. Only a person can write the comment and the message that it answers. */
export const instagram: Round = {
  asks: {
    picture: {
      title: {
        en: 'The address of a square JPG that everybody can open. The check posts it for everybody to see, and only you can delete that post, in the app of Instagram',
        de: 'Die Adresse eines quadratischen JPG, das alle öffnen können. Die Prüfung postet es für alle sichtbar, und nur Sie können diesen Beitrag löschen, in der App von Instagram',
      },
      example: 'https://www.example.com/picture.jpg', pattern: '^https?://\\S+$',
    },
  },
  lasts: ['write-post', 'answer-message'],
  back: {
    'answer-comment': ({ comment }) => ['delete-comment', { comment }],
    comment: ({ comment }) => ['delete-comment', { comment }],
    // no program deletes a message
    message: () => null,
  },
  finds: {
    // Instagram gives a comment no address of its own, and the one of its post says that this is another thing
    comment: async ({ read, mark }) => (await read('read-comments', {})).filter((one: any) => one.text.includes(mark) && !one.isOurs).map((one: any) => ({ ...one, link: `${one.link}#${one.comment}` })),
    message: async ({ read, mark }) => (await read('read-messages', { waiting: true })).filter(({ messages }: any) => messages.some((one: any) => !one.isOurs && one.text?.includes(mark))),
  },
  async run({ given, read, make, change, person, start, refused, part, account, name, file, mark, at }) {
    await read('read-account', {}, { has: { handle: account.name } })
    await read('read-numbers', { since: at(-7 * 24 * 60) })
    await part(async () => {
      const picture = file('Nexgile check.jpg', 'image/jpeg', POINT, given('picture'))
      const { post, link } = await make('write-post', { text: name('a post & "more" 💡\n\n#check'), pictures: [picture], pictureTexts: ['A picture for a check'] })
      await read('read-post', { post: link }, { within: '1m', has: { post, text: name('a post & "more" 💡\n\n#check'), parts: [{ kind: 'picture', shows: 'A picture for a check' }] } })
      await read('read-numbers', { posts: [post] }, { has: has('post', post) })
    })
    await part(async () => {
      const { post, link } = (await read('list-posts', {}, { limit: 1, has: (all) => all.length > 0 }))[0]
      const { comment } = await person('comment', {
        words: { en: `From another account, write a comment below this post: "${mark}". The check answers it, hides it and shows it again, and deletes both at the end.`, de: `Schreiben Sie von einem anderen Konto aus einen Kommentar unter diesen Beitrag: „${mark}“. Die Prüfung beantwortet ihn, verbirgt ihn, zeigt ihn wieder und löscht am Ende beide.` },
        link,
      })
      await start('comment-came', { post }, { comment })
      const answer = await make('answer-comment', { comment, text: name('an answer') })
      await read('read-comments', { post }, { within: '1m', has: has('comment', answer.comment) })
      const { comment: hidden } = await change('hide-comment', { comment })
      await read('read-comments', { post }, { within: '1m', has: (all) => all.some((one: any) => one.comment === hidden && one.isHidden === true) })
      await change('show-comment', { comment })
    })
    await part(async () => {
      const { person: who } = await person('message', {
        words: { en: `From another account, send your business account this message: "${mark}". The check answers it, and the answer stays.`, de: `Schicken Sie Ihrem Geschäftskonto von einem anderen Konto aus diese Nachricht: „${mark}“. Die Prüfung antwortet, und die Antwort bleibt.` },
        link: `https://ig.me/m/${account.name}`,
      })
      await start('message-came', { words: mark }, { person: who })
      const { message } = await make('answer-message', { person: who, text: name('an answer') })
      await read('read-messages', { person: who }, { within: '1m', has: ([talk]) => talk.messages.some((one: any) => one.message === message) })
    })
    await refused('read-post', { post: '12345' }, 'not_found')
  },
}
