/**
 * Word files that came back (SGN-3.3): the file of `fixtures/returned/checkout.md`, edited as in Word
 * (`word-editor.ts`), and `fixtures/returned/libreoffice.docx`, which LibreOffice saved with comments, an answer and
 * tracked changes (`libreoffice.py` made it).
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { strToU8 } from 'fflate'
import { CHECKOUT_ID, checkout, OWN_COMMENT, RETURNED_FIXTURES, sentFile, type SentDocument } from './returned-files.ts'
import { WordEditor } from './word-editor.ts'
import { WORD_PACKAGE_LIMITS, WordRefused } from '../word-package.ts'
import { readReturned, RETURNED_LIMITS, type ReturnedChange, type ReturnedComment, type ReturnedFile } from '../word-returned.ts'

let sent: Uint8Array
beforeAll(async () => {
  sent = await sentFile({ markdown: await checkout() })
})

const edited = (edit: (word: WordEditor) => unknown, file = sent): ReturnedFile => {
  const word = new WordEditor(file)
  edit(word)
  return readReturned(word.save())
}
const comments = (file: ReturnedFile) => file.items.filter((i): i is ReturnedComment => i.kind === 'comment')
const changes = (file: ReturnedFile) => file.items.filter((i): i is ReturnedChange => i.kind !== 'comment')
/** A change in short: what, the words it takes out, the text it adds, where, and the block's text up to there. */
const brief = (file: ReturnedFile) => changes(file).map((c) => [c.kind, c.words, c.text, c.paragraph, c.span && file.blocks[c.span.block]!.text.slice(0, c.span.from).slice(-12)])

describe('comments', () => {
  test('come with their words, name, time, answers, and whether they are resolved', () => {
    const file = edited((w) =>
      w
        .comment('14 days', 'We agreed on 30 days.\nAsk Anna.', { author: 'Müller, Jörg <j@x>', answers: [{ text: 'She said 14.', author: 'Anna', at: '2026-12-22T10:01:00Z' }, { text: 'Fine.' }] })
        .comment('1 EUR', 'Too small', { nth: 2, resolved: true }),
    )
    expect(comments(file)).toEqual([
      {
        kind: 'comment',
        author: 'Müller, Jörg <j@x>',
        at: '2026-12-22T09:15:00.000Z',
        text: 'We agreed on 30 days.\nAsk Anna.',
        resolved: false,
        answers: [
          { author: 'Bob Reviewer', at: '2026-12-22T09:15:00.000Z', text: 'Fine.' },
          { author: 'Anna', at: '2026-12-22T10:01:00.000Z', text: 'She said 14.' },
        ],
        words: '14 days',
        span: { block: 0, from: 24, endBlock: 0, to: 31 },
      },
      expect.objectContaining({ text: 'Too small', resolved: true, words: '1 EUR', span: { block: 1, from: 0, endBlock: 1, to: 5 } }),
    ])
    expect(file.blocks.map((b) => b.text)).toEqual(['An invoice is due after 14 days.', '1 EUR'])
    expect(file.documents).toEqual([{ index: 1, id: CHECKOUT_ID, revision: 3 }])
    expect(file.marks.length).toBeGreaterThan(40)
    expect(file.marks.some((m) => m.changed)).toBe(false)
  })

  test('may be on several paragraphs, on nothing, or on text that is gone from the file', () => {
    const across = edited((w) => w.commentAcross('Orders placed before', 'Errors', 'Too long'))
    expect(comments(across)[0]).toMatchObject({ words: 'Orders placed before 14:00 leave the same day. Orders placed on a Sunday leave on Monday.\nconst LAST_HOUR = 14\nErrors', span: { from: 0, to: 6 } })
    const point = edited((w) => w.comment('the tax', 'Of which country?').rewrite('word/document.xml', (xml) => xml.replace(/<w:commentRange(?:Start|End)[^>]*\/>/g, '')))
    expect(comments(point)[0]).toMatchObject({ words: '', text: 'Of which country?', span: { from: 45, to: 45 } })
    const nowhere = edited((w) => w.comment('the tax', 'Of which country?').rewrite('word/document.xml', (xml) => xml.replace(/<w:comment(?:Range|Reference)[^>]*\/>/g, '')))
    expect(comments(nowhere)[0]).toMatchObject({ words: '', span: null })
    // one that begins and does not end
    const open = edited((w) => w.comment('the tax', 'x').rewrite('word/document.xml', (xml) => xml.replace(/<w:commentRangeEnd[^>]*\/>/g, '')))
    expect(comments(open)[0]).toMatchObject({ words: 'the tax' })
  })

  test('without a name, a time or a text do no harm, and a name never becomes markup', () => {
    const file = edited((w) => w.comment('the tax', ' ').comment('PayPal opens', 'ok', { author: '', at: 'yesterday' }).comment('Invoice', 'x'.repeat(RETURNED_LIMITS.textChars + 5), { author: `${'N'.repeat(300)}\u0007` }))
    expect(comments(file).map((c) => [c.author.length, c.at, c.text.length])).toEqual([
      [0, null, 2],
      [200, '2026-12-22T09:15:00.000Z', RETURNED_LIMITS.textChars],
    ])
    expect(comments(file)[1]!.text).toEndWith('x…')
  })

  test('a loop of answers ends', () => {
    const file = edited((w) =>
      w.comment('the tax', 'one', { answers: [{ text: 'two' }] }).rewrite('word/commentsExtended.xml', (xml) => {
        const [first, second] = [...xml.matchAll(/w15:paraId="(\w+)"/g)].map((m) => m[1])
        return xml.replace(`w15:paraId="${first}"`, `w15:paraId="${first}" w15:paraIdParent="${second}"`)
      }),
    )
    expect(comments(file).flatMap((c) => [c.text, ...c.answers.map((a) => a.text)]).sort()).toEqual(['one', 'two'])
  })
})

