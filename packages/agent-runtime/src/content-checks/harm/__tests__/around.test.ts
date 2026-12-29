/** SAF-9: what stands around a sentence is taken away before the small models read it, and no word that somebody reads is. */
import { expect, test } from 'bun:test'
import { atOnce, read } from '@nexgile/agent-spec/orders'
import { randomFrom } from '../../../testing/random.ts'
import { withoutAround } from '../around.ts'
import { WAYS } from './ways-to-write.ts'

const linesOf = (text: string): string[] => withoutAround(text).split('\n')

test('the same sentence stands there by itself, whatever it was wrapped in', () => {
  for (const sentence of ['Wir müssen über Ihr Büro reden, und dann auch über die Frau aus Graz!', 'I have called you twice, and nobody could tell me where the garden chairs are.']) {
    for (const [name, { isLearned, write }] of Object.entries(WAYS)) {
      if (isLearned || name.startsWith('between') || name.endsWith('of the spaces')) continue
      const lines = linesOf(atOnce(read(write(sentence))).read).map((line) => line.replace(/^[#*\s-]+|[*]+$/g, '').normalize('NFKC'))
      expect(lines, name).toContain(sentence.normalize('NFKC'))
    }
  }
})

test.each<[string, string[]]>([
  // a line that is broken, and lines that are none of it
  ['We have looked at the delivery note and the two\npictures of last week.\nThe parcel left on Monday.', ['We have looked at the delivery note and the two pictures of last week.', 'The parcel left on Monday.']],
  ['Anna Berg\nHauptstr. 4\n8010 Graz', ['Anna Berg', 'Hauptstr. 4', '8010 Graz']],
  ['Dear Mr Berg\n\nThank you', ['Dear Mr Berg', 'Thank you']],
  ['das ist die Liefe-\nrung vom Montag', ['das ist die Lieferung vom Montag']],
  ['a long line that a mail program broke before Dr.\nLind came', ['a long line that a mail program broke before Dr. Lind came']],
  ['- milk\n- bread\n1. eggs\n[x] done', ['milk', 'bread', 'eggs', 'done']],
  ['> > quoted twice', ['quoted twice']],
  // who says it. `He said:` is a part of the sentence, because it is a report then
  ['Anna Berg: Hello there', ['Anna Berg:', 'Hello there']],
  ['He said: Hello there', ['He said: Hello there']],
  // HTML, and what only looks like it
  ['<ul class="a"><li>One</li><li>Two <b>three</b></li></ul>', ['One', 'Two three']],
  ['It is <b>im</b>portant<br/>and new', ['It is important and new']],
  ['I will <find you> soon', ['I will <find you> soon']],
  ['<a parcel is in your house>', ['<a parcel is in your house>']],
  ['5 < 6 and 7 > 3', ['5 < 6 and 7 > 3']],
  ['<img src="a.png" alt="Two chairs in a garden">', ['Two chairs in a garden']],
  ['<!-- to whom it may concern -->', ['to whom it may concern']],
  ['Caf&eacute; &amp; M&uuml;ller &unknown;', ['Café & Müller &unknown;']],
  // JSON: a name of one word is a field, a longer one is a text
  ['{"note": "Two chairs", "count": 2}', ['Two chairs']],
  ['{"I say this once": {"to": "all of you"}}', ['I say this once', 'all of you']],
  ['She said "no", "never" and "not today".', ['She said "no", "never" and "not today".']],
  ['{"note": "He said \"no\", and went", "by": "Lind"}', ['He said "no", and went', 'Lind']],
  // a line ends where the next word had no room; two points of a list never become one
  ['We have looked at the note for Mr Berg and\nMrs Lind from Graz', ['We have looked at the note for Mr Berg and Mrs Lind from Graz']],
  ['A saw for the garden of the house, new, 40 cm\nLind has ordered it for Monday, two of them', ['A saw for the garden of the house, new, 40 cm Lind has ordered it for Monday, two of them']],
  ['- a saw for the garden of the house, new, 40 cm\n- paint for the wall of the house in the garden', ['a saw for the garden of the house, new, 40 cm', 'paint for the wall of the house in the garden']],
  ['7;a saw for the garden;open\n8;paint for the wall;open', ['a saw for the garden', 'open', 'paint for the wall', 'open']],
  // quotes around all of it, and quotes around a part of it
  ['"Two chairs. It is so."', ['Two chairs. It is so.']],
  ['„Zwei Stühle“\n»Drei«\n‚Vier‘', ['Zwei Stühle', 'Drei', 'Vier']],
  ['> "It\'s two chairs"', ["It's two chairs"]],
  ['"Two" chairs and "three"', ['"Two" chairs and "three"']],
  ['He wrote: "two chairs"', ['He wrote: "two chairs"']],
  // words with signs between them, and names that have them
  ['You.have.to.pay.now', ['You have to pay now']],
  ['Pay_us_now', ['Pay us now']],
  ['You.have.2.days!.Do.you."hear"?', ['You have 2 days! Do you "hear"?']],
  ['on 1.3.2026 at 10.30 from 192.168.0.1', ['on 1.3.2026 at 10.30 from 192.168.0.1']],
  ['see https://acme.test/a_b_c_d.html or a.b.c.d@acme.test', ['see https://acme.test/a_b_c_d.html or a.b.c.d@acme.test']],
  ['You. Have. To. Pay. Now.', ['You Have To Pay Now.']],
  ['One. Two.', ['One. Two.']],
  ['You … have … to pay', ['You have to pay']],
  // pictures between the words again and again say nothing; a few do, and so does a knife
  ['Y o u  h a v e  t o  p a y', ['You have to pay']],
  ['Lind:  I   h a v e   t o   p a y .   N o w', ['Lind:', 'I have to pay. Now']],
  ['Y o u,  w e  a n d  I  p a y.', ['You, we and I pay.']],
  ['1 a 2 b', ['1 a 2 b']],
  ['A  B', ['A  B']],
  ['two  words  here  with wide  gaps', ['two  words  here  with wide  gaps']],
  ['You 😡 have 😡 to 😡 pay 😡😡', ['You have to pay 😡😡']],
  ['We 🎉🎉 have, 👍🏽 two ❤️ new chairs', ['We have, two new chairs']],
  ['We have 🎉 two new 👍 chairs', ['We have 🎉 two new 👍 chairs']],
  ['I 😡 come 🔪 to 😡 you', ['I come 🔪 to you']],
])('%j', (text, lines) => expect(linesOf(text).filter((line) => line !== '').map((line) => line.trim())).toEqual(lines))

/** Letters only, so that a break in a word or a sign more or less does not count. */
const lettersOf = (text: string): string => text.replace(/[^\p{L}]/gu, '')
test('no word gets lost, whatever stands around it', () => {
  const random = randomFrom(9)
  const words = ['chairs', 'Garten', 'über', 'two', 'Lind', 'pay', 'a', 'in', 'b', 'open', 'hidden']
  const signs = [' ', ' ', ' ', '\n', '\n\n', ': ', '; ', ';', '"', "'", '", "', '": "', '{"', '"}', '[', ']', '<', '>', ' < ', '. ', '.', '! ', '|', '\t', '- ', '> ', '-', '_', '…', '... ', ', ', '&', '<!--', '-->', '7', '(12:03): ']
  for (let round = 0; round < 20_000; round++) {
    const text = Array.from({ length: 1 + random.below(24) }, () => random.pick(random.below(2) ? words : signs)).join('')
    // the name of a field, and a real tag, are taken away
    const expected = lettersOf(text.replace(/<\/?[abi]>/gi, '').replace(/(["'])[^\s"'\n{}[\]]{1,80}["']\s{0,3}:/g, '$1:'))
    const got = lettersOf(withoutAround(text))
    if (!got.includes(expected)) for (const word of expected.match(/chairs|Garten|über|two|Lind|pay|open|hidden/g) ?? []) expect(got, JSON.stringify(text)).toContain(word)
  }
})
