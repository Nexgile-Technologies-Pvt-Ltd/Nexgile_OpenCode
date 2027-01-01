/** Letters that a program took apart ("u" and its two dots) are whole in the text of every file, and its pictures stay at their places (#2498). */
import { expect, test } from 'bun:test'
import type { ReadableContentType } from '../file-types.ts'
import { openFile } from '../read-file.ts'
import { wordPicture, wordRelationships } from '../testing/drawing-file.ts'
import { fixture, markdownOf } from '../testing/fixtures.ts'
import { heading, p, run, wordFile } from '../testing/word-file.ts'

const SAID = 'Die Rückgabe bei José Weiß kostet 5 €, für Größe Å. 한국어'
const apart = SAID.normalize('NFD')

test('a text, a web page, a table, a transcript and an email', async () => {
  expect(apart).not.toBe(SAID)
  const files: Array<[ReadableContentType, string]> = [
    ['text/plain', apart],
    ['text/markdown', `# ${apart}\n\n- ${apart}`],
    ['text/html', `<h1>${apart}</h1><p>${apart}</p>`],
    ['text/csv', `a,b\n1,"${apart}"`],
    ['text/vtt', `WEBVTT\n\n00:01.000 --> 00:02.000\n${apart}`],
    ['message/rfc822', `From: Ada <ada@acme.test>\nSubject: Test\n\n${apart}`],
  ]
  for (const [type, text] of files) {
    const markdown = await markdownOf(new TextEncoder().encode(text), type)
    expect(markdown).toContain(SAID)
    expect(markdown).not.toMatch(/\p{M}/u)
  }
})

test('the pictures behind such letters are found at their places', async () => {
  const file = (said: string) =>
    wordFile({
      body: [heading(said), p(`${run(`${said} `)}${wordPicture('a')}`), p(said), p(wordPicture('b')), p(said)].join(''),
      files: { ...wordRelationships({ a: 'media/1.png', b: 'media/2.jpg' }), 'word/media/1.png': fixture('checkout-screen.png'), 'word/media/2.jpg': fixture('whiteboard.jpg') },
    })
  const read = async (said: string) => {
    const parts = []
    for await (const part of (await openFile(file(said), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', { attachments: { typeOf: () => null, max: 0 } })).parts(1)) parts.push(part!)
    return parts
  }
  const [whole] = await read(SAID)
  const [taken] = await read(apart)
  expect(taken!.markdown).toBe(whole!.markdown)
  expect(taken!.pictures).toEqual(whole!.pictures)
  expect(taken!.pictures.map(({ at }) => taken!.markdown.slice(at, at + 11))).toEqual(['[Picture 1:', '[Picture 2:'])
})
