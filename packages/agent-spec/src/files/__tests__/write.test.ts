import { describe, expect, test } from 'bun:test'
import { PACKAGE_PARTS, emptyPackage, partOfPath, type AgentPackage, type Step } from '../../schema/index.ts'
import { editYaml, migratePackage, readPackage, writePackage, type Migration, type OpenPackage, type PackageFiles } from '../index.ts'
import { strangeIn } from '../../signs/index.ts'
import { same } from '../edit.ts'
import { readYaml } from '../yaml.ts'
import { bytes, example, examples, smallest, textOf } from './helpers.ts'
import { changeSomething, decorate, pick, randomFrom } from './random.ts'

function open(files: PackageFiles): OpenPackage<AgentPackage> {
  const result = readPackage(files)
  if (!result.ok) throw new Error(JSON.stringify(result.problems, null, 2))
  return result.package
}
/** Reads the files, changes the model, and writes it. */
function change(files: PackageFiles, how: (model: AgentPackage) => void) {
  const before = open(files)
  const model = structuredClone(before.model)
  how(model)
  const result = writePackage(model, before)
  if (!result.ok) throw new Error(JSON.stringify(result.problems, null, 2))
  expect(same(open(result.files).model, model), 'what was written says what it should').toBeTrue()
  return result
}
/** The lines that are only in one of two texts, as `- old` and `+ new`. */
function difference(before: string, after: string): string[] {
  const [a, b] = [before.split('\n'), after.split('\n')]
  const longest = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) longest[i]![j] = a[i] === b[j] ? longest[i + 1]![j + 1]! + 1 : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!)
  const lines: string[] = []
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && a[i] === b[j]) i++, j++
    else if (j >= b.length || (i < a.length && longest[i + 1]![j]! >= longest[i]![j + 1]!)) lines.push(`- ${a[i++]}`)
    else lines.push(`+ ${b[j++]}`)
  }
  return lines
}

const WORKFLOW = 'workflows/refund.yaml'
const ACTION = 'ontology/actions/book-refund.yaml'

describe('without a change', () => {
  // one test for each package: together they need longer than a test may take, and there are more of them every week
  for (const name of examples) {
    test(`${name}: every file has the same bytes, also with comments, blank lines, Windows line ends and a byte order mark`, () => {
      const files = example(name)
      const forms: ((text: string) => string)[] = [
        (text) => text,
        (text) => text.replaceAll('\n', '\r\n'),
        (text) => `\uFEFF${text}`,
        (text) => text.replace('\n', '\r\n'),
        (text) => text.replace(/\n$/, ''),
        (text) => `${text}\n\n# the end\n`,
      ]
      for (const [index, form] of forms.entries()) {
        const changed = new Map([...files].map(([path, content]) => [path, path.endsWith('.yaml') ? bytes(form(new TextDecoder().decode(content))) : content]))
        const result = writePackage(structuredClone(open(changed).model), open(changed))
        if (!result.ok) throw new Error(name)
        expect(result.changed).toEqual([])
        expect(result.removed).toEqual([])
        expect([...result.files.keys()]).toEqual([...changed.keys()])
        for (const [path, content] of changed) expect(Bun.hash(result.files.get(path)!), `${name} ${path} in form ${index}`).toBe(Bun.hash(content))
      }
    })
  }
})

