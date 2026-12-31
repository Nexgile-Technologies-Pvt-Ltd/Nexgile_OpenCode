import { describe, expect, test } from 'bun:test'
import { timesIn, withoutParagraph, withParagraph, withPassage } from '../storage.ts'

const PAGE = '<h1>How we pay</h1><p>Invoices up to 5,000&nbsp;&euro; are paid by the <strong>head of the cost centre</strong>.</p><ac:structured-macro ac:name="info" ac:schema-version="1"><ac:parameter ac:name="title">We pay late</ac:parameter><ac:rich-text-body><p>Bank details are <em>not</em> checked &amp; that is a risk.</p></ac:rich-text-body></ac:structured-macro><ul><li>Reminders go out after 14 days.</li><li><p>Nobody calls.</p></li></ul><table><tbody><tr><td>Keep for 6 years</td><td>M&uuml;ller</td></tr></tbody></table><ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[We pay late <p>Keep for 6 years</p>]]></ac:plain-text-body></ac:structured-macro><p>One line<br/>and another</p>'

describe('a sentence of a page', () => {
  test.each([
    ['a number in the middle', 'Reminders go out after 14 days.', 'Reminders go out after 10 days.', '<li>Reminders go out after 10 days.</li>'],
    ['the words before a form', 'Invoices up to 5,000 € are paid by the head of the cost centre.', 'Invoices up to 9,000 € are paid by the head of the cost centre.', '<p>Invoices up to 9,000&nbsp;&euro; are paid by the <strong>head of the cost centre</strong>.</p>'],
    ['the words in a form', 'are paid by the head of the cost centre.', 'are paid by the head of finance.', '<strong>head of finance</strong>'],
    ['an entity, and signs that need one', 'Müller', 'Müller & <Söhne>', '<td>M&uuml;ller &amp; &lt;Söhne&gt;</td>'],
    ['words at the end', 'Nobody calls.', 'Nobody calls. We write.', '<p>Nobody calls. We write.</p>'],
    ['a line more', 'Nobody calls.', 'Nobody calls.\nWe write.', '<p>Nobody calls.<br/>We write.</p>'],
    ['an emoji', 'Keep for 6 years', 'Keep for 10 years \u{1F600}', '<td>Keep for 10 years \u{1F600}</td>'],
  ])('%s: nothing else of the page changes', (_name, was, now, there) => {
    const next = withPassage(PAGE, was, now)
    if (typeof next === 'string') throw new Error(next)
    expect(next.storage).toContain(there)
    expect(timesIn(next.storage, now)).toBe(1)
    // and back again: the same words in the same form
    const back = withPassage(next.storage, now, was)
    expect(typeof back === 'string' ? back : back.storage.replaceAll('ü', '&uuml;')).toBe(PAGE)
  })
  test('what stands there twice, not at all, or in code is not found', () => {
    expect(withPassage('<p>Pay now.</p><p>Pay now.</p>', 'Pay now.', 'x')).toBe('passage_gone')
    expect(withPassage(PAGE, 'We never pay.', 'x')).toBe('passage_gone')
    expect(withPassage(PAGE, 'We pay late', 'x')).toBe('passage_gone')
  })
  test('words that go over a form are not written over', () => {
    expect(withPassage(PAGE, 'are paid by the head of the cost centre.', 'go to finance.')).toBe('passage_formatted')
    expect(withPassage(PAGE, 'Bank details are not checked & that is a risk.', 'Bank details are always looked at & that is safe.')).toBe('passage_formatted')
    expect(withPassage(PAGE, 'One line and another', 'One')).toEqual({ storage: PAGE.replace('One line<br/>and another', 'One') })
  })
  test('nothing of the page is read as a pattern or a tag', () => {
    const next = withPassage('<p>a.b</p><p>axb</p>', 'a.b', '$& $1 </p><script>alert(1)</script>') as { storage: string }
    expect(next.storage).toBe('<p>$&amp; $1 &lt;/p&gt;&lt;script&gt;alert(1)&lt;/script&gt;</p><p>axb</p>')
  })
})

describe('a new paragraph', () => {
  test('goes behind the block, and can go again', () => {
    for (const [after, there] of [['Bank details are not checked & that is a risk.', 'that is a risk.</p><p>Since July they are.</p></ac:rich-text-body>'], ['Reminders go out after 14 days.', '14 days.</li><li>Since July they are.</li><li><p>'], ['Nobody calls.', 'Nobody calls.</p><p>Since July they are.</p></li>']] as const) {
      const next = withParagraph(PAGE, after, 'Since July they are.') as { storage: string }
      expect(next.storage).toContain(there)
      expect(withoutParagraph(next.storage, after, 'Since July they are.')).toEqual({ storage: PAGE })
    }
  })
  test('several paragraphs and lines, also when the system wrote its ids into them', () => {
    const next = withParagraph('<p>a</p><p>z</p>', 'a', 'one\ntwo\n\nthree') as { storage: string }
    expect(next.storage).toBe('<p>a</p><p>one<br/>two</p><p>three</p><p>z</p>')
    expect(withoutParagraph('<p>a</p>\n<p local-id="7">one<br />two</p><p local-id="8">three</p><p>z</p>', 'a', 'one\ntwo\n\nthree')).toEqual({ storage: '<p>a</p><p>z</p>' })
    expect(withoutParagraph('<p>a</p><p>one, but changed</p><p>z</p>', 'a', 'one')).toBe('passage_gone')
  })
  test('there is none behind a cell of a table', () => {
    expect(withParagraph(PAGE, 'Keep for 6 years', 'x')).toBe('passage_formatted')
  })
})
