/**
 * AGT-2: the forms of a quoted passage the write tools look for (quote-forms.ts): a client quotes the Markdown that
 * read_spec_document shows, a document's text holds no Markdown marks.
 */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../http/errors.ts'
import { firstFoundForm, insertedAfter, quoteForms } from '../tools/quote-forms.ts'

describe('quoteForms', () => {
  test('as written, then without block markers, then also without bold and code marks', () => {
    expect(quoteForms({ exact: '### Requirement 1: **Sign in** with `email`' }).map((f) => f.quote.exact)).toEqual([
      '### Requirement 1: **Sign in** with `email`',
      'Requirement 1: **Sign in** with `email`',
      'Requirement 1: Sign in with email',
    ])
    expect(quoteForms({ exact: '1. WHEN a person asks\n2. THE SYSTEM SHALL' }).map((f) => f.quote.exact)).toEqual(['1. WHEN a person asks\n2. THE SYSTEM SHALL', 'WHEN a person asks\nTHE SYSTEM SHALL'])
    for (const marker of ['- ', '* ', '+ ', '> ', '1) ', '- [ ] ', '- [x] ']) expect(quoteForms({ exact: `${marker}Item` }).map((f) => f.quote.exact)).toEqual([`${marker}Item`, 'Item'])
  })

  test('a sentence that runs onto an indented next line is also tried without that indentation (a list item, as its text holds it)', () => {
    expect(quoteForms({ exact: '- **API.** stores an invitation and\n  queues its email' }, '- **API.** stores it and\n  queues the email').map((f) => [f.quote.exact, f.text])).toEqual([
      ['- **API.** stores an invitation and\n  queues its email', '- **API.** stores it and\n  queues the email'],
      ['**API.** stores an invitation and\n  queues its email', '**API.** stores it and\n  queues the email'],
      ['API. stores an invitation and\n  queues its email', '**API.** stores it and\n  queues the email'],
      ['- **API.** stores an invitation and\nqueues its email', '- **API.** stores it and\nqueues the email'],
      ['**API.** stores an invitation and\nqueues its email', '**API.** stores it and\nqueues the email'],
      ['API. stores an invitation and\nqueues its email', '**API.** stores it and\nqueues the email'],
    ])
    // a quote without an indented line gets no more forms
    expect(quoteForms({ exact: 'one line\nanother' }).map((f) => f.quote.exact)).toEqual(['one line\nanother'])
  })

  test('a replacement keeps its code and bold words, also when only they change', () => {
    expect(quoteForms({ exact: 'reads `activeSeries`' }, 'reads `numSeries`').map((f) => [f.quote.exact, f.text])).toEqual([
      ['reads `activeSeries`', 'reads `numSeries`'],
      ['reads activeSeries', 'reads `numSeries`'],
    ])
    expect(quoteForms({ exact: 'reads numSeries' }, 'reads `numSeries`')).toEqual([{ quote: { exact: 'reads numSeries' }, text: 'reads `numSeries`' }])
    // whether it changes nothing is said where the passage is found, so the form with the document's words stays
    expect(quoteForms({ exact: 'reads `numSeries`' }, 'reads `numSeries`').map((f) => [f.quote.exact, f.text])).toEqual([
      ['reads `numSeries`', 'reads `numSeries`'],
      ['reads numSeries', 'reads `numSeries`'],
    ])
  })

  test('WLK-1: a link is looked for by its words, and one in the replacement stays a link', () => {
    const quote = 'The caretaker gives the PIN in [Sign in](/.nexgile/features/sign-in.md).'
    expect(quoteForms({ exact: quote }, 'The app makes the PIN in [Sign in](/.nexgile/features/sign-in.md).').map((f) => [f.quote.exact, f.text])).toEqual([
      [quote, 'The app makes the PIN in [Sign in](/.nexgile/features/sign-in.md).'],
      ['The caretaker gives the PIN in Sign in.', 'The app makes the PIN in [Sign in](/.nexgile/features/sign-in.md).'],
    ])
    const last = (exact: string) => quoteForms({ exact }).at(-1)!.quote.exact
    expect(last('- **[Book](https://a.test/x_(1) "Go")** and [Cancel](<a b.md>), [here][1], a[0](1)')).toBe('Book and Cancel, [here][1], a0')
    // beside the quote too, and a picture has no words in the text
    expect(quoteForms({ exact: 'once', prefix: '[Sign in](x.md) ', suffix: '' }).at(-1)!.quote).toEqual({ exact: 'once', prefix: 'Sign in ', suffix: '' })
    expect(quoteForms({ exact: '![Plan](plan.png)' }).map((f) => f.quote.exact)).toEqual(['![Plan](plan.png)'])
  })

  test('plain text has one form; marks in the middle of a line stay', () => {
    expect(quoteForms({ exact: 'accept each link once' })).toEqual([{ quote: { exact: 'accept each link once' } }])
    expect(quoteForms({ exact: 'a - b # c' }).map((f) => f.quote.exact)).toEqual(['a - b # c'])
  })

  test('the prefix, the suffix and a replacement go to the quote\'s level', () => {
    const forms = quoteForms({ exact: '## Introduction', prefix: '# Title\n', suffix: '\n**Note**' }, '## Overview')
    expect(forms).toEqual([
      { quote: { exact: '## Introduction', prefix: '# Title\n', suffix: '\n**Note**' }, text: '## Overview' },
      { quote: { exact: 'Introduction', prefix: 'Title\n', suffix: '\n**Note**' }, text: 'Overview' },
      { quote: { exact: 'Introduction', prefix: 'Title\n', suffix: '\nNote' }, text: 'Overview' },
    ])
  })

  test('the blocks beside the quote have one line ending between them, as the document\'s text has', () => {
    const last = (quote: Parameters<typeof quoteForms>[0]) => quoteForms(quote).at(-1)!.quote
    // the Markdown has a blank line after a heading
    expect(last({ exact: '#### Acceptance Criteria', suffix: '\n\n1. WHEN <trigger>' })).toEqual({ exact: 'Acceptance Criteria', suffix: '\nWHEN <trigger>' })
    // the client left the line ending out: the marks say where a block begins
    expect(last({ exact: '#### Acceptance Criteria', suffix: '1. WHEN <trigger>' })).toEqual({ exact: 'Acceptance Criteria', suffix: '\nWHEN <trigger>' })
    expect(last({ exact: '#### Acceptance Criteria', suffix: 'A person asks.' })).toEqual({ exact: 'Acceptance Criteria', suffix: '\nA person asks.' })
    expect(last({ exact: '#### Acceptance Criteria', prefix: 'so that <benefit>' })).toEqual({ exact: 'Acceptance Criteria', prefix: 'so that <benefit>\n' })
    expect(last({ exact: '#### Acceptance Criteria', prefix: '**User Story:** so that <benefit>\n\n' })).toEqual({ exact: 'Acceptance Criteria', prefix: 'User Story: so that <benefit>\n' })
    // words of the same paragraph stay beside each other, and a quote without a prefix or a suffix gets no more forms
    expect(quoteForms({ exact: 'each link', prefix: 'accept ', suffix: ' once' })).toEqual([{ quote: { exact: 'each link', prefix: 'accept ', suffix: ' once' } }])
    expect(quoteForms({ exact: '#### Acceptance Criteria' }).map((f) => f.quote.exact)).toEqual(['#### Acceptance Criteria', 'Acceptance Criteria'])
  })

  test('a row copied from a table, or a part of one, has its cells one to a line, as the document\'s text has', () => {
    const last = (quote: Parameters<typeof quoteForms>[0], text?: string) => quoteForms(quote, text).at(-1)!
    expect(last({ exact: '| `batch` | 500 | a \\| b |', prefix: '| --- | --- | --- |\n' }, '| `batch` | 600 | a \\| b |')).toEqual({ quote: { exact: 'batch\n500\na | b' }, text: '| `batch` | 600 | a \\| b |', cells: true })
    expect(last({ exact: '| Key | For |\n| --- | --- |\n| **a** | b |' }).quote).toEqual({ exact: 'Key\nFor\na\nb' })
    // the pipes of a single cell are the table's own
    expect(last({ exact: '| 500 |' }, '| 600 |')).toEqual({ quote: { exact: '500' }, text: '600', cells: true })
    expect(last({ exact: '500 |' }, '600 |\n| `max` | 2')).toEqual({ quote: { exact: '500' }, text: '600 |\n| `max` | 2', cells: true })
    for (const exact of ['a \\| b', '| --- | --- |']) expect(quoteForms({ exact }).some((f) => f.cells)).toBe(false)
  })

  test('several lines have one line ending where the Markdown has a blank line', () => {
    expect(quoteForms({ exact: '1. WHEN a\n\n2. WHEN b' }).at(-1)!.quote).toEqual({ exact: 'WHEN a\nWHEN b' })
  })

  test('leaves out a form that is empty or repeats one, and keeps one that changes nothing', () => {
    expect(quoteForms({ exact: '## ' }).map((f) => f.quote.exact)).toEqual(['## '])
    expect(quoteForms({ exact: '**' }).map((f) => f.quote.exact)).toEqual(['**'])
    // the replacement equals the quote once the marks are gone: the document refuses it, and says why (`replacesNothing`)
    expect(quoteForms({ exact: '**Sign in**' }, 'Sign in').map((f) => f.quote.exact)).toEqual(['**Sign in**', 'Sign in'])
    expect(quoteForms({ exact: 'Same' }, 'Same')).toEqual([{ quote: { exact: 'Same' }, text: 'Same' }])
  })
})

