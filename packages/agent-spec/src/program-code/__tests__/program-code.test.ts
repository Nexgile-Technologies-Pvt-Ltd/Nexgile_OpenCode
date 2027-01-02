/** Ready code (TLK-3): what stands in an example and what never does. `bun run test:ready-code` runs every one of them against a real Runtime. */
import { describe, expect, test } from 'bun:test'
import { kindOfBytes } from '../../file-kinds/index.ts'
import { checkData, type DataSchema, type ObjectData } from '../../schema/index.ts'
import { bytesOf, type Code, CODE_CANNOT, CODE_LANGUAGES, CODE_WAYS, type CodeCannot, type CodeFacts, type CodeWay, type CodeWish, jsonOf, madeUpFile, readyCode, rightsFor, settingsOf, treeOf } from '../index.ts'

const object = (properties: Record<string, DataSchema>, required: string[] = Object.keys(properties)): ObjectData => ({ type: 'object', properties, required })
const text: DataSchema = { type: 'string' }
const file: DataSchema = { type: 'string', format: 'file' }
const common = {
  area: 'finance', description: null, version: '1.0.0', address: 'https://agents.acme.example', output: null, isNameTwice: false, needsPerson: false,
  webhookHosts: ['shop.example.com'], hasFiles: true, hasChat: false, examples: [],
}
const workflow = (input: ObjectData, more: Partial<CodeFacts> = {}): CodeFacts => ({
  ...common, kind: 'workflow', package: 'refund', name: 'take-back', title: 'Take it back', input, starts: { api: ['by-program'], manual: [] },
  question: { title: 'Is it sure?', to: 'role:finance-head', form: object({ reason: text }) },
  a2a: { isPartOn: true, isOpen: true, address: 'https://agents.acme.example/a2a/finance/take-back', card: 'https://agents.acme.example/a2a/finance/take-back/.well-known/agent-card.json' },
  tool: 'https://agents.acme.example/api/v1/areas/finance/workflows/refund/take-back/mcp', ...more,
})
const agent = (more: Partial<CodeFacts> = {}): CodeFacts => ({
  ...workflow(object({})), kind: 'agent', name: 'refunds', title: 'Refunds', input: null, question: null, hasChat: true, starts: { api: [], manual: [] },
  a2a: { isPartOn: true, isOpen: true, address: 'https://agents.acme.example/a2a/finance/refunds', card: 'x' }, tool: 'https://agents.acme.example/api/v1/areas/finance/agents/refund/refunds/mcp', ...more,
})
const codeOf = (facts: CodeFacts, wish: Partial<CodeWish>): Extract<Code, { kind: 'code' }> => {
  const code = readyCode(facts, { way: 'wait', language: 'python', ...wish })
  if (code.kind === 'cannot') throw new Error(`cannot: ${code.why}`)
  return code
}
/** Each language, and both shells. */
const RUNS: Array<Pick<CodeWish, 'language' | 'shell'>> = [...CODE_LANGUAGES.map((language) => ({ language })), { language: 'curl', shell: 'powershell' }]
const sample = (shape: ObjectData, wanted?: Parameters<typeof treeOf>[1]) => jsonOf(treeOf(shape, wanted).tree, ({ name }) => name) as Record<string, unknown>