describe('tracked changes', () => {
  test('inside a paragraph', () => {
    const file = edited((w) => w.insert('on a Sunday', ' or a holiday').remove(' and nobody has to make an account first').replace('three times', 'five times').replace('2,500 EUR', '3,000 EUR'))
    expect(brief(file)).toEqual([
      ['delete', ' and nobody has to make an account first', '', null, 'on a phone,'.padStart(12)],
      ['replace', '2,500 EUR', '3,000 EUR', null, ''],
      ['insert', '', ' or a holiday', null, ' on a Sunday'],
      ['replace', 'three times', 'five times', null, 'is refused '],
    ].map((row, i) => (i === 0 || i === 3 ? [...row.slice(0, 4), expect.any(String)] : row)))
    // each block's text is what it was before
    expect(file.blocks.at(-1)!.text).toBe('If the same card is refused three times, we ask for another way to pay.')
  })

  test('of two people beside each other stay two, and one over several runs is one', async () => {
    const two = edited((w) => w.insert('the tax', ' of the country').insert('the tax', ' (VAT)', { author: 'Anna' }))
    expect(changes(two).map((c) => [c.author, c.text])).toEqual([
      ['Anna', ' (VAT)'],
      ['Bob Reviewer', ' of the country'],
    ])
    const formatted = await sentFile({ markdown: 'One **bold and** plain words here.' })
    expect(brief(edited((w) => w.remove('bold and').remove(' plain'), formatted))).toEqual([['delete', 'bold and plain', '', null, 'One ']])
  })

  test('in the text that somebody else added say whose it is, and what stands around them', () => {
    const anna = { author: 'Anna', at: '2026-12-20T10:00:00Z' }
    const annas = (edit: (w: WordEditor) => unknown) => changes(edited((w) => edit(w.insert('the tax', ' of the country, or of 2 countries,', anna)))).filter((c) => c.author !== 'Anna')
    expect(annas((w) => w.replace('2 countries', 'both'))).toMatchObject([{ kind: 'replace', words: '2 countries', text: 'both', inside: { ...anna, at: '2026-12-20T10:00:00.000Z', before: expect.stringMatching(/the tax of the country, or of $/), after: expect.stringMatching(/^,/) } }])
    expect(annas((w) => w.remove(', or of 2 countries'))).toMatchObject([{ kind: 'delete', words: ', or of 2 countries', text: '', inside: { author: 'Anna' } }])
    expect(annas((w) => w.insert('of the country', ' of the buyer'))).toMatchObject([{ kind: 'insert', words: '', text: ' of the buyer', inside: { author: 'Anna' } }])
    // beside it, or over more than it, it is a change of the document's own text
    expect(annas((w) => w.insert('2 countries,', ' always'))).toMatchObject([{ kind: 'insert', text: ' always', inside: null }])
    expect(annas((w) => w.remove('the tax of the country, or of 2 countries,'))).toMatchObject([{ kind: 'delete', words: 'the tax', inside: null }])
  })

  test('new and deleted paragraphs', () => {
    const file = edited((w) => w.addParagraphs('names the limit.', ['A shop can set lower limits.', 'It says so.']).removeParagraph('Orders placed before'))
    expect(brief(file)).toEqual([
      ['insert', '', 'A shop can set lower limits.\n\nIt says so.', 'after', 's the limit.'],
      ['delete', 'Orders placed before 14:00 leave the same day. Orders placed on a Sunday leave on Monday.', '', 'whole', ''],
    ])
  })

  test('a comment on changed words has them as they were, and one on new words has those', () => {
    const file = edited((w) => w.replace('three times', 'five times').comment('is refused ', 'Why?').insert('the tax', ' of the country').comment(' of the country', 'Which?'))
    expect(comments(file).map((c) => [c.words, c.text])).toEqual([
      ['of the country', 'Which?'],
      ['is refused', 'Why?'],
    ])
  })

  test('changes of formatting are told, and are no items', () => {
    const file = edited((w) => w.rewrite('word/document.xml', (xml) => xml.replace('<w:r><w:t xml:space="preserve">Customers pay', '<w:r><w:rPr><w:b/><w:rPrChange w:id="1" w:author="B" w:date="2026-12-22T09:15:00Z"><w:rPr/></w:rPrChange></w:rPr><w:t xml:space="preserve">Customers pay')))
    expect([file.items, file.formatting]).toEqual([[], true])
    expect(readReturned(sent).formatting).toBe(false)
  })

  test('text changed without tracking is told by the marks', () => {
    const file = edited((w) => w.typeOver('Customers pay', 'People pay').dropParagraph('A card is charged'))
    expect(file.marks.filter((m) => m.changed).map((m) => m.place)).toEqual([1])
    expect(file.marks).toHaveLength(readReturned(sent).marks.length - 1)
  })
})