describe('firstFoundForm', () => {
  const notFound = () => new ApiError('anchor_not_found', 'not there', { details: { reason: 'not_found' } })

  test('tries the next form only when the passage is not found, and answers the first that is', async () => {
    const tried: string[] = []
    const out = await firstFoundForm(quoteForms({ exact: '### **Title**' }), async (f) => {
      tried.push(f.quote.exact)
      if (f.quote.exact !== 'Title') throw notFound()
      return 'made'
    })
    expect(out).toBe('made')
    expect(tried).toEqual(['### **Title**', '**Title**', 'Title'])
  })

  test('another refusal (ambiguous, forbidden, a credential) answers at once', async () => {
    const tried: string[] = []
    const err = await firstFoundForm(quoteForms({ exact: '### Title' }), async (f) => {
      tried.push(f.quote.exact)
      throw new ApiError('anchor_ambiguous')
    }).catch((e: unknown) => e)
    expect((err as ApiError).code).toBe('anchor_ambiguous')
    expect(tried).toEqual(['### Title'])
  })

  test('none found: the first refusal answers; no form at all: anchor_not_found', async () => {
    let n = 0
    const err = await firstFoundForm(quoteForms({ exact: '### Title' }), async () => {
      throw new ApiError('anchor_not_found', `refusal ${++n}`)
    }).catch((e: unknown) => e)
    expect((err as ApiError).message).toBe('refusal 1')
    expect(((await firstFoundForm([], async () => 'x').catch((e: unknown) => e)) as ApiError).code).toBe('anchor_not_found')
  })
})

describe('insertedAfter', () => {
  test('a sentence after a sentence gets the space that was left out', () => {
    const cases: Array<[string, string]> = [
      ['The oldest page goes first.', 'Severe pages go before it.'],
      ['Who is called?', '**Nobody** at night.'],
      ['It waits (for a person).', '(See the rota.)'],
      ['Er wartet;', 'über Nacht länger.'],
      ['انتهى.', 'ثم يبدأ من جديد.'],
    ]
    for (const [quoted, text] of cases) expect(insertedAfter(quoted, text)).toBe(` ${text}`)
  })

  test('every other text stays as it is written', () => {
    const cases: Array<[string, string]> = [
      ['The queue holds 200 page', 's'],
      ['at night', ', and on Sundays'],
      ['It ends.', ' It begins again.'],
      ['It ends.', '\n4. WHEN it ends'],
      ['version 1.', '2'],
      ['夜に送る.', '朝まで待つ。'],
      ['The queue', 'Pager'],
    ]
    for (const [quoted, text] of cases) expect(insertedAfter(quoted, text)).toBe(text)
  })
})