describe('one change is one difference', () => {
  test('a limit is one line', () => {
    const files = example('v1/refund')
    const { files: written, changed } = change(files, (model) => { (model.actions['book-refund']!.limit as { max: string }).max = '2000.00' })
    expect(changed).toEqual([ACTION])
    const lines = difference(textOf(files, ACTION), textOf(written, ACTION))
    expect(lines).toHaveLength(2)
    expect(lines[1]).toBe(lines[0]!.replace('- ', '+ ').replace('5000.00', '2000.00'))
    for (const path of files.keys()) if (path !== ACTION) expect(written.get(path)).toBe(files.get(path)!)
  })

  test('with Windows line ends the other lines keep them, and mixed ones stay mixed', () => {
    const text = textOf(example('v1/refund'), ACTION)
    for (const form of [text.replaceAll('\n', '\r\n'), text.replace(/\n(.*\n.*)\n/g, '\r\n$1\n'), `\uFEFF${text}`]) {
      const files = new Map(example('v1/refund')).set(ACTION, bytes(form))
      const { files: written } = change(files, (model) => { (model.actions['book-refund']!.limit as { max: string }).max = '2000.00' })
      expect(textOf(written, ACTION)).toBe(form.replace('5000.00', '2000.00'))
    }
  })

  test('a new field stands where the schema has it', () => {
    const files = example('v1/refund')
    const { files: written } = change(files, (model) => { Object.assign(model.actions['book-refund']!, { description: 'Gives money back.' }) })
    const text = textOf(written, ACTION)
    expect(difference(textOf(files, ACTION), text)).toEqual(['+ description: Gives money back.'])
    expect(text).toMatch(/^id: .*\ntitle: .*\ndescription: /)
    const without = change(written, (model) => { delete model.actions['book-refund']!.description })
    expect(textOf(without.files, ACTION)).toBe(textOf(files, ACTION))
  })

  test('a title, a sentence in a skill, a policy', () => {
    const files = example('v1/refund')
    const result = change(files, (model) => {
      model.workflows.refund!.title = 'Refund: a customer'
      model.skills['refund-letters']!.description = 'How customers write.'
      model.skills['refund-letters']!.body += '- A new line.\n'
      for (const id of Object.keys(model.policies)) model.policies[id] += '\n// more\n'
    })
    expect(difference(textOf(files, WORKFLOW), textOf(result.files, WORKFLOW))).toEqual(['- title: Refund a customer', '+ title: "Refund: a customer"'])
    expect(difference(textOf(files, 'skills/refund-letters/SKILL.md'), textOf(result.files, 'skills/refund-letters/SKILL.md'))).toHaveLength(3)
    expect(result.changed).toHaveLength(3)
  })
})