describe('files', () => {
  test('of several documents name the one each item is in', async () => {
    const markdown = '## Same\n\nThe same words.'
    const documents: SentDocument[] = [{ markdown, title: 'One' }, { markdown, title: 'Two', revision: 7 }]
    const file = edited((w) => w.comment('The same words', 'In the second', { nth: 2 }), await sentFile(...documents))
    expect(file.documents.map((d) => d.revision)).toEqual([3, 7])
    expect(file.blocks[0]!.mark?.document).toBe(2)
  })

  test('with comments and suggestions of ours give them back as they were written', async () => {
    const own = readReturned(await sentFile({ markdown: await checkout(), comments: [OWN_COMMENT] }))
    expect(comments(own)).toHaveLength(1)
    expect(comments(own)[0]).toMatchObject({ author: 'Olivia Owner', at: OWN_COMMENT.entries[0]!.at, text: 'Cards only, for now?', answers: [{ author: 'Eddie Editor', text: 'Let us ask them.' }] })
  })

  test('without any mark of ours have their paragraphs as they are', () => {
    const file = edited((w) => w.comment('the tax', 'Which?').rewrite('word/document.xml', (xml) => xml.replace(/<w:bookmark(?:Start|End)[^>]*\/>/g, '')).rewrite('docProps/custom.xml', () => '<Properties/>'))
    expect(file.documents).toEqual([])
    expect(file.blocks[0]).toMatchObject({ text: expect.stringContaining('The payment page shows the total'), mark: { document: 0 } })
    expect(file.marks.length).toBeGreaterThan(40)
  })

  test('that LibreOffice saved', async () => {
    const file = readReturned(await Bun.file(join(RETURNED_FIXTURES, 'libreoffice.docx')).bytes())
    expect(file.documents).toEqual([{ index: 1, id: CHECKOUT_ID, revision: 3 }])
    expect(file.marks.filter((m) => m.changed)).toEqual([])
    const [own, others] = [comments(file).filter((c) => c.author === 'Olivia Owner'), comments(file).filter((c) => c.author !== 'Olivia Owner')]
    expect(own.map((c) => c.answers.map((a) => [a.author, a.text]))).toEqual([[['Eddie Editor', 'Let us ask them.'], ['Anna Schmidt', 'PayPal is a must for us.']]])
    expect(others).toHaveLength(20)
    expect(others.find((c) => c.resolved)?.text).toBe('Please show me the text.')
    expect(others.map((c) => c.words)).toContain('A parcel to an island takes two days more. The page says so before the customer pays.')
    expect(others.find((c) => c.text.startsWith('No.'))?.text).toBe('No. We stopped that in 2024.')
    expect(brief(file)).toEqual([
      ['delete', ' The total never changes after the customer has confirmed it.', '', null, 'ith the tax.'],
      ['insert', '', 'A shop can set lower limits.', 'after', 's the limit.'],
      ['insert', '', ' or a holiday', null, 'd on a Sunday'.slice(-12)],
      ['replace', 'three times', 'five times', null, 'is refused '.padStart(12, 'd')],
    ].map((row, i) => (i === 3 ? [...row.slice(0, 4), expect.any(String)] : row)))
  })
})

