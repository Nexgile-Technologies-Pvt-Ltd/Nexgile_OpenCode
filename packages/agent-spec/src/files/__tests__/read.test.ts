import { describe, expect, test } from 'bun:test'
import { PACKAGE_LIMITS as L } from '../../schema/index.ts'
import { placeIn, readPackage } from '../index.ts'
import { readYaml } from '../yaml.ts'
import { bytes, example, examples, onlyMessage, smallest, spots, spotsOf, textOf } from './helpers.ts'

const reader = textOf(smallest(), 'agents/reader.yaml')
const head = textOf(smallest(), 'agent-package.yaml')
const agent = (from: string | RegExp, to: string) => {
  const text = reader.replace(from, to)
  if (text === reader) throw new Error(`"${String(from)}" is not in the file`)
  return smallest({ 'agents/reader.yaml': text })
}

describe('reading a package', () => {
  test('every example package of every version is right', () => {
    expect(examples).toContain('v1/refund')
    for (const name of examples) {
      const result = readPackage(example(name))
      expect(result.problems, name).toEqual([])
      expect(result.ok, name).toBeTrue()
    }
  })

  test('the values, the text of a policy and the text of a skill', () => {
    const result = readPackage(example('v1/refund'))
    if (!result.ok) throw new Error('refund is not valid')
    const { model } = result.package
    expect(model.manifest.name).toBe('refund')
    expect(model.actions['book-refund']!.limit).toEqual({ sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' })
    expect(Object.values(model.policies)[0]).toContain('permit')
    expect(model.skills['refund-letters']!.body).not.toStartWith('\n')
    expect(result.package.broken.size).toBe(0)
  })

  test('the model cannot be changed by accident', () => {
    const { model } = readPackage(example('v1/refund')).package
    expect(() => { model.agents['letter-reader']!.title = 'Other' }).toThrow(TypeError)
    expect(() => { delete model.actions['book-refund'] }).toThrow(TypeError)
  })
})

describe('a problem has its file, its line and its column', () => {
  test('a field that is missing: at the group that lacks it', () => {
    expect(spotsOf(agent(/^role:.*\n/m, ''))).toEqual(['agents/reader.yaml:1:1 role missing'])
    expect(spotsOf(agent('amount: "', 'sum: "'))).toEqual([expect.stringMatching(/^agents\/reader\.yaml:\d+:\d+ budget\.money\.amount missing$/), expect.stringMatching(/^agents\/reader\.yaml:\d+:\d+ budget\.money\.sum unknown_field$/)])
    const files = example('v1/refund')
    const path = 'workflows/refund.yaml'
    const text = textOf(files, path)
    files.set(path, bytes(text.replace('    kind: read\n    read: get-invoice\n', '    kind: read\n')))
    // The step begins behind its "- ".
    const line = text.slice(0, text.indexOf('- id: invoice')).split('\n').length
    expect(spotsOf(files)).toEqual([`${path}:${line}:5 steps.1.read missing`])
  })

  test('a wrong value: at the value. A field too many: at its name', () => {
    const line = (word: string) => reader.slice(0, reader.indexOf(word)).split('\n').length
    expect(spotsOf(agent('mode: read', 'mode: write'))).toEqual([`agents/reader.yaml:${line('mode:')}:7 mode wrong_value`])
    expect(spotsOf(agent('mode: read', 'mode: read\ncolour: "red" # why'))).toEqual([`agents/reader.yaml:${line('mode:') + 1}:1 colour unknown_field`])
  })

  test('a bracket that nobody closed, with the line where the next field begins', () => {
    const said = (text: string) => readYaml(text).problems.map(({ offset, message }) => [text.slice(offset).split('\n')[0], message])
    expect(said('title: [Revenue\nowner: role:finance-head\n')[0]).toEqual(['owner: role:finance-head', 'A "[" above this line is not closed. Write "]" behind its last value. When it goes on here, begin this line further to the right than the field.'])
    expect(said('from: { object: invoice\nto: 1\n')[0]).toEqual(['to: 1', 'A "{" above this line is not closed. Write "}" behind its last value. When it goes on here, begin this line further to the right than the field.'])
  })
  test('a wrong indentation', () => {
    const wrong = smallest({ 'agents/reader.yaml': 'id: reader\ntitle: Reader\n  role: You read.\n' })
    expect(spotsOf(wrong)).toEqual(['agents/reader.yaml:3:3 wrong_value'])
    expect(onlyMessage(wrong)).toBe('The indentation of this line does not fit the lines above it. All fields of one group begin in the same column.')
    expect(spotsOf(smallest({ 'agents/reader.yaml': 'id: reader\ntools:\n    - rule:a\n  - rule:b\n' }))).toEqual(['agents/reader.yaml:4:3 wrong_value'])
    expect(spotsOf(smallest({ 'agents/reader.yaml': 'id: reader\nbudget:\n\tmoney: 1\n' }))).toEqual(['agents/reader.yaml:3:1 wrong_value'])
    expect(onlyMessage(smallest({ 'agents/reader.yaml': 'id: reader\ntitle: Reader: the first\n' }))).toContain('second ": "')
  })

  test('a value from the case in "{ }" or "[ ]" without quotes: at its "$"', () => {
    const quotes = 'Inside "{ }" or "[ ]" a value from the case stands in quotes: "${…}". Put quotes around it.'
    const said = (text: string) => { const files = smallest({ 'agents/reader.yaml': text }); return [spotsOf(files), onlyMessage(files)] }
    expect(said('id: reader\nbudget: { rounds: ${input.rounds}, money: 1 }\n')).toEqual([['agents/reader.yaml:2:19 wrong_value'], quotes])
    expect(said('id: reader\ntools: [rule:a, ${input.tool}]\n')).toEqual([['agents/reader.yaml:2:17 wrong_value'], quotes])
    // another bracket too many keeps the words of the library
    expect(onlyMessage(smallest({ 'agents/reader.yaml': 'id: reader\nbudget: {a}{b}\n' }))).toStartWith('This is no YAML: ')
  })

  test('blanks and quotation marks that a web page or Word has made: at the sign, by its name', () => {
    const blank = (code: string) => `Here stands ${code}, which looks like a blank or like nothing and is none for a program. Write the blank again with the keyboard.`
    const said = (text: string) => { const files = smallest({ 'agents/reader.yaml': text }); return [spotsOf(files), onlyMessage(files)] }
    expect(said('id: reader\nbudget:\n\u00a0\u00a0money: 1\n  rounds: 2\n')).toEqual([['agents/reader.yaml:3:1 wrong_value'], blank('U+00A0')])
    expect(said('id: reader\nmode:\u00a0read\ntitle: Reader\n')).toEqual([['agents/reader.yaml:2:6 wrong_value'], blank('U+00A0')])
    expect(said('id: reader\nmode:\u200b read\ntitle: Reader\n')).toEqual([['agents/reader.yaml:2:6 wrong_value'], blank('U+200B')])
    // in the first column it is no mistake of the form: then the name of the field shows it
    const { problems } = readPackage(smallest({ 'agents/reader.yaml': reader.replace('mode: read', '\u00a0mode: read') }))
    expect(problems.map(({ message }) => message)).toContainEqual(expect.stringContaining('There is no field "[U+00A0]mode" here.'))
    const marks = 'Here stands “, as Word writes a quotation mark. Write straight quotes: "…".'
    expect(said('id: reader\ntools: [“a: b, {c}” d]\n')).toEqual([['agents/reader.yaml:2:9 wrong_value'], marks])
    // where the mark is right, and something else is wrong
    expect(said('id: reader\ntitle: “Reader”: the first\n')[1]).toContain('second ": "')
    expect(said('id: reader\ntitle: “Reader”\n  role: You read.\n')[1]).toStartWith('The indentation of this line')
  })

  test('columns are counted as a person counts them, also with a byte order mark and Windows line ends', () => {
    const text = `\uFEFF${reader.replace('mode: read', '"mode": "😀"')}`.replaceAll('\n', '\r\n')
    const line = reader.slice(0, reader.indexOf('mode:')).split('\n').length
    expect(spotsOf(smallest({ 'agents/reader.yaml': text }))).toEqual([`agents/reader.yaml:${line}:9 mode wrong_value`])
    expect(spotsOf(agent('mode: read', 'budget2: { "😀": 1, x: 2 }\nmode: read'))).toEqual([`agents/reader.yaml:${line}:1 budget2 unknown_field`])
  })

  test('in the head and in the text of a skill', () => {
    const skill = (text: string) => spotsOf(smallest({ 'skills/tidy/SKILL.md': text }))
    expect(skill('---\nname: tidy\ndescription: Tidies.\n---\n\nPut it away.\n')).toEqual([])
    expect(skill('---\nname: tidy\n---\nPut it away.\n')).toEqual(['skills/tidy/SKILL.md:2:1 description missing'])
    expect(skill('---\nname: tidy\ndescription: 7\n---\nPut it away.\n')).toEqual(['skills/tidy/SKILL.md:3:14 description wrong_type'])
    expect(skill('---\nname: tidy\ndescription: Tidies.\nbody: x\n---\nPut it away.\n')).toEqual(['skills/tidy/SKILL.md:4:1 body unknown_field'])
    expect(skill('---\nname: tidy\ndescription: Tidies.\n---\n\n')).toEqual(['skills/tidy/SKILL.md:6:1 body wrong_value'])
    expect(skill('Put it away.\n')).toEqual(['skills/tidy/SKILL.md:1:1 wrong_value'])
    expect(skill('---\nname: tidy\n')).toEqual(['skills/tidy/SKILL.md:1:1 wrong_value'])
  })

  test('a file without a head says what stands in the head of its kind', () => {
    expect(onlyMessage(smallest({ 'skills/tidy/SKILL.md': 'Put it away.\n' }))).toBe('This file begins with a head between two lines of "---", with "name" and "description".')
    expect(onlyMessage(smallest({ 'documents/hours.md': '# Hours\n\nFrom 8 to 17.\n' }))).toBe('This file begins with a head between two lines of "---", with "id" and "title".')
  })

  test('for a problem that another check has found', () => {
    const files = example('v1/refund')
    const place = placeIn(files, { file: 'ontology/actions/book-refund.yaml', path: ['check', 'read'], code: 'wrong_value' })!
    expect(textOf(files, 'ontology/actions/book-refund.yaml').split('\n')[place.line - 1]!.slice(place.column - 1)).toStartWith('get-refund')
    expect(placeIn(files, { file: 'agents/nobody.yaml', path: [], code: 'missing' })).toBeUndefined()
  })
})

describe('words that YAML reads in its own way', () => {
  test('a number that would change is refused with what to write', () => {
    expect(onlyMessage(smallest({ 'agent-package.yaml': head.replace(/^version:.*$/m, 'version: 1.10') }))).toBe('Without quotes, 1.10 is read as the number 1.1. Put it in quotes: "1.10".')
    expect(onlyMessage(agent('id: reader', 'id: 0123'))).toBe('Without quotes, 0123 is read as the number 123. Put it in quotes: "0123". For the number, write 123.')
    for (const number of ['1e3', '0x1F', '+5', '1.0', '.5', '12345678901234567890']) expect(spotsOf(agent(/max_model_calls: .*/, `max_model_calls: ${number}`))).toContainEqual(expect.stringContaining('max_model_calls wrong_type'))
  })

  test('null, yes and a number where a text belongs', () => {
    expect(onlyMessage(agent(/^title:.*$/m, 'title: null'))).toEndWith('If you mean the word, put it in quotes: "null".')
    expect(onlyMessage(agent(/^title:.*$/m, 'title:'))).not.toContain('If you mean the word')
    expect(onlyMessage(agent(/^title:.*$/m, 'title: 5'))).toEndWith('Put it in quotes: "5".')
    // "yes", "no" and "on" are texts in YAML 1.2, also as the name of a field.
    const result = readPackage(agent(/^title:.*$/m, 'title: yes'))
    expect(result.package.model.agents.reader!.title).toBe('yes')
    expect(onlyMessage(agent(/^title:.*$/m, 'title: Reader\non: yes'))).toStartWith('There is no field "on" here.')
    expect(spotsOf(agent(/^title:.*$/m, 'title: true'))).toEqual([expect.stringContaining('title wrong_type')])
  })

  test('the name of a field is a text', () => {
    for (const name of ['1', 'true', '~', '[a, b]', '? a\n']) expect(spotsOf(agent('mode: read', `mode: read\n${name}: x`))).toHaveLength(1)
    expect(onlyMessage(agent('mode: read', 'mode: read\n12: x'))).toBe('Put the name of this field in quotes: "12".')
  })
})

describe('what is refused', () => {
  test('anchors, aliases, tags, directives and a second document', () => {
    const refused = (text: string) => onlyMessage(smallest({ 'agents/reader.yaml': text }))
    expect(refused('id: &x reader\n')).toContain('"&x" gives a name to this part')
    expect(readPackage(smallest({ 'agents/reader.yaml': 'id: &x reader\ntitle: *x\n' })).problems.map(({ message }) => message)).toEqual([expect.stringContaining('"&x"'), expect.stringContaining('"*x" stands for another part')])
    expect(refused('id: !!str reader\n')).toContain('"!!str" is not possible')
    expect(refused('id: !run reader\n')).toContain('"!run" is not possible')
    expect(refused('%YAML 1.1\n---\nid: yes\n')).toContain('Lines with "%"')
    expect(refused(`${reader}---\nid: other\n`)).toContain('a second document')
    expect(refused('id: reader\nid: other\n')).toBe('The field "id" is there twice in the same group. Take one of them out.')
    // The same field in another writing is the same field.
    expect(refused('id: reader\n"id": other\n')).toContain('there twice')
    // The first line may be "---", and the last one "...".
    expect(spotsOf(smallest({ 'agents/reader.yaml': `---\n${reader}...\n` }))).toEqual([])
  })

  test('an alias that would grow to gigabytes, before it grows', () => {
    const lines = ['a0: &a0 [x, x, x, x, x, x, x, x, x, x]']
    for (let level = 1; level < 12; level++) lines.push(`a${level}: &a${level} [${Array.from({ length: 10 }, () => `*a${level - 1}`).join(', ')}]`)
    const start = performance.now()
    const { problems } = readPackage(smallest({ 'agents/reader.yaml': lines.join('\n') }))
    expect(problems[0]!.message).toContain('"&a0" gives a name')
    expect(performance.now() - start).toBeLessThan(1_000)
  })

  test('a file that is very deep ends no program', () => {
    for (const text of ['['.repeat(20_000), `a: ${'['.repeat(5_000)}${']'.repeat(5_000)}`, Array.from({ length: 200 }, (_, index) => `${' '.repeat(index)}a:`).join('\n')]) {
      const { ok, problems } = readPackage(smallest({ 'agents/reader.yaml': text }))
      expect(ok).toBeFalse()
      expect(problems.map(({ code, message }) => [code, message])).toEqual([['too_large', expect.stringContaining('deeper than 40 levels')]])
    }
  })

  // Each of these took more than a minute with one comparison of all fields with each other.
  test('a large file of nonsense ends soon, with at most 100 problems of one kind', () => {
    const lines = (line: (index: number) => string) => smallest({ 'agents/reader.yaml': Array.from({ length: 50_000 }, (_, index) => line(index)).join('\n') })
    for (const files of [lines((index) => `f${index}: a`), lines((index) => `f${index}: 0${index}`), lines(() => 'a: 1')]) {
      const start = performance.now()
      const { problems } = readPackage(files)
      expect(problems.length).toBeGreaterThan(50)
      expect(problems.length).toBeLessThan(250)
      expect(performance.now() - start).toBeLessThan(5_000)
    }
  })

  test('bytes that are no UTF-8, an empty file, and one with nothing but a comment', () => {
    expect(onlyMessage(smallest({ 'agents/reader.yaml': new Uint8Array([0x69, 0x64, 0x3a, 0x20, 0xe9]) }))).toContain('not saved as UTF-8')
    expect(onlyMessage(smallest({ 'agents/reader.yaml': new Uint8Array([0xff, 0xfe, 0x69, 0x00]) }))).toContain('UTF-16')
    for (const text of ['', '\n\n', '# later\n', '\uFEFF', '---\n']) expect(onlyMessage(smallest({ 'agents/reader.yaml': text })), JSON.stringify(text)).toBe('This file is empty.')
    expect(spotsOf(smallest({ 'agents/reader.yaml': `\uFEFF${reader}` }))).toEqual([])
    expect(spotsOf(smallest({ 'policies/a.cedar': '' }))).toHaveLength(1)
  })

  test('paths that leave the folder, or that not every system has', () => {
    const files = (path: string) => smallest({ [path]: reader })
    for (const path of ['../a.yaml', 'agents/../../a.yaml', '/agents/a.yaml', 'agents\\a.yaml', 'C:/agents/a.yaml', 'c:a.yaml', './agents/a.yaml', 'agents//a.yaml', '', 'agents/a\u0000.yaml', 'agents/a\u202e.yaml', 'agents/a:b.yaml']) {
      expect(spotsOf(files(path)), path).toEqual([`${path} wrong_value`])
    }
    expect(onlyMessage(files('../a.yaml'))).toContain('never leaves the folder')
    expect(onlyMessage(files('agents\\a.yaml'))).toContain('"/" between its folders')
    expect(onlyMessage(files('C:/a.yaml'))).toContain('with a drive')
  })

  test('files that no package has, with what is possible', () => {
    // a kind of the map that came after this version
    expect(onlyMessage(smallest({ 'ontology/events/new-customer.yaml': 'title: A' }))).toBe('This version of the program does not know the folder "ontology/events/". It knows "ontology/objects/", "ontology/links/", "ontology/things/", "ontology/words/", "ontology/matches/", "ontology/reads/", "ontology/rules/", "ontology/actions/", "ontology/numbers/", "ontology/examples/". If a newer version made this package, install that version here too.')
    expect(onlyMessage(smallest({ 'README.md': 'Hello' }))).toMatch(/^A package has no file here\. Possible are: agent-package\.yaml, agents\/<id>\.yaml, .*tests\/<id>\.yaml, judges\/<id>\.yaml, personas\/<id>\.yaml, wishes\/<id>\.yaml, notes\/<id>\.yaml\.$/)
    expect(onlyMessage(smallest({ 'agents/other.yml': reader }))).toBe('Files in agents/ are called "agents/<id>.yaml". Did you mean "agents/other.yaml"?')
    expect(onlyMessage(smallest({ 'templates/letters/claim.docx': 'x' }))).toBe('Files in templates/ are called "templates/<id>.docx" or "templates/<id>.xlsx" or "templates/<id>.pptx" or "templates/<id>.html" or "templates/<id>.xml".')
    expect(onlyMessage(smallest({ 'skills/a/picture.png': 'x' }))).toBe('This file belongs to no skill: there is no "skills/a/SKILL.md". Write it, or take the folder out.')
  })

  test('templates are files of Word, Excel and PowerPoint, HTML and XML, and nothing else', () => {
    expect(readPackage(smallest({ 'templates/claim.docx': 'x', 'templates/a-1.xlsx': 'x', 'templates/a.pptx': 'x', 'templates/a.html': 'x', 'templates/a.xml': 'x' })).problems).toEqual([])
    expect(Object.keys(readPackage(example('v1/supplier-claims')).package.model.templates)).toEqual(['claim.docx', 'differences.xlsx', 'week.pptx'])
    for (const [name, says] of [
      ['claim.docm', 'save it as one of them'], ['claim.xls', 'save it as one of them'], ['claim.dotx', 'ends with ".docx". Change the ending, and leave the file as it is.'], ['sums.XLTX', 'ends with ".xlsx"'], ['show.ppsx', 'ends with ".pptx"'], ['claim.DOCX', 'has small letters'], ['claim.pdf', 'its name ends with ".docx", ".xlsx", ".pptx", ".html" or ".xml"'], ['page.htm', 'ends with ".html"'], ['page.HTML', 'has small letters'], ['docx', 'its name ends with'],
      ['~$claim.docx', 'Close it there, and this file is gone'], ['Claim.docx', 'small letters'], ['.docx', ''], ['my claim.docx', ''], [`${'a'.repeat(100)}.docx`, ''],
    ] as const) expect([name, onlyMessage(smallest({ [`templates/${name}`]: 'x' }))]).toEqual([name, expect.stringContaining(says)])
    expect(onlyMessage(smallest({ 'templates/a.docx': 'x'.repeat(L.fileBytes + 1) }))).toEndWith('make them smaller with "Compress Pictures".')
  })

  test('two paths that differ only in capital letters', () => {
    const files = smallest({ 'agents/Reader.yaml': reader })
    expect(onlyMessage(smallest({ 'Agents/reader.yaml': reader })).length).toBeGreaterThan(0)
    expect(readPackage(files).problems.map(({ message }) => message).join('\n')).toContain('differ only in capital letters')
  })
})

describe('the package as a whole', () => {
  test('files that are right can be read beside a file that is wrong', () => {
    const files = smallest({ 'agents/other.yaml': reader.replace('id: reader', 'id: other').replace('mode: read', 'mode: maybe'), 'README.md': 'Hello' })
    const result = readPackage(files)
    expect(spots(result)).toEqual(['README.md wrong_value', expect.stringMatching(/^agents\/other\.yaml:\d+:7 mode wrong_value$/)])
    expect(Object.keys(result.package.model.agents)).toEqual(['reader'])
    expect([...result.package.broken].sort()).toEqual(['README.md', 'agents/other.yaml'])
  })

  test('a head that is missing, or that cannot be read, is said once', () => {
    expect(spotsOf(smallest({ 'agent-package.yaml': null }))).toEqual(['agent-package.yaml missing'])
    expect(spotsOf(smallest({ 'agent-package.yaml': 'a: b: c' }))).toEqual(['agent-package.yaml:1:4 wrong_value'])
    expect(spotsOf(new Map())).toEqual(['agent-package.yaml missing', 'agent-package.yaml missing'])
    // The only agent cannot be read: the package is not empty because of that.
    expect(spotsOf(smallest({ 'agents/reader.yaml': 'a: b: c' }))).toEqual(['agents/reader.yaml:1:4 wrong_value'])
  })

  test('a newer format is one sentence, and an old one another', () => {
    const files = (format: string) => smallest({ 'agent-package.yaml': head.replace(/^format:.*$/m, `format: ${format}`), 'agents/reader.yaml': `${reader}new_field: 1\n` })
    expect(onlyMessage(files('nexgile.agents/v2'))).toContain('Use a newer version of the program')
    expect(onlyMessage(files('nexgile.agents/v0'))).toContain('Raise it')
    expect(spotsOf(files('nexgile.agents/v2'))).toEqual(['agent-package.yaml:1:9 format wrong_value'])
    expect(readPackage(files('something')).problems).toHaveLength(2)
  })

  test('sizes: a file, all files, and how many', () => {
    const text = (size: number) => `# ${'x'.repeat(size - reader.length - 3)}\n${reader}`
    expect(spotsOf(smallest({ 'agents/reader.yaml': text(L.fileBytes) }))).toEqual([])
    expect(spotsOf(smallest({ 'agents/reader.yaml': text(L.fileBytes + 1) }))).toEqual(['agents/reader.yaml too_large'])
    const policies = (count: number, size: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`policies/p${index}.cedar`, 'x'.repeat(size)]))
    expect(readPackage(smallest(policies(21, L.fileBytes))).problems.map(({ message }) => message)).toEqual([expect.stringContaining('20 MB')])
    expect(readPackage(smallest(policies(L.files + 1, 1))).problems.map(({ message }) => message)).toEqual([expect.stringContaining('at most 2000 files')])
    expect(spotsOf(smallest(policies(L.policies + 1, 5)))).toEqual(['policies/ too_large'])
    expect(Object.keys(readPackage(smallest(policies(L.policies + 1, 5))).package.model.policies)).toHaveLength(L.policies)
  })

  test('2,000 files are read in under 2 seconds', () => {
    const files = example('v1/refund')
    const [action, read, rule, object] = ['ontology/actions/book-refund.yaml', 'ontology/reads/get-invoice.yaml', 'ontology/rules/refund-allowed.yaml', 'ontology/objects/invoice.yaml'].map((path) => textOf(files, path)) as [string, string, string, string]
    const many = Math.floor((L.files - files.size) / 4)
    for (let index = 0; index < many; index++) {
      for (const [folder, text] of [['actions', action], ['reads', read], ['rules', rule], ['objects', object]] as const) files.set(`ontology/${folder}/n${index}.yaml`, bytes(text.replace(/^id: .*$/m, `id: n${index}`)))
    }
    expect(files.size).toBeGreaterThan(1_990)
    readPackage(example('v1/refund'))
    const start = performance.now()
    const { problems } = readPackage(files)
    const took = performance.now() - start
    expect(problems).toEqual([])
    console.log(`${files.size} files read in ${Math.round(took)} ms`)
    expect(took).toBeLessThan(2_000)
  })
})