const STEPS = `id: flow   # the name
title: A flow
time_zone: Europe/Berlin
case: { key: "\${input.id}" }
triggers: []
input: { type: object, properties: { id: { type: string } }, required: [id] }
steps:
  # The first look.
  - id: look
    title: Look
    kind: read
    read: order

  # Two people
  # have asked for this.
  - id: tell
    title: Tell   # short
    kind: end
    result: told
    # message: later

  # --- Below is the end. ---

  - id: done
    title: Done
    kind: end
    result: done
# Nothing below this line.
deadline: 1d
`
describe('comments', () => {
  const flow = (how: (steps: Step[]) => Step[]) => {
    const files = smallest({ 'workflows/flow.yaml': STEPS })
    return textOf(change(files, (model) => { model.workflows.flow!.steps = how(model.workflows.flow!.steps) }).files, 'workflows/flow.yaml')
  }
  const own = STEPS.slice(STEPS.indexOf('  # Two people'), STEPS.indexOf('  # --- Below'))

  test('a comment above a step goes with the step that is deleted. One with a blank line below it stays', () => {
    expect(flow(([look, , done]) => [look!, done!])).toBe(STEPS.replace(own, ''))
    // The last one: what stands above it for all stays.
    const last = flow(([look, tell]) => [look!, tell!])
    expect(last).toContain('# --- Below is the end. ---')
    expect(last).not.toContain('id: done')
    expect(last).toContain('# Nothing below this line.\ndeadline: 1d\n')
    expect(flow(([, tell, done]) => [tell!, done!])).toBe(STEPS.replace(/ {2}# The first look\.[\s\S]*?read: order\n\n/, ''))
  })

  test('it moves with the step', () => {
    const text = flow(([look, tell, done]) => [look!, done!, tell!])
    expect(text).toContain(own.trimEnd())
    expect(text.indexOf('id: done')).toBeLessThan(text.indexOf('# Two people'))
    // Back again: the same steps, and every comment is there.
    expect([...text.matchAll(/#.*/g)].map(([comment]) => comment).sort()).toEqual([...STEPS.matchAll(/#.*/g)].map(([comment]) => comment).sort())
  })

  test('it moves with the step into a branch, further to the right', () => {
    const text = flow(([look, tell, done]) => [look!, { id: 'which', title: 'Which', kind: 'choose', branches: [{ id: 'yes', title: 'Yes', when: 'true', steps: [tell!] }] }, done!])
    expect(text).toContain(`        steps:\n${own.trimEnd().split('\n').map((line) => `        ${line}`).join('\n')}\n`)
  })

  test('one on the line of a name stays when what stands below it has another form', () => {
    expect(editYaml('tools: # all of them\n  - a # first\nb: 1\n', { tools: [], b: 1 })).toBe('tools: [] # all of them\nb: 1\n')
    expect(editYaml('tools: # all of them\n  - a # first\nb: 1\n', { tools: ['c'], b: 1 })).toBe('tools: # all of them\n  - c # first\nb: 1\n')
    expect(editYaml('a: 1 # one\n', { a: { b: { c: 1 } } })).toBe('a: # one\n  b: { c: 1 }\n')
    expect(editYaml('a: # none\nb: 1\n', { a: 2, b: 1 })).toBe('a: 2 # none\nb: 1\n')
  })

  test('it stays when the step gets another id or another title', () => {
    expect(flow((steps) => steps.map((step) => (step.id === 'tell' ? { ...step, id: 'say' } : step)))).toBe(STEPS.replace('- id: tell', '- id: say'))
    expect(flow((steps) => steps.map((step) => (step.id === 'tell' ? { ...step, title: 'Say it' } : step)))).toBe(STEPS.replace('title: Tell   #', 'title: Say it   #'))
  })

  test('a new step stands as far from the others as they do from each other', () => {
    const text = flow(([look, tell, done]) => [look!, { id: 'more', title: 'More', kind: 'read', read: 'order' }, tell!, done!])
    expect(difference(STEPS, text)).toEqual(['+   - id: more', '+     title: More', '+     kind: read', '+     read: order', '+ '])
  })

  test('a file of another name keeps them when only its name has changed', () => {
    const files = smallest({ 'workflows/flow.yaml': STEPS })
    const result = change(files, (model) => { model.workflows = { stream: { ...model.workflows.flow!, id: 'stream' } } })
    expect(result.removed).toEqual(['workflows/flow.yaml'])
    expect(result.changed).toEqual(['workflows/stream.yaml'])
    expect(textOf(result.files, 'workflows/stream.yaml')).toBe(STEPS.replace('id: flow', 'id: stream'))
  })
})

describe('texts of several lines', () => {
  const edit = (text: string, next: unknown) => {
    const written = editYaml(text, next)
    expect(readYaml(written).value).toEqual(next)
    return written
  }

  test('below "|": lines that did not change stay, with a blank line at the end and with a tab', () => {
    const text = 'a: |  # why\n    One.\n\n    \tTwo with a tab.\n    Three.\n\n# next\nb: 1\n'
    const { a } = readYaml(text).value as { a: string }
    expect(a).toBe('One.\n\n\tTwo with a tab.\nThree.\n')
    expect(edit(text, { a: a.replace('Three', 'Four'), b: 1 })).toBe(text.replace('Three', 'Four'))
    // The blank line above "# next" would become a part of a text that keeps its blank lines, so it stands in quotes.
    expect(edit(text, { a: `${a}\n\n`, b: 1 })).toStartWith('a: "One.\\n\\n\\tTwo with a tab.\\nThree.\\n\\n\\n"  # why\n')
    expect(edit(text, { a: a.trimEnd(), b: 1 })).toBe(text.replace('a: |', 'a: |-'))
    expect(edit(text, { a, b: 2 })).toBe(text.replace('b: 1', 'b: 2'))
    // With "+", the blank lines are a part of the text.
    const keep = 'a: |+\n  One.\n\n\nb: 1\n'
    expect((readYaml(keep).value as { a: string }).a).toBe('One.\n\n\n')
    expect(edit(keep, { a: 'One.\n\n\n', b: 2 })).toBe(keep.replace('b: 1', 'b: 2'))
    expect(edit(keep, { a: 'Two.\n\n\n', b: 1 })).toBe(keep.replace('One', 'Two'))
  })

  test('below ">": a paragraph that did not change keeps its lines', () => {
    const text = 'a: >\n  One line\n  and more.\n\n  Second\n  paragraph.\n\nb: 1\n'
    const { a } = readYaml(text).value as { a: string }
    expect(a).toBe('One line and more.\nSecond paragraph.\n')
    expect(edit(text, { a: a.replace('Second', 'Last'), b: 1 })).toBe(text.replace('Second\n  paragraph.', 'Last paragraph.'))
    // A line that begins with a space cannot be folded: the text gets lines of its own.
    expect(edit(text, { a: 'One\n  two\n', b: 1 })).toStartWith('a: |\n  One\n    two\n')
  })

  test('a comment far to the right below a new text does not become a part of it', () => {
    expect(edit('a: x\n      # note\nb: 1\n', { a: 'x\ny\n', b: 1 })).toBe('a: "x\\ny\\n"\n      # note\nb: 1\n')
    expect(edit('a: |\n  x\nb: 1\n      # note\n', { a: 'x\n' })).toContain('# note')
  })

  test('words and signs that YAML reads in another way are in quotes', () => {
    const all = ['yes', 'no', 'null', '~', 'true', '0123', '1.10', '1e3', '0x1F', '- a', 'a: b', 'a #b', '', ' a', '{a}', '*a', '&a', '!a', '%a', '@a', "'", '"', '---', '\u0000', '\u200b', '\ufeff', '\u2028', '\r\n', 'a\u0085b', '😀', 'العنوان']
    const text = edit('list: [x]\nblock:\n  - x\n', { list: all, block: all })
    expect(text).toContain('"yes"')
    expect(text).toContain('"1.10"')
    expect(text).toContain('\\u200b')
    // the same bytes as the kit for Python writes (scripts/__tests__/python-kit.test.ts): the digest of a package is made from them
    expect(text).toContain('"\\r\\n"')
    expect(text).toContain('  - 😀\n')
  })

  test('a sign that nobody sees is written out, so that everybody sees it in the file, and the value stays the same', () => {
    const all = ['a\u200bb', 'a\u{e0041}b', 'a\u3164b', 'a\ufe0fb', 'a\u2800b', 'a\ue000b', 'a\u061cb', 'a\u{e0101}\u{e0102}b', 'one\ntwo\u202e\n', '"\\\u200b"', '\\u200b', 'การ\u200bคืน', '👩‍💻', 'می\u200cخواهم']
    const text = edit('list: [x]\nblock:\n  - x\n', { list: all, block: all })
    expect(strangeIn(text)).toEqual([])
    expect(text).toContain('"a\\U000e0041b"')
    expect(text).toContain('"a\\U000e0101\\U000e0102b"')
    expect(text).toContain('"\\"\\\\\\u200b\\""')
    expect(text).toContain('  - การ\u200bคืน\n  - 👩‍💻\n  - می\u200cخواهم\n')
  })
})

describe('new files', () => {
  test('have the order of the schema, two spaces, and a line end at the end', () => {
    const before = open(example('v1/refund'))
    const result = writePackage(before.model)
    if (!result.ok) throw new Error(JSON.stringify(result.problems))
    expect(result.changed.sort()).toEqual([...before.files.keys()].sort())
    expect(same(open(result.files).model, before.model)).toBeTrue()
    for (const [path] of result.files) {
      const text = textOf(result.files, path)
      expect(text, path).toEndWith('\n')
      expect(text, path).not.toEndWith('\n\n')
      expect(text, path).not.toMatch(/\t|[ ]$/m)
    }
    const action = textOf(result.files, ACTION)
    expect(action).toStartWith('id: book-refund\ntitle: Book a refund\nobject: invoice\nconnection: ledgerly\ncall: { method: POST, path: /refunds }\n')
    expect(action).toContain('limit:\n  sum_of: ${input.amount}\n  currency: EUR\n  max: "5000.00"\n')
    expect(textOf(result.files, WORKFLOW)).toContain('  - id: invoice\n    title: Look at the invoice\n    kind: read\n    read: get-invoice\n    with:\n      invoiceId: ${input.invoiceId}\n')
    // The order in which a program has set the fields does not matter.
    const mixed = structuredClone(before.model)
    mixed.actions['book-refund'] = Object.fromEntries(Object.entries(mixed.actions['book-refund']!).reverse()) as never
    const again = writePackage(mixed)
    expect(again.ok && textOf(again.files, ACTION)).toBe(action)
  })
})

describe('what is never written', () => {
  test('a field that this version does not know', () => {
    const before = open(smallest())
    const model = structuredClone(before.model)
    Object.assign(model.agents.reader!, { colour: 'red' })
    const result = writePackage(model, before)
    expect(result.ok ? [] : result.problems.map(({ file, path, code }) => [file, path, code])).toEqual([['agents/reader.yaml', ['colour'], 'unknown_field']])
  })

  test('over a file with a mistake. It stays as it is while others are changed', () => {
    const wrong = `${textOf(smallest(), 'agents/reader.yaml').replace('id: reader', 'id: other')}new_field: 1 # from a newer version\n`
    const files = smallest({ 'agents/other.yaml': wrong })
    const before = readPackage(files).package
    expect([...before.broken]).toEqual(['agents/other.yaml'])
    const model = structuredClone(before.model)
    model.agents.reader!.title = 'Another title'
    const result = writePackage(model, before)
    if (!result.ok) throw new Error('not written')
    expect(result.changed).toEqual(['agents/reader.yaml'])
    expect(result.files.get('agents/other.yaml')).toBe(files.get('agents/other.yaml')!)
    model.agents.other = { ...model.agents.reader!, id: 'other' }
    const over = writePackage(model, before)
    expect(over.ok ? '' : over.problems[0]!.message).toContain('has to be repaired first')
  })

  test('a file whose id is another one, a bad id, no head, or one that is too large', () => {
    const before = open(smallest())
    const problems = (how: (model: AgentPackage) => void) => {
      const model = structuredClone(before.model)
      how(model)
      const result = writePackage(model, before)
      return result.ok ? [] : result.problems.map(({ file, code }) => `${file} ${code}`)
    }
    expect(problems((model) => { model.agents.other = model.agents.reader! })).toEqual(['agents/other.yaml wrong_value'])
    expect(problems((model) => { model.agents['../x'] = model.agents.reader! })).toEqual(['agents/../x.yaml wrong_value'])
    expect(problems((model) => { delete (model as Partial<AgentPackage>).manifest })).toEqual(['agent-package.yaml missing'])
    const start = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`c${index}`, { text: 'x'.repeat(5_000) }]))
    expect(problems((model) => { model.tests.big = { id: 'big', title: 'Big', agent: 'reader', input: {}, start, expect: { state: 'done' } } as never })).toEqual(['tests/big.yaml too_large'])
  })
})

describe('random changes with a fixed seed', () => {
  const paths = examples.flatMap((name) => [...example(name).keys()].filter((path) => path.endsWith('.yaml')).map((path) => ({ name, path })))

  // Another value, a field less or more, an item less or more, another order, a step into another list, between comments and blank
  // lines at random places. More seeds were tried by hand: see the comment in #1360.
  test('750 changes of single files: the new text says the new value, and an untouched comment is still there', () => {
    let changes = 0
    for (let seed = 1; seed <= 250; seed++) {
      const random = randomFrom(seed)
      const { name, path } = pick(random, paths)
      let text = textOf(example(name), path)
      let { value } = readYaml(text)
      text = decorate(random, text, (other) => { const read = readYaml(other); return !read.unreadable && same(read.value, value) })
      for (let step = 0; step < 3; step++) {
        const next = changeSomething(random, value)
        const written = editYaml(text, next.value, PACKAGE_PARTS[partOfPath(path)!.part].schema)
        expect(same(readYaml(written).value, next.value), `seed ${seed}: ${path} ${next.what}`).toBeTrue()
        if (/^(?:another order|a new item)/.test(next.what)) for (const [note] of text.matchAll(/# note \d+$/gm)) expect(written, `seed ${seed}: ${path} ${next.what}`).toContain(note)
        text = written
        value = next.value
        changes++
      }
    }
    expect(changes).toBe(750)
  }, 60_000)

  test('a skill that is taken out while its files stay is refused, because nobody could read the package again', () => {
    const before = open(example('v1/claims'))
    const [skill] = Object.keys(before.model.skills!)
    const { [skill!]: _, ...skills } = before.model.skills!
    expect(Object.keys(before.model.skillFiles!).some((id) => id.startsWith(`${skill}/`))).toBeTrue()
    const refused = writePackage({ ...before.model, skills }, before)
    expect(refused.ok ? [] : refused.problems.map(({ code, message }) => [code, message])).toEqual([['missing', `This file belongs to no skill: there is no "skills/${skill}/SKILL.md". Write it, or take the folder out.`]])
    const skillFiles = Object.fromEntries(Object.entries(before.model.skillFiles!).filter(([id]) => !id.startsWith(`${skill}/`)))
    expect(writePackage({ ...before.model, skills, skillFiles }, before)).toMatchObject({ ok: true, removed: expect.arrayContaining([`skills/${skill}/SKILL.md`]) })
  })

  test.each(['\nThen words.', ' \nThen words.', '\r\n\r\nThen words.'])('the text of a skill that begins with an empty line is refused with words, because the file could not keep it: %j', (body) => {
    const before = open(example('v1/claims'))
    const [name, skill] = Object.entries(before.model.skills!)[0]!
    const write = (text: string) => writePackage({ ...before.model, skills: { ...before.model.skills, [name]: { ...skill, body: text } } }, before)
    const refused = write(body)
    expect(refused.ok ? [] : refused.problems.map(({ path, message }) => [path.at(-1), message])).toEqual([['body', 'This text begins with an empty line, and the file cannot keep that. Begin with its first words.']])
    expect(write(body.trimStart())).toMatchObject({ ok: true })
    expect(write('  Two spaces are none.')).toMatchObject({ ok: true })
  })

  test('500 changes of whole packages that stay valid: write, read, compare, and count the files', () => {
    const packages = examples.map((name) => open(example(name)))
    let count = 0
    for (let seed = 1; count < 500; seed++) {
      const random = randomFrom(seed)
      const before = pick(random, packages)
      const { value, what } = changeSomething(random, before.model)
      const model = value as AgentPackage
      // whoever takes a skill away takes its files too: one without its skill is a mistake of the package
      const { skills, skillFiles } = model
      // a change can also put nothing in the place of all of them, and that has to be refused as it is
      if (skillFiles) model.skillFiles = Object.fromEntries(Object.entries(skillFiles).filter(([path]) => Object.hasOwn(skills ?? {}, path.split('/')[0]!)))
      const result = writePackage(model, before)
      // Most changes make a package that is not valid: those are refused, and the files stay.
      if (!result.ok) continue
      count++
      expect(result.changed.length, `seed ${seed}`).toBeLessThanOrEqual(2)
      const read = readPackage(result.files)
      expect(same(read.package.model, { ...emptyPackage(model.manifest), ...model }), `seed ${seed}: ${what} ${JSON.stringify(read.problems)}`).toBeTrue()
    }
  }, 60_000)
})

describe('raising an older format', () => {
  const old = () => smallest({ 'agent-package.yaml': textOf(smallest(), 'agent-package.yaml').replace('nexgile.agents/v1', 'nexgile.agents/v0  # old'), 'agents/reader.yaml': textOf(smallest(), 'agents/reader.yaml').replace('role:', 'job:') })
  const step: Migration = {
    from: 'nexgile.agents/v0',
    to: 'nexgile.agents/v1',
    title: '"job" is called "role"',
    change: (files) => new Map([...files].map(([path, content]) => [path, path.startsWith('agents/') ? bytes(new TextDecoder().decode(content).replace(/^job:/m, 'role:')) : content])),
  }

  test('every example of every version can be raised and read', () => {
    for (const name of examples) {
      const files = example(name)
      const raised = migratePackage(files)
      if (!raised.ok) throw new Error(name)
      expect(readPackage(raised.files).problems, name).toEqual([])
      if (name.startsWith('v1/')) for (const [path, content] of files) expect(raised.files.get(path)).toBe(content)
    }
  })

  test('step by step, and comments stay', () => {
    const files = old()
    expect(readPackage(files).ok).toBeFalse()
    const raised = migratePackage(files, [step])
    if (!raised.ok) throw new Error(JSON.stringify(raised.problems))
    expect(raised.steps).toEqual([step])
    expect(textOf(raised.files, 'agent-package.yaml')).toContain('format: nexgile.agents/v1  # old\n')
    expect(readPackage(raised.files).problems).toEqual([])
  })

  test('a format that nothing leads from, a newer one, and a head that cannot be read', () => {
    const problems = (files: PackageFiles, steps?: Migration[]) => {
      const result = migratePackage(files, steps)
      return result.ok ? [] : result.problems.map(({ message }) => message)
    }
    expect(problems(old())).toEqual([expect.stringContaining('old format')])
    expect(problems(old(), [{ ...step, to: 'nexgile.agents/v0' }])).toEqual([expect.stringContaining('old format')])
    const head = textOf(smallest(), 'agent-package.yaml')
    expect(problems(smallest({ 'agent-package.yaml': head.replace('v1', 'v2') }))).toEqual([expect.stringContaining('newer version of the program')])
    expect(problems(smallest({ 'agent-package.yaml': null }))).toHaveLength(1)
    expect(problems(smallest({ 'agent-package.yaml': 'a: b: c' }))).toHaveLength(1)
  })
})
