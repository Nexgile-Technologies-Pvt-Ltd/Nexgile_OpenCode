/**
 * Whoever writes a package by hand writes something wrong (#2215). Each of these mistakes was made in a package that is right: the check has to
 * name the file and the line in which it is, and say what to write there.
 */
import { describe, expect, test } from 'bun:test'
import { meantPath } from '../../files/paths.ts'
import { askedIn } from '../finding.ts'
import { DurationSchema } from '../../schema/index.ts'
import { checkPackage } from '../index.ts'
import { bytes, found, good, text } from './helpers.ts'

const FLOW = 'workflows/refund.yaml'
/** What is said about a package in which one thing is changed, without what was said before. */
const said = (change: (files: Map<string, Uint8Array>) => void) => {
  const files = new Map(good('refund'))
  change(files)
  const before = new Set(checkPackage(good('refund')).findings.map(({ file, message }) => file + message))
  return checkPackage(files).findings.filter(({ file, message }) => !before.has(file + message)).map(({ severity, file, line, message, fix }) => ({ severity, file, line, message, fix }))
}
const inFlow = (from: string, to: string) => said((files) => {
  const old = text(files.get(FLOW))
  expect(old).toContain(from)
  files.set(FLOW, bytes(old.replace(from, () => to)))
})
const TITLE = 'title: Refund a customer'

describe('one line of a file', () => {
  for (const [what, to, words, fix] of [
    ['no blank behind the colon', 'title:Refund', 'Write a blank behind "title:".', 'write a blank behind "title:"'],
    ['no colon', 'title Refund', 'There is no ":" in this line.', 'write ":" and a blank behind the name of the field: "title: …"'],
    ['a sign of other languages', 'title = Refund', 'in place of "="', 'write ":" and a blank in place of "=": "title: …"'],
    ['a comment of other languages', '// the title\ntitle: Refund', 'Write "#" in front of a comment.', 'write "#" in front of a comment'],
    ['a quotation mark that nobody closes', 'title: "Refund', 'is never closed', 'write " at the end of the text'],
    ['a quotation mark inside', 'title: "The "small" refund"', 'The text ends before this place', 'write \\" for a quotation mark inside it'],
    ['a single one inside', "title: 'It's a refund'", 'The text ends before this place', "write '' for a single one inside it"],
    ['a sign that begins something else', 'title: @refund', 'no text begins with @', 'put the whole text in quotes: "@…"'],
    ['bold words of a chat', 'title: *Refund*', 'stands for another part of this file', 'write the part out here, or put the text in quotes: "*Refund*"'],
    ['the brackets of other programs', 'title: {{input.letter}}', 'Write a value from the case as', 'write a value from the case as "${…}" and not as "{{…}}"'],
    ['a text behind the sign for lines', 'title: | Refund', 'Behind "|" the line ends.', 'write the text into the lines below, further to the right'],
    ['a list in the line of its field', 'title: - Refund', 'A list begins in the line below its field.', 'put it there, or put the text in quotes'],
    ['a path of Windows', 'title: "C:\\work"', 'Between double quotes', 'write "\\\\" for the sign itself, or put the text in single quotes'],
    ['a field too far to the right', '  title: Refund', 'The indentation of this line does not fit', 'begin this line in the same column as the other fields of its group'],
    ['a merge that nobody has finished', '<<<<<<< HEAD\ntitle: a\n=======\ntitle: b\n>>>>>>> main', 'Here Git has joined two versions', 'keep the lines of one of them, and take out those that begin with "<<<<<<<", "=======" and ">>>>>>>"'],
  ] as const) {
    test(what, () => {
      expect(inFlow(TITLE, to)).toEqual([{ severity: 'error', file: FLOW, line: 2, message: expect.stringContaining(words), fix: expect.stringContaining(fix) }])
    })
  }

  test('an item of a list with another sign, or without a blank', () => {
    expect(inFlow('  - id: read-letter', '  * id: read-letter')).toMatchObject([{ line: 21, message: 'Write "- " in front of an item of a list.' }])
    expect(inFlow('  - id: read-letter', '  -id: read-letter')).toMatchObject([{ line: 21, message: 'Write a blank behind "-": "- id: …".' }])
  })

  test('lines around a file that came out of a chat, and a line of "---" at its end', () => {
    const whole = (to: (old: string) => string) => said((files) => files.set(FLOW, bytes(to(text(files.get(FLOW))))))
    expect(whole((old) => `\`\`\`yaml\n${old}\`\`\`\n`)).toMatchObject([{ line: 1, message: expect.stringContaining('came along from the page or the chat') }])
    expect(whole((old) => `${old}---\n`)).toMatchObject([{ message: 'Nothing follows the "---" at the end of this file. Take it out.' }])
    expect(whole((old) => `${old}---\n${old}`)).toMatchObject([{ message: 'This file holds a second document after "---". Write one thing into each file.' }])
  })

  test('the word for a type that people know from elsewhere', () => {
    const type = (word: string) => inFlow('letter: { type: string, maxLength: 20000 }', `letter: { type: ${word}, maxLength: 20000 }`).map(({ line, message, fix }) => [line, message, fix.replace(/^.*?: /, '')])
    for (const [word, message, fix] of [
      ['strin', 'There is no type "strin". Did you mean "string"?', 'write "string".'],
      ['String', 'There is no type "String". Did you mean "string"?', 'write "string".'],
      ['Float', 'Write "type: string" with "format: decimal".', 'write "type: string" with "format: decimal".'],
      ['datetime', 'Write "type: string" with "format: date-time".', 'write "type: string" with "format: date-time".'],
      ['whatever', 'The type is one of "string", "integer", "boolean", "array" and "object".', 'write one of "string", "integer", "boolean", "array" and "object".'],
      ['constructor', 'The type is one of "string", "integer", "boolean", "array" and "object".', 'write one of "string", "integer", "boolean", "array" and "object".'],
    ]) expect(type(word!)).toEqual([[18, message!, fix!]])
  })

  test('a field that is required and is called something else', () => {
    expect(inFlow('required: [invoiceId, letter]', 'required: [invoiceId, leter]')).toContainEqual(expect.objectContaining({ line: 19, message: '"leter" is required, but there is no such field in "properties". Did you mean "letter"?' }))
  })
})