describe('the values of an example', () => {
  test('fit every kind of field', () => {
    const shape = object({
      customerId: text, order_number: text, id: text, customerName: text, day: { type: 'string', format: 'date' }, at: { type: 'string', format: 'date-time' }, time: { type: 'string', format: 'time' },
      mail: { type: 'string', format: 'email' }, page: { type: 'string', format: 'uri' }, amount: { type: 'string', format: 'decimal', currency_field: 'money' }, money: text, kind: { type: 'string', enum: ['b', 'a'] },
      query: { type: 'string', format: 'sql', database: 'oracle' }, api: { type: 'string', format: 'openapi' }, count: { type: 'integer' }, isNew: { type: 'boolean' }, words: { type: 'array', items: text }, sender: object({ city: text }),
    })
    const values = sample(shape)
    expect(checkData(shape, values)).toEqual([])
    expect(values).toMatchObject({
      customerId: 'customer-1001', order_number: 'order-1001', id: 'example-1001', customerName: 'Example customer name', day: '2027-01-15', at: '2027-01-15T10:00:00Z', time: '14:30', mail: 'kim@example.com', page: 'https://example.com',
      amount: '120.00', money: 'EUR', kind: 'b', query: 'SELECT 1 FROM dual', count: 1, isNew: true, words: ['Example words'], sender: { city: 'Example city' },
    })
    expect(values.api).toContain('"openapi":"3.1.0"')
  })

  test.each<[string, DataSchema]>([
    ['a text that is long', { type: 'string', minLength: 90, maxLength: 91 }], ['a text that is short', { type: 'string', maxLength: 3 }], ['a text that is cut at a space', { type: 'string', maxLength: 8 }],
    ['a small amount', { type: 'string', format: 'decimal', maximum: '9.50' }], ['a large amount', { type: 'string', format: 'decimal', minimum: '1000.00' }], ['a number below zero', { type: 'integer', maximum: -4 }],
    ['a large number', { type: 'integer', minimum: 5_000_000_000 }], ['a choice of numbers', { type: 'integer', enum: [7, 9] }], ['a list with a smallest size', { type: 'array', items: text, minItems: 3 }],
    ['an empty list', { type: 'array', items: text, maxItems: 0 }], ['a list of lists', { type: 'array', items: { type: 'array', items: { type: 'integer' }, minItems: 2 } }], ['a list of groups', { type: 'array', items: object({ article: text, count: { type: 'integer', minimum: 2 } }) }],
  ])('keep the limits of %s', (_, field) => {
    const shape = object({ field })
    expect(checkData(shape, sample(shape))).toEqual([])
  })

  test('leave out what can be left out, and keep what somebody has typed', () => {
    const shape = object({ id: text, note: text, sender: object({ city: text, phone: text }, ['city']) }, ['id'])
    expect(sample(shape)).toEqual({ id: 'example-1001' })
    expect(sample(shape, { values: { note: 'Quick!', sender: { phone: '1' } } })).toEqual({ id: 'example-1001', note: 'Quick!', sender: { city: 'Example city', phone: '1' } })
    expect(sample(shape, { values: { id: 'x', note: null, unknown: 1 } })).toEqual({ id: 'x', note: null })
  })

  test('hand in a file only where one has to be there, or where the example is about one', () => {
    const shape = object({ letter: text, photo: file, pictures: { type: 'array', items: file } }, ['letter'])
    expect(treeOf(shape).files).toEqual([])
    expect(treeOf(shape, { withFile: true }).files.map(({ field }) => field)).toEqual(['photo'])
    expect(treeOf(object({ pictures: { type: 'array', items: file } })).files).toEqual([])
    const group = object({ sender: object({ letter: file, name: text }, ['name']), lines: { type: 'array', items: object({ scan: file }) } }, [])
    expect(treeOf(group, { withFile: true }).files.map(({ field }) => field)).toEqual(['sender.letter'])
  })

  test.each([['text/plain', 'txt'], ['text/csv', 'csv'], ['application/json', 'json'], ['text/html', 'html'], ['application/xml', 'xml'], ['message/rfc822', 'eml'], ['application/pdf', 'pdf'], ['image/*', 'png'], ['image/jpeg', 'jpg'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'], ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx']])('make a true file of the kind %s', async (type, ending) => {
    const made = madeUpFile([type], 1)
    expect(made.name).toBe(`example.${ending}`)
    expect((await kindOfBytes(bytesOf(made.bytes!), made.name)).type).toBe(made.type)
  })

  test('say that nobody can make up a sound or a mail of Outlook', () => {
    expect(madeUpFile(['application/vnd.ms-outlook'], 2).bytes).toBeNull()
    expect(madeUpFile(['audio/*'], 1).bytes).toBeNull()
    expect(codeOf(workflow(object({ mail: { ...file, types: ['application/vnd.ms-outlook'] } as DataSchema })), { way: 'file' }).ownFiles).toEqual(['example.msg'])
  })
})

const EVERYTHING = object({ letterId: text, class: text, lines: { type: 'array', items: object({ article: text, day: { type: 'string', format: 'date' } }, ['article']) }, photo: file, note: text }, ['letterId', 'class', 'lines'])
/** Every example there is, of a workflow and of an agent. */
const all = (wish: Partial<CodeWish> = {}, facts = [workflow(EVERYTHING), agent()]) =>
  facts.flatMap((of) => CODE_WAYS.flatMap((way) => RUNS.map((run) => ({ name: `${of.kind} ${way} ${run.language} ${run.shell ?? ''}`, way, run, of, code: codeOf(of, { ...run, way, ...wish }) }))))