describe('refused', () => {
  const reason = (bytes: Uint8Array): string => {
    try {
      readReturned(bytes)
      return 'read'
    } catch (err) {
      if (!(err instanceof WordRefused)) throw err
      return err.reason
    }
  }
  test('what is no Word file, or has macros, or is damaged', () => {
    expect(reason(strToU8('%PDF-1.7'))).toBe('not_word')
    expect(reason(new Uint8Array())).toBe('not_word')
    expect(reason(new WordEditor(sent).part('word/vbaProject.bin', 'x').save())).toBe('macros')
    expect(reason(new WordEditor(sent).comment('the tax', 'x').rewrite('word/comments.xml', () => 'not XML').save())).toBe('unreadable')
    expect(reason(new WordEditor(sent).rewrite('word/document.xml', () => 'not XML').save())).toBe('unreadable')
  })
  test('what is too large, or says too much', () => {
    // spaces take next to nothing in the file
    expect(reason(new WordEditor(sent).comment('the tax', 'x').rewrite('word/comments.xml', (xml) => xml + ' '.repeat(WORD_PACKAGE_LIMITS.partBytes)).save())).toBe('too_large')
    const many = (n: number) => new WordEditor(sent).rewrite('word/document.xml', (xml) => xml.replace('</w:body>', `${'<w:p><w:ins w:id="1" w:author="A"><w:r><w:t>new</w:t></w:r></w:ins><w:r><w:t>x</w:t></w:r></w:p>'.repeat(n)}</w:body>`)).save()
    expect(reason(many(RETURNED_LIMITS.items))).toBe('read')
    expect(reason(many(RETURNED_LIMITS.items + 1))).toBe('too_many')
  })
  test('entities of the file are not expanded', () => {
    const bomb = new WordEditor(sent).rewrite('word/document.xml', (xml) => `<!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY f SYSTEM "file:///etc/passwd">]>${xml.replace('Customers pay', '&b;&f;')}`).save()
    const read = (() => {
      try {
        return JSON.stringify(readReturned(bomb))
      } catch (err) {
        return (err as WordRefused).reason
      }
    })()
    expect(read).not.toContain('root:')
  })
})