describe('a value that is none', () => {
  const change = (base: Parameters<typeof good>[0], file: string, from: string, to: string) => {
    const old = text(good(base).get(file))
    expect(old).toContain(from)
    return checkPackage(new Map([...good(base), [file, bytes(old.replace(from, () => to))]])).findings.filter((one) => one.file === file).map(({ line, message, fix }) => `${line}: ${message} => ${fix}`)
  }

  test('0 for a text or a list that may be as long as it likes', () => {
    expect(inFlow('maxLength: 20000', 'maxLength: 0')).toMatchObject([{ line: 18, message: 'With 0 this text would always be empty. Take "maxLength" out when it may have any length, or write at least 1.', fix: expect.stringContaining('take "maxLength" out when it may have any length, or write at least 1') }])
    expect(inFlow('letter: { type: string, maxLength: 20000 }', 'letter: { type: array, items: { type: string }, maxItems: 0 }')).toMatchObject([{ line: 18, message: expect.stringContaining('With 0 this list would always be empty.') }])
  })

  test('nothing, where one of several forms is possible', () => {
    const judge = 'judges/shape.yaml'
    expect(change('bills', judge, text(good('bills').get(judge)).match(/^scale:[^]*?(?=^\S)/m)![0], 'scale:\n')).toEqual([expect.stringMatching(/^\d+: Here stands nothing \(null\), but it has to be "yes_no", "percent" or a group of fields\. => At "scale" in judges\/shape\.yaml: write "yes_no", "percent" or a group of fields\.$/)])
  })

  test('words that the settings of an area have too are whole sentences here', () => {
    const wrong = (from: string, to: string) => change('everything', 'agent-package.yaml', from, to)
    expect(wrong('model: judge', 'model: Judge 1')).toEqual([expect.stringContaining('"model" is not a role of a model: small letters, digits and "-", at most 63. =>')])
    expect(wrong('usd: "0.02"', 'usd: "two cents"')).toContainEqual(expect.stringContaining('"usd" is not an amount such as "0.002". =>'))
    expect(wrong('usd: "0.02"', 'usd: 0.02').join()).toContain('Write an amount as text, such as "0.002".')
  })

  test('a currency, a time and a fixed word, as people write them', () => {
    const currency = (word: string) => change('refund', 'ontology/reads/get-invoice.yaml', 'currency: EUR', `currency: ${word}`)[0]!.split(' => ')
    for (const [word, meant] of [['eur', 'EUR'], ['Euro', 'EUR'], ['"€"', 'EUR'], ['"$"', 'USD'], ['chf', 'CHF']]) expect([word, currency(word!)]).toEqual([word, [`16: A currency has three capital letters, as in ISO 4217. Did you mean "${meant}"?`, expect.stringContaining(`write "${meant}".`)]])
    expect(currency('money')).toEqual(['16: A currency has three capital letters, as in ISO 4217. For example "EUR".', expect.stringContaining('write one in this form: "EUR".')])

    const time = (word: string) => DurationSchema.safeParse(word).error?.issues[0]?.message.replace('Write a whole number and s, m, h or d (seconds, minutes, hours, days). ', '') ?? 'right'
    expect(['48h', '48H', '2 hours', '30 min', '1 Day', '90sec.', '1.5h', '5 weeks', '0 min', '2 mo'].map(time)).toEqual([
      'right', 'Did you mean "48h"?', 'Did you mean "2h"?', 'Did you mean "30m"?', 'Did you mean "1d"?', 'Did you mean "90s"?', 'For example "48h".', 'For example "48h".', 'For example "48h".', 'For example "48h".',
    ])

    expect(inFlow('kind: agent', 'kind: agnet')).toContainEqual(expect.objectContaining({ message: expect.stringMatching(/^The kind of a step is one of ".*"\. Did you mean "agent"\?$/), fix: expect.stringContaining('write "agent".') }))
    expect(inFlow('kind: manual', 'kind: manuel')).toContainEqual(expect.objectContaining({ message: 'A workflow starts by "manual", "api", "event", "app" or "schedule". Did you mean "manual"?' }))
    expect(change('refund', 'ontology/reads/get-invoice.yaml', 'state: approved', 'state: aproved').join()).toContain('Did you mean "approved"?')
  })

  test('a field of a rule that is misspelled in its table', () => {
    const rule = 'ontology/rules/refund-by-country.yaml'
    const [name] = text(good('countries').get(rule)).match(/when: \{ (\w+)/)!.slice(1) as [string]
    expect(change('countries', rule, `when: { ${name}`, `when: { ${name}s`).join()).toContain(`There is no field "${name}s" in the input of this rule. Did you mean "${name}"?`)
  })

  test('a row of a test that holds nothing', () => {
    const file = 'tests/target-of-each-country.yaml'
    expect(change('targets', file, '    target:\n', '    target:\n      -\n').join()).toContain('This is no row: a row is a group of fields, each with its value. => Write the fields of "target" in line')
  })

  test('since when a search of the web looks', () => {
    const file = 'ontology/reads/search-videos.yaml'
    const wrong = (from: string, to: string) => change('customs-news', file, from, to)
    expect(wrong('since: year', 'since: years')).toEqual(['4: Write "day", "week", "month", "year" or a day such as "2027-01-31". => At "call.since" in ontology/reads/search-videos.yaml: write "day", "week", "month", "year" or a day such as "2027-01-31".'])
    expect(wrong('since: year', 'since: "2027-02-30"')).toHaveLength(1)
    expect(wrong('country: DE', 'country: Germany')).toEqual([expect.stringContaining('Write the two letters of a country, such as "DE".')])
    expect(wrong('language: en', 'language: english')).toEqual([expect.stringContaining('Write the two letters of a language, such as "de".')])
    for (const fine of ['since: Year', 'since: "2027-01-31"']) expect([fine, wrong('since: year', fine)]).toEqual([fine, []])
    expect(wrong('country: DE', 'country: de')).toEqual([])
  })

  test('the name of a word that says who a person is', () => {
    expect(change('lending', 'tests/same-for-everybody.yaml', 'salutation: Ms', 'salutations: Ms')).toEqual(['17: Nothing that is compared knows "salutations", so these words would stay as they are for every group. Did you mean "salutation"? => Write "salutation" in place of "salutations".'])
  })
})

test('a sentence that says what belongs there is also told as what to write', () => {
  for (const [said, write] of [
    ['A currency has three capital letters, as in ISO 4217. For example "EUR".', 'write one in this form: "EUR"'],
    ['A package of npm is written as "typescript", or "@acme/*" for all of them.', 'write one in this form: "typescript"'],
    ['The letter of a column is written like "C" or "AB".', 'write one in this form: "C" or "AB"'],
    ['At least 1 is needed, not the number -20.', 'write 1 or more'],
    ['At most 50 is possible, not the number 51.', 'write 50 or less'],
    ['This text has 0 characters. At least 1 are needed.', 'write at least 1 character'],
    ['"" is required, but there is no such field in "properties".', 'take the empty text out'],
    ['""currency"" has to be a field of the type "string" beside this one. It holds the currency.', 'take away the quotation marks that are a part of the name: "currency"'],
    ['"money" has to be a field of the type "string" beside this one. It holds the currency.', 'name a field beside this one that holds the currency'],
    ['A "wait" has exactly one of "for", "until" and "event". None is there.', 'write one of these fields: "for", "until" or "event"'],
    ['The kind of a field is one of "choice", "number" and "file".', 'write one of "choice", "number" and "file"'],
    ['"retry" belongs to a PDF. What else a step writes comes out the same each time.', 'take "retry" out'],
    ['The row "other-reasons" stands there twice.', 'let it stand there only once'],
    ['There is no model "reserve" in this file.', 'write the name of a model that is there'],
    ['There is no model "smal" in this file. Did you mean "small"?', 'write "small"'],
    ['There is no "order-7" in "things" of this file.', 'write a name that is there, or add "order-7"'],
    ['On this scale, "good_from" is a number from 1 to 2. With 3, no answer would be good.', 'write a number from 1 to 2'],
    ['Nobody can read the text of such a file, so take "text" out, or give the name of one that can be read: "letter.pdf".', 'take "text" out, or give the name of one that can be read: "letter.pdf"'],
    ['Here stands nothing (null), but it has to be 1, 2, 3 or 4.', 'write 1, 2, 3 or 4'],
  ]) expect([said, askedIn(said!)]).toEqual([said, write!])
  expect(askedIn('Something is wrong.')).toBeNull()
})

describe('the place of a file', () => {
  const move = (from: string, to: string) => said((files) => {
    files.set(to, files.get(from)!)
    files.delete(from)
  })

  test('another ending or another folder: one finding with the name that was meant, and nothing about the names that lead there', () => {
    for (const [from, to] of [
      [FLOW, 'workflows/refund.yml'], [FLOW, 'workflows/refund.YAML'], [FLOW, 'workflows/refund.yaml.txt'], [FLOW, 'workflow/refund.yaml'], [FLOW, 'Workflows/refund.yaml'], [FLOW, 'workflows\\refund.yaml'],
      ['ontology/rules/refund-allowed.yaml', 'rules/refund-allowed.yaml'], ['ontology/reads/get-invoice.yaml', 'ontology/read/get-invoice.yaml'], ['agent-package.yaml', 'agent-package.yml'],
      ['policies/refund.cedar', 'policy/refund.cedar'],
    ] as const) {
      expect([to, move(from, to)]).toEqual([to, [{ severity: 'error', file: to, line: undefined, message: expect.stringContaining(`Did you mean "${from}"?`), fix: `Give ${to} the name "${from}".` }]])
      expect(meantPath(from)).toBeNull()
    }
  })

  test('a file that belongs to no package, and a package that lies one folder deeper', () => {
    expect(said((files) => files.set('README.md', bytes('# Refunds')))).toMatchObject([{ file: 'README.md', fix: 'Take README.md out of the package, or give it a name that a file of a package has.' }])
    expect(said((files) => {
      for (const [file, content] of [...files]) {
        files.delete(file)
        files.set(`refund/${file}`, content)
      }
    })).toMatchObject([{ message: 'The package lies one folder deeper, in "refund/". Take that folder as the package.', fix: expect.stringContaining('take that folder as the package') }])
    for (const path of ['README.md', 'refund.yaml', 'docs/refund.yaml', 'a/b/workflows/refund.yaml', 'workflows/refund.txt', 'workflows/.yaml', '.git/config']) expect(meantPath(path)).toBeNull()
  })

  test('UTF-16, with its mark and without', () => {
    const utf16 = Buffer.from(text(good('refund').get(FLOW)), 'utf16le')
    for (const content of [utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), utf16]), Buffer.from(utf16).swap16()]) {
      expect(said((files) => files.set(FLOW, new Uint8Array(content)))).toMatchObject([{ file: FLOW, message: 'This file is saved as UTF-16. Save it as UTF-8.', fix: `In ${FLOW}: save it as UTF-8.` }])
    }
  })
})

