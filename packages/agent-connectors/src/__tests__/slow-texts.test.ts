import { expect, setDefaultTimeout, test } from 'bun:test'
import { slowOn } from '@nexgile/agent-spec/testing'
import { fromSlack } from '../messages/index.ts'
import { peopleIn } from '../run/google/mime.ts'
import { decoded } from '../run/mentions.ts'
import { tagsIn } from '../run/texts/html.ts'
import { readNotion } from '../run/texts/notion.ts'
import { readWiki } from '../run/texts/wiki.ts'

setDefaultTimeout(120_000)

test('messages, pages and the heads of emails are read in a time that grows with their length', () => {
  expect(slowOn({
    decoded, peopleIn, readNotion, readWiki, tagsIn,
    fromSlack: (text) => fromSlack(text, new Map(), 'B1'),
    readNotionMarkup: (text) => readNotion(`<callout>\n${text}\n</callout>`),
    tagsWithAttributes: (text) => tagsIn(`<p ${text}>a</p>`),
  })).toEqual([])
})

test('brackets that belong to no link stay as they are, also around one that does', () => {
  const words = (markdown: string) => JSON.stringify(readNotion(markdown).blocks)
  expect(words('[[a](https://a.test/x) [b] ]c')).toBe(JSON.stringify([{ kind: 'paragraph', inside: [{ kind: 'text', text: '[' }, { kind: 'text', text: 'a', link: 'https://a.test/x' }, { kind: 'text', text: ' [b] ]c' }] }]))
  expect(peopleIn('"Mia Member" <mia@acme.test>, ben@acme.test, <x@y.test>, @, a@b@c.test')).toEqual([
    { name: 'Mia Member', mail: 'mia@acme.test' }, { name: null, mail: 'ben@acme.test' }, { name: null, mail: 'x@y.test' }, { name: null, mail: 'a@b@c.test' },
  ])
})