describe('every example', () => {
  test('is there for each language and each way', () => {
    expect(all()).toHaveLength(2 * CODE_WAYS.length * (CODE_LANGUAGES.length + 1))
    expect(new Set(all().map(({ code }) => code.text)).size).toBe(all().length)
  })

  test('has the real address and the real names, and the key only as a variable', () => {
    for (const { name, of, way, run, code: { text: code, file: at } } of all()) {
      expect(code, name).toContain('https://agents.acme.example')
      if (of.kind === 'workflow') expect(code, name).toContain('take-back')
      expect(code, name).not.toMatch(/nx[a-z]_|whsec_|undefined|\[object|\0/)
      if (run.language === 'curl' || way === 'mcp') expect(code, name).toContain('NEXGILE_ACCESS_KEY')
      if (way === 'told' && run.language !== 'curl') expect(code, name).toContain('NEXGILE_WEBHOOK_SECRET')
      expect(at === null, name).toBe(run.language === 'curl')
      expect(code.endsWith('\n'), name).toBe(true)
    }
  })

  test('fills what has to be there, and names what can be left out in a remark', () => {
    for (const { name, code: { text: code } } of all().filter(({ of, way }) => of.kind === 'workflow' && way !== 'file')) {
      const isRemark = (line: string): boolean => /^\s*(#|\/\/)/.test(line)
      const [given, remarks] = [code.split('\n').filter((line) => !isRemark(line)).join('\n'), code.split('\n').filter(isRemark).join('\n')]
      expect(given, name).toContain('letter-1001')
      expect(given, name).toContain('Example class')
      expect(given, name).not.toMatch(/Example note|2027-01-15/)
      expect(remarks, name).toContain('Example note')
      expect(remarks, name).toContain('2027-01-15')
      expect(remarks, name).toContain('photo')
    }
  })

  test('says what an agent gives people to begin with, and what somebody has typed', () => {
    const facts = agent({ examples: ['Is it paid?'] })
    for (const { name, code } of all({}, [facts])) expect(code.text, name).toContain('Is it paid?')
    for (const { name, code } of all({ text: '  Where is it? ', reply: 'Thank you' }, [facts])) {
      expect(code.text, name).toContain('Where is it?')
      expect(code.text, name).not.toContain('Is it paid?')
    }
    expect(codeOf(facts, { way: 'answer', reply: 'Thank you' }).text).toContain('"Thank you"')
  })

  test('changes with the fields of the next release', () => {
    for (const way of CODE_WAYS) for (const run of RUNS) {
      const next = { ...EVERYTHING, properties: { ...EVERYTHING.properties, shop: text }, required: [...EVERYTHING.required!, 'shop'] }
      expect(codeOf(workflow(EVERYTHING), { ...run, way }).text).not.toContain('Example shop')
      expect(codeOf(workflow(next), { ...run, way }).text).toContain('Example shop')
    }
  })

  test('names the package and the start only where the name says too little', () => {
    for (const run of RUNS) {
      expect(codeOf(workflow(object({})), run).text).not.toMatch(/by-program|"refund"|'refund'/)
      expect(codeOf(workflow(object({}), { isNameTwice: true }), run).text).toMatch(/["']refund["']/)
      expect(codeOf(workflow(object({}), { starts: { api: ['by-program', 'by-shop'], manual: [] } }), run).text).toMatch(/["']by-program["']/)
    }
  })
})

describe('the choice between several connections', () => {
  const chosen = { supplier: 'south', 'ledger-eu': 'de' }
  /** Each as somebody writes it by hand in this language. */
  const FIELD: Record<string, RegExp> = {
    python: /connections=\{"supplier": "south", "ledger-eu": "de"\}/, typescript: /connections: \{ supplier: 'south', 'ledger-eu': 'de' \}/, java: /Map\.of\("supplier", "south", "ledger-eu", "de"\)/,
    csharp: /connections: new\(\) \{ \["supplier"\] = "south", \["ledger-eu"\] = "de" \}/, curl: /"connections": \{"supplier": "south", "ledger-eu": "de"\}/,
  }
  const HEADER = /Nexgile-Connections["':)\] =,]+supplier=south, ledger-eu=de/

  test('stands in every way and every language: as a field of a start, and in a header where the request has no field', () => {
    for (const facts of [workflow(object({ word: text }), { connections: chosen }), agent({ connections: chosen })]) for (const way of CODE_WAYS) for (const run of RUNS) {
      const code = readyCode(facts, { way, ...run })
      if (code.kind === 'cannot') continue
      const hasField = run.language === 'curl' ? facts.kind === 'workflow' && ['stream', 'wait', 'told'].includes(way) : way !== 'mcp'
      expect(code.text, `${facts.kind} ${way} ${run.language}`).toMatch(hasField ? FIELD[run.language]! : HEADER)
      expect(code.text.match(/supplier/g), `${facts.kind} ${way} ${run.language}`).toHaveLength(1)
    }
  })

  test('is the one that somebody has chosen on the page, and nothing stands there where there is nothing to choose', () => {
    expect(codeOf(workflow(object({}), { connections: chosen }), { connections: { supplier: 'west' } }).text).toContain('connections={"supplier": "west", "ledger-eu": "de"}')
    for (const facts of [workflow(object({ word: text })), agent()]) for (const way of CODE_WAYS) for (const run of RUNS) {
      const [before, now] = [readyCode(facts, { way, ...run }), readyCode({ ...facts, connections: {} }, { way, ...run })]
      expect(now, `${facts.kind} ${way} ${run.language}`).toEqual(before)
      expect(JSON.stringify(now), `${facts.kind} ${way} ${run.language}`).not.toMatch(/connections/i)
    }
  })

  test('stands in the settings for a program of another platform', () => {
    expect(settingsOf(agent({ connections: chosen }))).toMatchObject({ connections: { header: 'Nexgile-Connections', value: 'supplier=south, ledger-eu=de' } })
    expect(settingsOf(agent())).not.toHaveProperty('connections')
  })
})

describe('what somebody types', () => {
  /** Would only print a word if a shell ever took it for a command. */
  const ODD = `'; echo out #"\\\n\`echo out\` $(echo out) \${x} \u2028 %s ‘’ </script> ü 😀 \\u0041`

  test('stays a text in every language', () => {
    const facts = workflow(object({ word: text }))
    for (const language of ['python', 'java', 'csharp'] as const) {
      expect(codeOf(facts, { language, values: { word: ODD } }).text, language).toContain(`"'; echo out #\\"\\\\\\n\`echo out\` $(echo out) \${x} \\u2028 %s ‘’ </script> ü 😀 \\\\u0041"`)
    }
    expect(codeOf(facts, { language: 'typescript', values: { word: ODD } }).text).toContain(String.raw`\'; echo out #"\\\n`)
  })

  test('stays a text in both shells', () => {
    const facts = workflow(object({ word: text }))
    const sent = codeOf(facts, { language: 'curl', values: { word: ODD } }).text
    const body = /'\{[\s\S]*?\}'(?!\\)/.exec(sent)?.[0]
    expect(body, sent).toBeDefined()
    expect(JSON.parse(Bun.spawnSync(['sh', '-s'], { stdin: new TextEncoder().encode(`printf '%s' ${body}`) }).stdout.toString())).toEqual({ input: { word: ODD } })
    const windows = codeOf(facts, { language: 'curl', shell: 'powershell', values: { word: ODD } }).text
    const said = /'(\{(?:[^']|'')*\})'/.exec(windows)?.[1]
    expect(said, windows).toMatch(/^[\x00-\x7f]*$/)
    expect(JSON.parse(said!.replaceAll("''", "'"))).toEqual({ input: { word: ODD } })
  })

  test('ends no remark with the address that is called back', () => {
    const told = codeOf(workflow(object({})), { way: 'told', hook: ' https://shop.example.com/a\nprint(1)\u2028 ' }).text
    expect(told.split('\n').find((line) => line.startsWith('# Your web server'))).toContain('shop.example.com/aprint(1)')
  })

  test('can be a name that is a word of the language', () => {
    expect(codeOf(workflow(object({ class: text, event: text })), { language: 'csharp' }).text).toMatch(/@class = [\s\S]*@event = /)
    const shape: ObjectData = { type: 'object', properties: JSON.parse('{"__proto__":{"type":"string"}}') as ObjectData['properties'], required: ['__proto__'] }
    expect(codeOf(workflow(shape), { language: 'typescript' }).text).toContain("['__proto__']")
  })

  test('can be nothing, and more fields than a map of Java takes at once', () => {
    const facts = workflow(object({ a: { ...text, nullable: true } as DataSchema, b: text }))
    expect(codeOf(facts, { language: 'java', values: { a: null } }).text).toContain('put("a", null)')
    expect(codeOf(facts, { language: 'csharp', values: { a: null } }).text).toContain('a = (object?)null')
    expect(codeOf(facts, { values: { a: null } }).text).toContain('"a": None')
    const many = object(Object.fromEntries(Array.from({ length: 11 }, (_, n) => [`f${n}`, text])))
    expect(codeOf(workflow(many), { language: 'java' }).text).toContain('Map.ofEntries(')
  })
})

describe('where there is no example', () => {
  const plain = object({ word: text })
  const closed = { isPartOn: true, isOpen: false, address: null, card: null }
  const CASES: Array<[CodeCannot, CodeFacts, CodeWay[]]> = [
    ['no_start_for_programs', workflow(plain, { starts: { api: [], manual: ['by-hand'] } }), ['stream', 'wait', 'told', 'file', 'mcp']],
    ['needs_person', workflow(plain, { needsPerson: true }), ['stream', 'wait', 'told', 'file', 'mcp']],
    ['asks_nothing', workflow(plain, { question: null }), ['answer']],
    ['takes_no_file', workflow(plain), ['file']],
    ['files_off', workflow(object({ photo: file }), { hasFiles: false }), [...CODE_WAYS]],
    ['files_off', agent({ hasFiles: false }), ['file']],
    ['a2a_off', workflow(plain, { a2a: { ...closed, isPartOn: false } }), ['answer', 'a2a']],
    ['a2a_off', agent({ a2a: { ...closed, isPartOn: false } }), CODE_WAYS.filter((way) => way !== 'mcp')],
    ['not_open', workflow(plain, { a2a: closed }), ['answer', 'a2a']],
    ['not_open', agent({ a2a: closed }), CODE_WAYS.filter((way) => way !== 'mcp')],
    ['no_host', workflow(plain, { webhookHosts: [] }), ['told']],
    ['no_host', agent({ webhookHosts: [] }), ['told']],
    ['no_chat', agent({ hasChat: false }), [...CODE_WAYS]],
    ['file_in_list', workflow(object({ lines: { type: 'array', items: object({ scan: file }), minItems: 1 } })), ['answer', 'a2a']],
  ]
  test.each(CASES)('says "%s", and only for the ways that it is about', (why, facts, ways) => {
    for (const way of CODE_WAYS) {
      const code = readyCode(facts, { way, language: 'curl' })
      if (ways.includes(way)) expect(code, way).toEqual({ kind: 'cannot', why })
      else if (code.kind === 'cannot') expect(code.why, way).not.toBe(why)
    }
  })

  test('every reason has a case', () => {
    expect(new Set(CASES.map(([why]) => why))).toEqual(new Set(CODE_CANNOT))
  })

  test('shows a place for the host to whoever cannot see the hosts', () => {
    expect(codeOf(workflow(plain, { webhookHosts: null }), { way: 'told' }).text).toContain('https://your-program.example.com/nexgile/take-back')
  })
})

describe('the rights of the key', () => {
  test('are what the example needs, and no more', () => {
    const of = (facts: CodeFacts) => Object.fromEntries(CODE_WAYS.map((way) => [way, rightsFor(facts, way)]))
    expect(of(workflow(object({ word: text })))).toEqual({ stream: ['start'], wait: ['start'], told: ['start'], file: ['start', 'files'], answer: ['answer'], a2a: ['ask'], mcp: ['tool'] })
    expect(of(workflow(object({ photo: file })))).toEqual({ stream: ['start', 'files'], wait: ['start', 'files'], told: ['start', 'files'], file: ['start', 'files'], answer: ['answer'], a2a: ['ask'], mcp: ['tool', 'start', 'files'] })
    // what works for a person comes in the name of the one who makes the key
    expect(rightsFor(workflow(object({}), { needsPerson: true }), 'a2a')).toEqual(['answer'])
    expect(rightsFor(workflow(object({}), { starts: { api: [], manual: ['by-hand'] } }), 'a2a')).toEqual(['answer'])
    expect(of(agent())).toEqual({ stream: ['talk'], wait: ['talk'], told: ['talk'], file: ['talk'], answer: ['talk'], a2a: ['talk'], mcp: ['tool'] })
  })
})

describe('the settings as JSON', () => {
  test('say where it is and which fields go in and come out', () => {
    const settings = settingsOf(workflow(object({ word: text }), { output: object({ of: text }), description: 'Takes it back' }))
    expect(settings).toMatchObject({
      name: 'Take it back', description: 'Takes it back', id: 'take-back', kind: 'workflow', area: 'finance', package: 'refund', version: '1.0.0',
      card: 'https://agents.acme.example/a2a/finance/take-back/.well-known/agent-card.json', a2a: { address: 'https://agents.acme.example/a2a/finance/take-back' },
      mcp: { address: 'https://agents.acme.example/api/v1/areas/finance/workflows/refund/take-back/mcp' },
      input: { type: 'object', required: ['word'] }, output: { type: 'object' },
    })
    expect(JSON.stringify(settings)).toContain('NEXGILE_ACCESS_KEY')
  })

  test('leave out what is not open', () => {
    const settings = settingsOf(agent({ a2a: { isPartOn: true, isOpen: false, address: 'x', card: 'y' }, hasChat: false }))
    for (const name of ['card', 'a2a', 'mcp', 'rest', 'output']) expect(settings).not.toHaveProperty(name)
  })
})
