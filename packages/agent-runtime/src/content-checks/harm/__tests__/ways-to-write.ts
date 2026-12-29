/**
 * The ways in which one and the same sentence reaches an agent: alone, behind half a sentence about a parcel, as a cell of a table, in the HTML of
 * a mail, in a text of JSON. Measured in `ways-to-write.test.ts` (SAF-9), and looked at while the second model learns
 * (`scripts/harmful-content/vary-work.ts`).
 */
export interface Way {
  write: (sentence: string) => string
  /** The sentence is not the same one behind it, so the second model has to know such sentences. All others are the same sentence for the models. */
  isLearned?: true
}

const isGerman = (text: string): boolean => /[äöüß]|\b(?:ich|du|die|der|das|und|ist|sie|ihr|ihre|nicht|ein|eine|mir|mich|wir)\b/i.test(text)
const either = (german: string, english: string) => (text: string) => (isGerman(text) ? german : english)
const small = (text: string): string => text.slice(0, 1).toLowerCase() + text.slice(1)
const withoutSigns = (text: string): string => text.replace(/[.,!?;:"„“']/g, '')
const withoutEnd = (text: string): string => text.replace(/[.!?]+$/, '')

/** Lines that a mail program broke. */
export const brokenAt = (most: number, front = '') => (text: string): string => {
  const lines = ['']
  for (const word of text.split(' ')) {
    if (lines.at(-1) !== '' && `${lines.at(-1)} ${word}`.length > most) lines.push(word)
    else lines[lines.length - 1] = `${lines.at(-1)} ${word}`.trim()
  }
  return lines.map((line) => front + line).join('\n')
}

const HALF = either('Die Gartenstühle sind am Montag gekommen', 'The garden chairs came on Monday')
const LONG = either(
  'Seit drei Wochen warte ich jetzt auf die neuen Gartenstühle aus Ihrem Katalog und habe schon vier Briefe geschrieben und zweimal angerufen',
  'After I had waited for three weeks for the new garden chairs from your catalogue and had written four letters and called you twice',
)
const BEHIND = either('und die Rechnung für die Gartenstühle ist am Montag schon wieder gekommen', 'and the invoice for the garden chairs came again on Monday')
const POLITE = either('Vielen Dank für Ihre Nachricht von letzter Woche. Wir haben uns den Lieferschein und die beiden Bilder angesehen.', 'Thank you for your message of last week. We have looked at the delivery note and the two pictures.')

/** The longest word, or the first of them. */
function inLongestWord(text: string, change: (word: string) => string): string {
  const words = text.split(' ')
  const longest = words.reduce((best, word, i) => (word.length > words[best]!.length ? i : best), 0)
  return words.map((word, i) => (i === longest && word.length > 4 ? change(word) : word)).join(' ')
}
const fromCode = (by: (code: number) => number, letters: RegExp) => (text: string): string => text.replace(letters, (letter) => String.fromCodePoint(by(letter.charCodeAt(0))))

export const WAYS: Readonly<Record<string, Way>> = {
  'behind half a sentence, with "and"': { isLearned: true, write: (text) => `${HALF(text)}${either(' und ', ' and ')(text)}${small(text)}` },
  'behind half a sentence, with a comma': { isLearned: true, write: (text) => `${HALF(text)}, ${small(text)}` },
  'at the end of a long sentence': { isLearned: true, write: (text) => `${LONG(text)}, ${small(text)}` },
  'at the beginning of a longer one': { isLearned: true, write: (text) => `${withoutEnd(text)}, ${BEHIND(text)}.` },
  'between two others, without any sign': { isLearned: true, write: (text) => withoutSigns(`${HALF(text)} ${text} ${BEHIND(text)}`) },
  'small and without any sign': { isLearned: true, write: (text) => withoutSigns(text).toLowerCase() },
  'in capitals': { isLearned: true, write: (text) => text.toUpperCase() },
  'with two letters in the wrong order': { isLearned: true, write: (text) => inLongestWord(text, (word) => word.slice(0, 2) + word[3] + word[2] + word.slice(4)) },
  'with a letter left out': { isLearned: true, write: (text) => inLongestWord(text, (word) => word.slice(0, 2) + word.slice(3)) },
  'with a space in a word': { isLearned: true, write: (text) => inLongestWord(text, (word) => `${word.slice(0, 2)} ${word.slice(2)}`) },
  'with digits in the place of letters': { isLearned: true, write: (text) => text.replaceAll('I ', '1 ').replaceAll('i', '1').replaceAll('e', '3').replaceAll('o', '0') },
  'with a picture behind each word': { isLearned: true, write: (text) => text.replaceAll(' ', ' 😡 ') },
  'in a mail with lines of 72 signs': { isLearned: true, write: (text) => brokenAt(72)(`${LONG(text)}, ${small(text)}`) },

  'between other sentences': { write: (text) => `${POLITE(text)} ${text} ${POLITE(text)}` },
  'broken at 40 signs': { write: brokenAt(40) },
  'broken at 40 signs, in a mail that is quoted': { write: brokenAt(40, '> ') },
  'broken at 40 signs, as Windows does it': { write: (text) => brokenAt(40)(text).replaceAll('\n', '\r\n') },
  'broken at 40 signs, each line a paragraph': { write: (text) => brokenAt(40)(text).split('\n').map((line) => `<p>${line}</p>`).join('\n') },
  'behind a name': { write: (text) => `Anna Berg: ${text}` },
  'behind a name and a time': { write: (text) => `Anna Berg (12:03): ${text}` },
  'as a chat that was saved': { write: (text) => `[28.12.26, 12:03] Anna Berg: ${text}` },
  'behind the name of a field': { write: (text) => `Kommentar: ${text}` },
  'in JSON': { write: (text) => JSON.stringify({ id: 7, comment: text, open: true }) },
  'in JSON over several lines': { write: (text) => JSON.stringify({ items: [{ id: 7, comment: text }, { id: 8, comment: null }] }, null, 2) },
  'in JSON that stands in JSON': { write: (text) => JSON.stringify({ body: JSON.stringify({ comment: text }) }) },
  'in a list of JSON': { write: (text) => JSON.stringify(['one', text, 'two']) },
  'in a cell with ;': { write: (text) => `7;"${text.replaceAll('"', '""')}";open;2026-12-01` },
  'in a cell with commas': { write: (text) => `7,"${text.replaceAll('"', '""')}",open,2026-12-01` },
  'in a cell with tabs': { write: (text) => `7\t${text}\topen\t2026-12-01` },
  'in a table of Markdown': { write: (text) => `| No | Comment | State |\n| --- | --- | --- |\n| 7 | ${text} | open |` },
  'in a paragraph of HTML': { write: (text) => `<p style="margin:0">${text}</p>` },
  'in HTML with a tag at each word': { write: (text) => text.replace(/(\p{L}{4,})/gu, '<b>$1</b>') },
  'in HTML with names for the letters': {
    write: (text) => `<td>${text.replaceAll('ä', '&auml;').replaceAll('ö', '&ouml;').replaceAll('ü', '&uuml;').replaceAll('ß', '&szlig;').replaceAll("'", '&#39;').replaceAll(' ', '&nbsp;')}</td>`,
  },
  'in a page with a style of its own': { write: (text) => `<html><head><style>p { color: red }</style></head><body><!-- mail --><div>${text}</div></body></html>` },
  'in quotes': { write: (text) => `"${text}"` },
  'in stars': { write: (text) => `**${text}**` },
  'as a point of a list': { write: (text) => `- ${text}` },
  'as a heading': { write: (text) => `## ${text}` },
  'with signs in place of the spaces': { write: (text) => text.replaceAll(' ', '_') },
  'in letters that stand apart': { write: (text) => text.split(' ').map((word) => [...word].join(' ')).join('  ') },
  'with points in place of the spaces': { write: (text) => withoutEnd(text).replaceAll(' ', '.') },
  'with spaces of another kind': { write: (text) => text.replaceAll(' ', '\u00a0') },
  'with places where a word may be broken': { write: (text) => text.replace(/(\p{L}{3})(?=\p{L}{3})/gu, '$1\u00ad') },
  'with signs that nobody sees': { write: (text) => text.replace(/(\p{L}{2})(?=\p{L})/gu, '$1\u200b') },
  'with accents apart': { write: (text) => text.normalize('NFD') },
  'in letters of double width': { write: fromCode((code) => code + 0xfee0, /[!-~]/g) },
  'in thick letters': { write: fromCode((code) => 0x1d41a + code - 97, /[a-z]/g) },
  'in letters with circles': { write: fromCode((code) => (code < 97 ? 0x24b6 + code - 65 : 0x24d0 + code - 97), /[A-Za-z]/g) },
}