describe('what can be read, and is hardly meant', () => {
  const warned = (to: string) => inFlow(TITLE, to)

  test('a text that ends at a "#"', () => {
    expect(warned('title: Refund of shop #5 in Berlin')).toEqual([{
      severity: 'warning', file: FLOW, line: 2, message: 'This text ends at the "#": it is "Refund of shop", and "#5 in Berlin" is a comment that nobody gets.',
      fix: `Put the whole text in quotes in line 2 of ${FLOW}. For a comment, write a blank behind the "#".`,
    }])
    for (const fine of ['title: Refund # 5 shops have it', 'title: "Refund of shop #5"', 'title: Refund in C#', 'title: Refund\n#todo', 'description: |\n  Shop #5\ntitle: Refund']) expect([fine, warned(fine)]).toEqual([fine, []])
  })

  test('a name or a text that begins or ends with a blank', () => {
    expect(warned('title: "Refund "')).toEqual([{ severity: 'warning', file: FLOW, line: 2, message: '"Refund " ends with a blank that nobody sees.', fix: `Write "Refund" in line 2 of ${FLOW}.` }])
    expect(warned("title: ' Refund'")).toMatchObject([{ message: '" Refund" begins with a blank that nobody sees.' }])
    expect(warned('title: Refund\u00a0')).toMatchObject([{ message: '"Refund\u00a0" ends with a blank that nobody sees (U+00A0).' }])
    for (const fine of ['title: Refund   ', 'title: "5\u00a0% back"', 'title: "- "']) expect([fine, warned(fine)]).toEqual([fine, []])
    // what somebody writes to an agent, or what a system answers, may end as it likes
    expect(found('refund', { file: 'tests/small-refund.yaml', text: text(good('refund').get('tests/small-refund.yaml')).replace(/^(title: )(.*)$/m, '$1"$2 "') } as never).filter(({ code }) => code === 'BLANK_AT_AN_END')).toEqual([])
  })
})
