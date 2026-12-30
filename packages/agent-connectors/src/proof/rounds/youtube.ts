import type { Round } from '../round.ts'
import { has } from './help.ts'

/** Three seconds of one colour, 64 by 64 points: a real film, because YouTube looks at what comes. */
const FILM = Uint8Array.from(atob([
  'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAPubW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAC7gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAA',
  'Axh0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAC7gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAu4AAAQAAABAAAAAAKQbWRpYQAAACBtZGhk',
  'AAAAAAAAAAAAAAAAAAAoAAAAeABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAACO21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAftzdGJsAAAAv3N0c2QA',
  'AAAAAAAAAQAAAK9hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANWF2Y0MBZAAK/+EAGGdkAAqs2UQmwEQAAAMABAAAAwAoPEiWWAEABmjr48siwP34+AAAAAAQ',
  'cGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAJtQAACbUAAAAYc3R0cwAAAAAAAAABAAAADwAACAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAAIhjdHRzAAAAAAAAAA8AAAABAAAQAAAAAAEAACgAAAAAAQAAEAAAAAABAAAAAAAAAAEAAAgAAAAAAQAAKAAAAAABAAAQAAAA',
  'AAEAAAAAAAAAAQAACAAAAAABAAAoAAAAAAEAABAAAAAAAQAAAAAAAAABAAAIAAAAAAEAABgAAAAAAQAACAAAAAAcc3RzYwAAAAAAAAABAAAAAQAAAA8AAAABAAAAUHN0c3oAAAAAAAAAAAAAAA8AAALdAAAADgAAAAwAAAAMAAAADAAAABQAAAAOAAAADAAAAAwAAAAU',
  'AAAADgAAAAwAAAAMAAAAFQAAAAwAAAAUc3RjbwAAAAAAAAABAAAEHgAAAGJ1ZHRhAAAAWm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALWlsc3QAAAAlqXRvbwAAAB1kYXRhAAAAAQAAAABMYXZmNjAuMTYuMTAxAAAACGZyZWUAAAOs',
  'bWRhdAAAAq0GBf//qdxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjQgcjMxMDggMzFlMTlmOSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjMgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25z',
  'OiBjYWJhYz0xIHJlZj0zIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDM6MHgxMTMgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MSBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTEgY3FtPTAgZGVh',
  'ZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0yIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9p',
  'bnRyYT0wIGJmcmFtZXM9MyBiX3B5cmFtaWQ9MiBiX2FkYXB0PTEgYl9iaWFzPTAgZGlyZWN0PTEgd2VpZ2h0Yj0xIG9wZW5fZ29wPTAgd2VpZ2h0cD0yIGtleWludD0yNTAga2V5aW50X21pbj01IHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhl',
  'YWQ9NDAgcmM9Y3JmIG1idHJlZT0xIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4wMACAAAAAKGWIhAAT//7q4/zLKpjc16wQpVDYVuV1NPSEkTCFsv+B9bM0IF+5UYEAAAAKQZokbEE//rUr',
  '7wAAAAhBnkJ4gh8CxwAAAAgBnmF0Q/8ExAAAAAgBnmNqQ/8ExQAAABBBmmhJqEFomUwIJ//+tSvvAAAACkGehkURLBD/AscAAAAIAZ6ldEP/BMUAAAAIAZ6nakP/BMQAAAAQQZqsSahBbJlMCCP//rUr7wAAAApBnspFFSwQ/wLHAAAACAGe6XRD/wTEAAAACAGe62pD',
  '/wTEAAAAEUGa7kmoQWyZTBRMP//+qZ01AAAACAGfDWpD/wTF',
].join('')), (sign) => sign.charCodeAt(0))
const picture = (sign: string): Uint8Array => Uint8Array.from(atob(sign), (one) => one.charCodeAt(0))
const POINT = picture('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')

/** The video is private, and for some minutes everybody with the link sees it, so that a person can comment. Whatever stands below it goes with it. */
export const youtube: Round = {
  back: {
    'upload-video': ({ video }) => ['delete-video', { video }],
    'answer-comment': ({ comment }) => ['delete-comment', { comment }],
    comment: () => null,
  },
  finds: {
    comment: async ({ read, mark }) => (await read('read-comments', {})).filter((one: any) => one.text.includes(mark) && !one.isOurs),
  },
  async run({ read, make, change, person, start, refused, part, name, file, mark, day, at }) {
    const { channel } = await read('read-channel', {})
    await read('read-channel', { channel }, { has: { channel } })
    await read('list-playlists', {})
    await read('read-numbers', { from: day(-10), to: day(-3), by: 'day' })
    await read('find-videos', { words: 'lamp', length: 'medium' }, { has: (all) => all.length > 0 })

    const { video, link } = await make('upload-video', {
      file: file('Nexgile check.mp4', 'video/mp4', FILM), title: name('a video & "more" 💡'), text: name('the text below it'), tags: ['check'], category: 'how_to', language: 'en', forChildren: false,
      captions: file('Nexgile check.srt', 'application/x-subrip', `1\n00:00:00,000 --> 00:00:02,000\n${mark}\n`),
    })
    await read('read-video', { video: link }, { within: '5m', has: { video, title: name('a video & "more" 💡'), who: 'only_us', state: 'ready' } })
    await read('list-videos-of-channel', { since: at(-60) }, { within: '2m', has: has('video', video) })
    await read('read-captions', { video }, { within: '3m', has: ({ lines }) => lines.some((one: any) => one.text.includes(mark)) })
    // YouTube allows it only to a channel that it has checked by phone
    await part(async () => void await change('change-thumbnail', { video, picture: file('Nexgile check.png', 'image/png', POINT) }))
    const { before, now } = await change('change-video', { video, title: name('a title that was changed') })
    await change('put-video-back', { video, before, now })
    await change('change-video', { video, who: 'with_the_link' })
    await read('read-video', { video }, { within: '1m', has: { title: name('a video & "more" 💡'), text: name('the text below it'), who: 'with_the_link' } })

    const { comment } = await person('comment', {
      words: { en: `Open this video and write a comment below it: "${mark}". The check answers it, hides it and shows it again, and deletes the video at the end.`, de: `Öffnen Sie dieses Video und schreiben Sie einen Kommentar darunter: „${mark}“. Die Prüfung beantwortet ihn, verbirgt ihn, zeigt ihn wieder und löscht das Video am Ende.` },
      link,
    })
    await start('comment-came', { video }, { comment })
    const answer = await make('answer-comment', { comment, text: name('an answer') })
    await read('read-comments', { video }, { within: '1m', has: has('comment', answer.comment) })
    await change('hide-comment', { comment })
    await change('show-comment', { comment })
    await read('read-comments', { video }, { within: '1m', has: has('comment', comment) })
    await refused('read-video', { video: 'aaaaaaaaaaa' }, 'bad_input')
  },
}
