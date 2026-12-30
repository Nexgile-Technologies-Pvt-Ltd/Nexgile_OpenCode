/** EDT-5: plain text of a PDF, a mail or a text file, with its lines as the text has them (`../pasted-lines.ts`). */
import { describe, expect, test } from 'bun:test'
import { readableLines } from '../pasted-lines'
import { straightAddress, straightAddresses } from '@nexgile/ui/straight-address'

describe('sentences that a page broke in two', () => {
  test('a line that goes on in the next one is one sentence, also in an item of a list; an empty line stays one', () => {
    expect(readableLines('The basket is kept for twenty-one days after\r\nthe last change. After that it is emptied and the\r\ncustomer gets a mail.\r\n\r\n1. A customer puts something in the basket and\r\ncomes back later.\r\n2. The customer pays.')).toBe(
      'The basket is kept for twenty-one days after the last change. After that it is emptied and the customer gets a mail.\n\n1. A customer puts something in the basket and comes back later.\n2. The customer pays.',
    )
    expect(readableLines('The goods can be given back within at least\n21 days of the day on which they came in.')).toBe('The goods can be given back within at least 21 days of the day on which they came in.')
    expect(readableLines('This is a rule for everybody who is a well-\nknown customer of the shop.')).toBe('This is a rule for everybody who is a well-known customer of the shop.')
  })

  test('lines as wide as the page are one paragraph, also where the next one begins with a capital', () => {
    const german = 'Der Kunde kann die Ware innerhalb von einundzwanzig\nTagen nach dem Erhalt an den Händler zurückgeben, wenn\ndie Verpackung noch da ist und die Rechnung beiliegt.\nDanach nicht mehr.'
    expect(readableLines(german)).toBe(german.replace(/\n/g, ' '))
  })

  test('what has short lines, or ends its sentences, stays as it is', () => {
    for (const text of [
      'Olivia Owner\nAcme\nMain Street 5\n12345 Town',
      'The first sentence is long enough for the width of a page.\nthe second one begins with a small letter by mistake.',
      'Save the basket\nshow the basket',
      'name,description that is long enough to be a line\nbasket,what a customer wants to buy in the shop',
      'https://example.com/a/very/long/address/that/is/longer/than/forty\nhttps://example.com/b',
      'id\tdescription of the thing that is in this row of cells\nshop\twhat a customer sees',
      'One line',
      '',
      '\n\n',
    ])
      expect(readableLines(text)).toBe(text)
  })

  test('a heading, a row of a table, a quote and code keep their lines', () => {
    const markdown = '# A heading that is much longer than forty characters is\nnot a sentence\n\n| A column with a long name for a table | another |\n| --- | --- |\n| more than forty characters in the first cell | b |\nafter\n\n```\nconst value = theFirstOperandOfThisExpression +\n  theSecond\nreturn value of the function that is long enough and\ngoes on\n```'
    expect(readableLines(`${markdown}\n`)).toBe(markdown)
  })

  test('a long text takes no time', () => {
    const from = performance.now()
    readableLines('The basket is kept for twenty-one days after\nthe last change and '.repeat(4_000))
    readableLines(`${' '.repeat(100_000)}x\n${'- '.repeat(50_000)}`)
    expect(performance.now() - from).toBeLessThan(1_500)
  })
})

describe('typed bullets', () => {
  test('they become those of Markdown, deeper by their indentation or by their sign', () => {
    expect(readableLines('Rules:\n•\tFirst\no\tInside the first\n▪\tDeeper\n•\tSecond')).toBe('Rules:\n- First\n  - Inside the first\n    - Deeper\n- Second')
    expect(readableLines('  • First\n      • Inside\n  • Second')).toBe('- First\n  - Inside\n- Second')
    expect(readableLines('• One line')).toBe('- One line')
  })

  test('a word is no bullet, and a dash between two speakers is none', () => {
    for (const text of ['o\tthe letter\no\tagain', '– Who is there?\n– Me.', 'a • b\nc • d']) expect(readableLines(text)).toBe(text)
  })
})

describe('addresses that another program wrapped', () => {
  const wrapped = 'https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fterms%3Fv%3D2%23top&data=05%7C02%7Colivia.owner%40acme.test%7C0&reserved=0'

  test('Outlook, Teams, Google and Slack: the address inside, also when it is wrapped twice', () => {
    expect(straightAddress(wrapped)).toBe('https://example.com/terms?v=2#top')
    expect(straightAddress(`https://www.google.com/url?q=${encodeURIComponent(wrapped)}&sa=D`)).toBe('https://example.com/terms?v=2#top')
    expect(straightAddress('https://statics.teams.cdn.office.net/evergreen-assets/safelinks/2/atp-safelinks.html?url=https%3A%2F%2Fexample.com%2F&locale=en')).toBe('https://example.com/')
    expect(straightAddress('https://slack-redir.net/link?url=https%3A%2F%2Fexample.com%2F')).toBe('https://example.com/')
  })

  test('any other address stays as it is, and so does one that leads to nothing a link may be', () => {
    for (const address of ['https://example.com/?url=https%3A%2F%2Fother.example', 'https://www.google.com/search?q=https://example.com', 'https://evil-safelinks.protection.outlook.com.example/?url=https%3A%2F%2Fexample.com', 'https://eur01.safelinks.protection.outlook.com/?url=javascript%3Aalert(1)', 'https://eur01.safelinks.protection.outlook.com/', 'mailto:help@acme.test', '#place', 'no address']) expect(straightAddress(address)).toBe(address)
  })

  test('in a mail as plain text', () => {
    expect(straightAddresses(`See <${wrapped}> and (${wrapped}).`)).toBe('See <https://example.com/terms?v=2#top> and (https://example.com/terms?v=2#top).')
    expect(readableLines(`See ${wrapped}`)).toBe('See https://example.com/terms?v=2#top')
  })
})
