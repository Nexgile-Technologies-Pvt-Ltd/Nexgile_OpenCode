/** `nexgile-agents dev --record` and `--replay` (ADK-3): somebody records a run, and a colleague sees the same one without a key, without the model and without the finance system. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CTRL_C } from '../../../../infra/dev/terminal.ts'
import { comeIn, devFolders, type Dev, type DevFolders } from './dev-command.ts'
import { change, openShop, type Shop } from './dev-shop.ts'

const LINK = /^Open (http:\/\/\S+)$/
const READY = /^A saved file is in use for the next run\./
const IDLE = /^> $/
/** What stands in a line of a run, without the time that it took and without the place to type before it. In a replay, an event is there at once, so nobody is told that a step waits for it. */
const linesOf = (text: string, name: string): string[] => text.split('\n').map((line) => line.replace(/^(?:> )+/, '').replace(/after \d+\.\d s/, 'after a while')).filter((line) => line.startsWith(name) && !/ is in .* now, which has |as in the recording|: waits for the event /.test(line))

let folders: DevFolders
let finance: Shop

beforeAll(async () => {
  folders = await devFolders()
  finance = await openShop()
}, 30_000)
afterAll(async () => {
  await finance?.close()
  await folders?.remove()
})

/** What the colleague has: the package from git, and the file. */
function colleague(name: string, from: string): string {
  const folder = join(folders.root, name)
  cpSync(from, folder, { recursive: true, filter: (path) => !/[\\/]\.nexgile/.test(path) })
  expect(existsSync(join(folder, '.nexgile-dev.yaml'))).toBe(false)
  return folder
}
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const stop = async (dev: Dev): Promise<void> => {
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
}

/** A second workflow inside the first one, an event, a call of the model with a tool, a card number, and the ids of the run in what the model reads. */
function widen(folder: string): void {
  change(join(folder, 'workflows/refund.yaml'), '  - id: decide\n', `  - id: goods
    title: Wait until the goods are back
    kind: wait
    event: goods-back
    key: \${input.invoiceId}
    deadline: 10d
    output: { type: object, properties: { place: { type: string } }, required: [place] }

  - id: once-more
    title: Look at it once more
    kind: workflow
    workflow: look-again
    with: { invoiceId: "\${input.invoiceId}", letter: "Run \${run.id} of case \${run.caseId}, begun \${run.startedAt}: \${steps.goods.output.place}" }

  - id: decide
`)
  writeFileSync(join(folder, 'workflows/look-again.yaml'), `id: look-again
title: Look at it once more
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties: { invoiceId: { type: string }, letter: { type: string } }
  required: [invoiceId, letter]
steps:
  - id: read-again
    title: Read it again
    kind: agent
    agent: letter-reader
    with: { invoiceId: "\${input.invoiceId}", letter: "\${input.letter}, now \${run.id}" }
  - id: sure
    title: Is it sure?
    kind: ask
    to: role:finance-lead
    question: Is \${steps.read-again.output.amount} right?
    form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }]
    deadline: 48h
output: { amount: "\${steps.read-again.output.amount}" }
deadline: 10d
`)
}

/** Three pairs beside each other, and in each pair the same workflow twice: it asks a person, and gives its own id and when it began. */
function pairs(folder: string): void {
  const workflow = (id: string, input: string, steps: string, output: string) =>
    writeFileSync(join(folder, `workflows/${id}.yaml`), `id: ${id}
title: ${id}
time_zone: UTC
case: { key: "\${run.id}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { ${input}: { type: ${input === 'ids' ? 'array, maxItems: 9, items: { type: string }' : 'string'} } }, required: [${input}] }
steps:
${steps}
output: ${output}
deadline: 10d
`)
  workflow('all-pairs', 'ids', `  - { id: each-pair, title: Each pair, kind: each, items: "\${input.ids}", at_once: 3, max: 9, steps: [{ id: pair, title: Pair, kind: workflow, workflow: a-pair, with: { id: "\${item}" } }], output: { left: "\${steps.pair.output.left}", right: "\${steps.pair.output.right}" } }
  - { id: last, title: Last, kind: workflow, workflow: one-invoice, with: { id: INV-L } }
  - { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${steps.last.output.run}" } }`, '{ pairs: "${steps.each-pair.output}", last: "${steps.look.output.invoiceId}" }')
  workflow('a-pair', 'id', ['left', 'right'].map((side) => `  - { id: ${side}, title: ${side}, kind: workflow, workflow: one-invoice, after: [], with: { id: "\${input.id}-${side}" } }`).join('\n'), '{ left: "${steps.left.output}", right: "${steps.right.output}" }')
  workflow('one-invoice', 'id', `  - { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${run.id}" } }
  - { id: when, title: When, kind: read, read: get-invoice, with: { invoiceId: "\${run.startedAt}" } }
  - { id: sure, title: Is it sure?, kind: ask, to: role:finance-lead, question: "\${input.id}?", form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }], deadline: 48h }`, '{ note: "${steps.sure.output.note}", run: "${run.id}", begun: "${run.startedAt}" }')
  writeFileSync(join(folder, 'policies/pairs.cedar'), 'permit (principal, action == Action::"get-invoice", resource) when { principal == Workflow::"one-invoice" || principal == Workflow::"all-pairs" };\n')
}

/** An agent with two helpers, one that looks and one that books, in a step that may begin once more. */
function team(folder: string): void {
  const agent = (id: string, more: string, output: string) => writeFileSync(join(folder, `agents/${id}.yaml`), `id: ${id}
title: ${id}
role: You work for a shop.
instructions: Do it.
model: main
${more}
input: { type: object, properties: { invoiceId: { type: string }, amount: { type: string, format: decimal, currency: EUR } }, required: [invoiceId] }
output: { type: object, properties: { ${output}: { type: string } }, required: [${output}] }
budget: { money: { amount: "1.00", currency: EUR } }
max_model_calls: 8
max_answer_tokens: 1000
max_tool_calls: 8
timeout: 5m
`)
  agent('lead', 'mode: act\ntools: []\nteam: { helpers: [{ agent: scout }, { agent: clerk, hands_over: [invoice] }], tools: [read:get-invoice, action:book-refund] }', 'said')
  agent('scout', 'mode: read\ntools: [read:get-invoice]', 'status')
  agent('clerk', 'mode: act\ntools: [action:book-refund]', 'booked')
  const allow = (who: string, action: string) => `permit (principal == Agent::"${who}", action == Action::"${action}", resource);\n`
  writeFileSync(join(folder, 'policies/team.cedar'), allow('lead', 'get-invoice') + allow('scout', 'get-invoice') + allow('lead', 'book-refund') + allow('clerk', 'book-refund'))
  writeFileSync(join(folder, 'workflows/team.yaml'), `id: team
title: A team
time_zone: UTC
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
steps: [{ id: work, title: Work, kind: agent, agent: lead, with: { invoiceId: "\${input.invoiceId}" }, retry: { attempts: 2, wait: 1s, errors: any_error } }]
output: { said: "\${steps.work.output.said}" }
deadline: 30d
`)
  writeFileSync(join(folder, 'tests/team.yaml'), 'id: team\ntitle: A team\nworkflow: team\ninput: { invoiceId: INV-T }\nexpect: { state: done }\n')
}

/** Somebody is asked for a letter, and an agent reads it: once in a workflow of its own, and once more behind that. The output has the numbers of the files. */
function letters(folder: string): void {
  change(join(folder, 'agents/letter-reader.yaml'), 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, format: file }')
  change(join(folder, 'workflows/refund.yaml'), 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, format: file }')
  const ask = `  - { id: which, title: Which letter?, kind: ask, to: role:finance-lead, question: Which letter came?, form: [{ id: letter, label: The letter, kind: file, required: true }, { id: photo, label: A photo, kind: file }], deadline: 48h }
  - { id: read, title: Read it, kind: agent, agent: letter-reader, with: { invoiceId: "\${input.invoiceId}", letter: "\${steps.which.output.letter}" } }`
  const workflow = (id: string, steps: string, output: string) =>
    writeFileSync(join(folder, `workflows/${id}.yaml`), `id: ${id}
title: ${id}
time_zone: UTC
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
steps:
${steps}
output: ${output}
deadline: 10d
`)
  workflow('given', ask, '{ letter: "${steps.which.output.letter}", amount: "${steps.read.output.amount}" }')
  workflow('post', `  - { id: first, title: The first one, kind: workflow, workflow: given, with: { invoiceId: "\${input.invoiceId}" } }\n${ask}`, '{ first: "${steps.first.output.letter}", second: "${steps.which.output.letter}" }')
  writeFileSync(join(folder, 'tests/post.yaml'), 'id: post\ntitle: The post\nworkflow: post\ninput: { invoiceId: INV-P }\nexpect: { state: done }\n')
}

/** A run that begins with a letter and more papers: a workflow inside reads the letter, and an agent of its own does so once more. */
function papers(folder: string): void {
  change(join(folder, 'agents/letter-reader.yaml'), 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, format: file }')
  change(join(folder, 'workflows/refund.yaml'), 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, format: file }')
  const workflow = (id: string, more: string, steps: string, output: string) =>
    writeFileSync(join(folder, `workflows/${id}.yaml`), `id: ${id}
title: ${id}
time_zone: UTC
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceId: { type: string }, letter: { type: string, format: file }${more} }, required: [invoiceId, letter] }
steps:
${steps}
output: ${output}
deadline: 10d
`)
  const readIt = '  - { id: read, title: Read it, kind: agent, agent: letter-reader, with: { invoiceId: "${input.invoiceId}", letter: "${input.letter}" } }'
  workflow('one-letter', '', readIt, '{ letter: "${input.letter}", amount: "${steps.read.output.amount}" }')
  workflow('papers', ', more: { type: array, maxItems: 3, items: { type: string, format: file } }', `  - { id: inside, title: Inside, kind: workflow, workflow: one-letter, with: { invoiceId: "\${input.invoiceId}", letter: "\${input.letter}" } }\n${readIt}`, '{ inside: "${steps.inside.output.letter}", more: "${input.more}" }')
  writeFileSync(join(folder, 'tests/papers.yaml'), 'id: papers\ntitle: Papers\nworkflow: papers\ninput: { invoiceId: INV-F, letter: { name: letter.md, text: "# The lamp\\n\\nIt arrived broken. ☎" }, more: [{ name: list.txt, text: "1 lamp" }] }\nexpect: { state: done }\n')
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `${readFileSync(join(folder, '.nexgile-dev.yaml'), 'utf8')}\nfeatures: [files]\n`)
}

describe.skipIf(process.platform === 'win32')('a run that people decided at a terminal', () => {
  let recording = ''
  let recorded = ''
  let original = ''

  beforeAll(async () => {
    original = finance.fill(join(folders.root, 'recorded'))
    recording = join(folders.root, 'two runs.json')
    // the person stands in the package, and the file is beside it
    const dev = folders.atTerminal(original, ['--record', 'two runs.json'])
    await dev.line(/^Recording: two runs\.json, as soon as a run ends$/)
    await dev.line(READY)
    await dev.line(IDLE)
    expect(existsSync(recording)).toBe(false)
    finance.reads('900.00')
    dev.type('run large-refund-refused')
    await dev.line(/^Colleague, yes or no\? $/)
    dev.type('no the delay was agreed')
    await dev.line(/^Developer, note\? $/)
    dev.type('We told the customer.')
    await dev.line(/^INV-2 is in two runs\.json now, which has 1 run\.$/)
    finance.reads('120.00')
    await dev.line(IDLE)
    dev.type('run small-refund')
    await dev.line(/^INV-1 is in two runs\.json now, which has 2 runs\.$/)
    dev.press(CTRL_C)
    expect(await dev.ended).toBe(0)
    recorded = dev.read()
  }, 60_000)

  test('a colleague sees the same lines, without the model, the finance system and any settings; nothing of the replay is left', async () => {
    const [seen, calls, booked] = [finance.vendors.seen.length, finance.calls, finance.booked.size]
    const folder = colleague('colleague', original)
    const dev = folders.start(folder, ['--replay', recording])
    await dev.line(/^Models and business systems: .*two runs\.json, 2 runs of refund 1\.0\.0-dev\.\d+$/)
    const link = (await dev.line(LINK))[1]!
    await dev.line(/^INV-2: as in the recording, 6 steps\.$/)
    await dev.line(/^INV-1: as in the recording, 6 steps\.$/)
    await dev.line(/^Replayed 2 runs: as in the recording\.$/)
    for (const name of ['INV-1', 'INV-2']) {
      const lines = linesOf(dev.read(), name)
      expect(lines.length).toBeGreaterThan(8)
      // what `dev` asks the person at the terminal stands there too
      expect(linesOf(recorded, name).filter((line) => !/^INV-\d \S+: (?:Book a refund|The refund for invoice INV-2 was not booked\. What happens now\?)$/.test(line))).toEqual(lines)
    }
    // the page has them too, and says when they were
    const { runs } = (await (await comeIn(link, 'developer@localhost')).call('GET', '/runs')).body
    const { at } = read(recording).runs[0]
    expect(runs).toHaveLength(2)
    expect(Math.abs(Date.parse(runs[1].createdAt) - Date.parse(at))).toBeLessThan(5_000)
    expect([finance.vendors.seen.length, finance.calls, finance.booked.size]).toEqual([seen, calls, booked])
    // nor does the Runtime look at any of them by itself, as it does each hour elsewhere
    const startedIn = (root: string): string[] => [...readFileSync(join(root, 'runtime.log'), 'utf8').matchAll(/"event":"part_started","part":"(\w+)"/g)].map(([, part]) => part!)
    expect(startedIn(join(original, '.nexgile/dev'))).toContain('watch')
    expect(startedIn(join(folder, '.nexgile/replay'))).toContain('gateway')
    expect(startedIn(join(folder, '.nexgile/replay'))).not.toContain('watch')

    await stop(dev)
    const { id } = read(join(folder, '.nexgile/replay/keys.json'))
    expect(await folders.left()).not.toContain(`nexgile_dev_${id}`)
    // a replay is no part of what the colleague does there
    expect(existsSync(join(folder, '.nexgile/dev'))).toBe(false)
  }, 60_000)

  test('tickets in ServiceNow and files on a server over SFTP need no settings of the colleague either', async () => {
    const folder = colleague('more-systems', original)
    appendFileSync(join(folder, 'connections.yaml'), '  desk:\n    kind: servicenow\n    access: itself\n    title: The tickets\n  drop:\n    kind: sftp\n    access: itself\n    title: The files of the bank\n')
    const dev = folders.start(folder, ['--replay', recording])
    await dev.line(/^Replayed 2 runs: as in the recording\.$/)
    await stop(dev)
  }, 60_000)

  test('a package with a newer part of the Runtime is replayed with what was on when the runs were recorded', async () => {
    const folder = colleague('newer-parts', original)
    // flows of other packages are off without their switch
    const [flow] = readdirSync(join(folder, 'workflows'))
    appendFileSync(join(folder, 'workflows', flow!), '\nopen_to: [another-package]\n')
    const path = join(folders.root, 'with-parts.json')
    const { settings, ...all } = read(recording)
    // `dev` waits for the next saved file then, and nobody could write "features" into a recording
    const without = folders.start(folder, ['--replay', recording])
    await without.line(/^The package uses the part flows of the Runtime, and that was off when the runs were recorded\. Record them again with what the package needs now\.$/)
    await stop(without)
    writeFileSync(path, JSON.stringify({ ...all, settings: { ...settings, features: ['flows'] } }))
    const dev = folders.start(folder, ['--replay', path])
    await dev.line(/^Replayed 2 runs: as in the recording\.$/)
    await stop(dev)
  }, 60_000)

  test('a changed package: other instructions, another limit for an approval, and another input each say at which step', async () => {
    const folder = colleague('changed', original)
    const dev = folders.start(folder, ['--replay', recording])
    await dev.line(/^Replayed 2 runs: as in the recording\.$/)

    // the approval is needed now for the small refund too, and nobody has said yes to it
    change(join(folder, 'ontology/actions/book-refund.yaml'), '> 500', '> 100')
    await dev.line(/^INV-1 book: The recording does not fit\. At the step book, nobody was asked then\.$/)
    // it waits for a person in the Console, and a new state of the package begins anew all the same
    change(join(folder, 'ontology/actions/book-refund.yaml'), '> 100', '> 1000')
    await dev.line(/^INV-2 book: refused: The recording does not fit\. At the step book, nothing was changed then\.$/)
    await dev.line(/^INV-2: not as in the recording\. At the step book, nothing was changed then\.$/)
    await dev.line(/^INV-1: as in the recording, 6 steps\.$/)
    await dev.line(/^Replayed 2 runs: 1 of them not as in the recording\.$/)

    change(join(folder, 'agents/letter-reader.yaml'), 'Do not promise anything', 'Never promise anything')
    await dev.line(/^INV-2 read-letter: failed: .*The recording does not fit\. At the step read-letter, the model gets something else now: its instructions, which the package writes\.$/)
    await dev.line(/^INV-2: not as in the recording\. At the step read-letter, the model gets something else now: its instructions, which the package writes\.$/)
    await dev.line(/^Replayed 2 runs: not as in the recording\.$/)
    await stop(dev)
  }, 60_000)

  test('files that somebody gave: they stand in the recording, and the agents of the colleague read them (#1691)', async () => {
    const folder = finance.fill(join(folders.root, 'letters'))
    letters(folder)
    const texts = { 'first.txt': 'The lamp arrived broken.', 'second.md': '# The sofa\n\nIt came late. ☎', 'photo.jpg': new Uint8Array([0xff, 0xd8, 0, 1, 2, 0xff]) }
    for (const [name, text] of Object.entries(texts)) writeFileSync(join(folders.root, name), text)
    const path = join(folders.root, 'letters.json')
    const dev = folders.atTerminal(folder, ['--record', path])
    await dev.line(READY)
    await dev.line(IDLE)
    finance.reads('10.00')
    dev.type('run post')
    await dev.line(/^Developer, letter\? /)
    dev.type('first.txt')
    await dev.line(/^Developer, photo \(can be empty\)\? /)
    dev.type('')
    await dev.line(/^INV-P\/1: done, after /)
    finance.reads('20.00')
    await dev.line(/^Developer, letter\? /)
    dev.type('./second.md')
    await dev.line(/^Developer, photo \(can be empty\)\? /)
    dev.type('photo.jpg')
    await dev.line(/^INV-P is in .*letters\.json now, which has 1 run\.$/)
    dev.press(CTRL_C)
    expect(await dev.ended).toBe(0)
    const [run] = read(path).runs
    const base64 = (name: keyof typeof texts) => Buffer.from(texts[name] as string).toString('base64')
    expect(run.files).toEqual([
      { name: 'first/given/which/letter', file: 'first.txt', type: 'text/plain', base64: base64('first.txt') },
      { name: 'which/letter', file: 'second.md', type: 'text/markdown', base64: base64('second.md') },
      { name: 'which/photo', file: 'photo.jpg', type: 'image/jpeg', base64: base64('photo.jpg') },
    ])
    expect(run.output).toEqual({ first: '${first/given/which/letter.file}', second: '${which/letter.file}' })
    expect(JSON.stringify(run)).not.toContain('file-')
    for (const words of ['The lamp arrived broken.', 'It came late. ☎']) expect(JSON.stringify(finance.vendors.seen)).toContain(words)

    const seen = finance.vendors.seen.length
    const same = colleague('letters-of-a-colleague', folder)
    const replay = folders.start(same, ['--replay', path])
    const link = (await replay.line(LINK))[1]!
    await replay.line(/^INV-P: as in the recording, \d+ steps\.$/)
    await replay.line(/^Replayed 1 run: as in the recording\.$/)
    expect(finance.vendors.seen.length).toBe(seen)
    // the Console has the files of the replay too, with the same bytes
    const developer = await comeIn(link, 'developer@localhost')
    const [, photo] = /"photo":"(file-[\da-f-]+)"/.exec(replay.read())!
    expect((await developer.call('GET', `/files/${photo}`)).body).toMatchObject({ name: 'photo.jpg', type: 'image/jpeg', size: 6 })

    // another letter in the recording is another one for the model
    writeFileSync(path, JSON.stringify({ ...read(path), runs: [{ ...run, files: run.files.map((one: { name: string }) => (one.name === 'which/letter' ? { ...one, base64: base64('first.txt') } : one)) }] }))
    await stop(replay)
    const other = folders.start(same, ['--replay', path])
    await other.line(/^INV-P: not as in the recording\. At the step read, the model gets something else now: the input of the step\.$/)
    // one that the form does not take any more, says so
    change(join(same, 'workflows/post.yaml'), 'kind: file, required: true }', 'kind: file, required: true, types: [application/pdf] }')
    await other.line(/^INV-P which: the answer of the recording is not taken\. This question does not take such a file, only application\/pdf\.$/)
    await stop(other)
    // it starts the Runtime three times, here and in CI with every part of it on
  }, 120_000)

  test('files with which a run began: a test hands its texts in, somebody else a file in the Console, and the agents of the colleague read both (FIL-1)', async () => {
    const folder = finance.fill(join(folders.root, 'papers'))
    papers(folder)
    const path = join(folders.root, 'papers.json')
    const dev = folders.atTerminal(folder, ['--record', path])
    const link = (await dev.line(LINK))[1]!
    await dev.line(READY)
    await dev.line(IDLE)
    finance.reads('10.00')
    finance.reads('20.00')
    dev.type('run papers')
    await dev.line(/^INV-F is in .*papers\.json now, which has 1 run\.$/)
    // the same fields with another letter: another run of the recording, and not the newest one of the same
    const developer = await comeIn(link, 'developer@localhost')
    const send = async (name: string, text: string) => ((await developer.call('POST', `/files?name=${name}`, new TextEncoder().encode(text))).body as { id: string }).id
    finance.reads('30.00')
    finance.reads('40.00')
    const again = { invoiceId: 'INV-F', letter: await send('other.txt', 'The sofa came late.'), more: [await send('list.txt', '1 lamp')] }
    expect((await developer.call('POST', '/workflows/papers/runs', { input: again, trial: true })).status).toBe(201)
    await dev.line(/^INV-F is in .*papers\.json now, which has 2 runs\.$/)
    dev.press(CTRL_C)
    expect(await dev.ended).toBe(0)

    const { runs } = read(path)
    const list = { file: 'list.txt', type: 'text/plain', base64: Buffer.from('1 lamp').toString('base64') }
    const names = runs.map((run: { input: { letter: string } }) => /^\$\{(input\/letter@[0-9a-f]{16})\.file\}$/.exec(run.input.letter)![1])
    expect(names[0]).not.toBe(names[1])
    expect(runs[0].files).toEqual([
      { name: names[0], file: 'letter.md', type: 'text/markdown', base64: Buffer.from('# The lamp\n\nIt arrived broken. ☎').toString('base64') },
      { name: expect.stringMatching(/^input\/more\/0@[0-9a-f]{16}$/), ...list },
    ])
    expect(runs[1].files[0]).toEqual({ name: names[1], file: 'other.txt', type: 'text/plain', base64: Buffer.from('The sofa came late.').toString('base64') })
    expect(runs[0].output).toEqual({ inside: runs[0].input.letter, more: runs[0].input.more })
    expect(JSON.stringify(runs)).not.toContain('file-')
    for (const words of ['It arrived broken. ☎', 'The sofa came late.']) expect(JSON.stringify(finance.vendors.seen)).toContain(words)

    // each run takes its time from the recording, so that of its files is known
    runs[0].at = '2026-03-02T10:00:00.000Z'
    runs[1].at = '2026-03-04T10:00:00.000Z'
    writeFileSync(path, JSON.stringify({ ...read(path), runs }))
    const seen = finance.vendors.seen.length
    const same = colleague('papers-of-a-colleague', folder)
    const replay = folders.start(same, ['--replay', path])
    const there = (await replay.line(LINK))[1]!
    await replay.line(/^INV-F: as in the recording, \d+ steps\.$/)
    await replay.line(/^Replayed 2 runs: as in the recording\.$/)
    expect(finance.vendors.seen.length).toBe(seen)
    const colleagueInConsole = await comeIn(there, 'developer@localhost')
    const { body } = await colleagueInConsole.call('GET', '/runs?limit=50')
    expect((body as { runs: { workflow: string; createdAt: string }[] }).runs.filter(({ workflow }) => workflow === 'papers').map(({ createdAt }) => createdAt.slice(0, 10))).toEqual(['2026-03-04', '2026-03-02'])
    await stop(replay)

    // somebody put another letter into the recording: it is not that of the run any more. One that the package takes no more begins none
    const [first] = runs
    const swapped = { ...first, files: first.files.map((one: { name: string }) => (one.name === names[0] ? { ...one, base64: Buffer.from('Another letter.').toString('base64') } : one)) }
    writeFileSync(path, JSON.stringify({ ...read(path), runs: [swapped] }))
    const other = folders.start(same, ['--replay', path])
    await other.line(/^INV-F: not as in the recording\. It has no run with this input\.$/)
    change(join(same, 'workflows/papers.yaml'), 'letter: { type: string, format: file }', 'letter: { type: string, format: file, types: [application/pdf] }')
    await other.line(/^The recording does not fit\. Its run of the workflow papers cannot begin\. .*letter: By its content, this file is "text\/markdown"\. Only these are taken here: pdf\.$/)
    await stop(other)
  }, 90_000)

  test('an agent with helpers, one of which needs a yes, in a step that began once more', async () => {
    const folder = finance.fill(join(folders.root, 'team'))
    team(folder)
    const path = join(folders.root, 'team.json')
    const dev = folders.atTerminal(folder, ['--record', path])
    await dev.line(READY)
    await dev.line(IDLE)
    const [scout, clerk] = (['scout', 'clerk'] as const).map((name) => ({ kind: 'tool' as const, name, input: JSON.stringify({ invoiceId: 'INV-T', ...(name === 'clerk' && { amount: '900.00' }) }) }))
    const says = (answer: object) => ({ kind: 'text' as const, text: [JSON.stringify(answer)] })
    const looks = [{ kind: 'tool' as const, name: 'get-invoice', input: '{"invoiceId":"INV-T"}' }, says({ status: 'paid' })]
    finance.vendors.plan(scout!, ...looks, { kind: 'error', status: 400, message: 'made up' }, scout!, ...looks, scout!, ...looks, clerk!, { kind: 'tool', name: 'book-refund', input: '{"invoiceId":"INV-T","amount":"900.00"}' }, says({ booked: 'yes' }), says({ said: 'all of it' }))
    dev.type('run team')
    await dev.line(/^Colleague, yes or no\? $/)
    dev.type('yes')
    await dev.line(/^INV-T is in .*team\.json now, which has 1 run\.$/)
    dev.press(CTRL_C)
    expect(await dev.ended).toBe(0)
    const seen = finance.vendors.seen.length
    const replay = folders.start(colleague('team-colleague', folder), ['--replay', path])
    await replay.line(/^Replayed 1 run: /)
    // the agent, and four calls of a helper
    expect(replay.read()).toContain('INV-T: as in the recording, 5 steps.')
    expect(linesOf(dev.read(), 'INV-T').filter((line) => !/^INV-T \S+: Book a refund$/.test(line))).toEqual(linesOf(replay.read(), 'INV-T'))
    expect(finance.vendors.seen.length).toBe(seen)
    await stop(replay)
  }, 60_000)

  test('the time is that of the recording: a rule that is over by now holds as it did then', async () => {
    const folder = colleague('later', original)
    const old = join(folders.root, 'old.json')
    const file = read(recording)
    file.runs[0].at = '2026-03-02T10:00:00.000Z'
    file.runs[1].at = '2026-03-04T10:00:00.000Z'
    writeFileSync(old, JSON.stringify(file))
    change(join(folder, 'ontology/actions/book-refund.yaml'), 'valid: { from: 2026-01-01, until: null }', 'valid: { from: 2026-01-01, until: 2026-03-31 }')
    const dev = folders.start(folder, ['--replay', old])
    const link = (await dev.line(LINK))[1]!
    await dev.line(/^Replayed 2 runs: as in the recording\.$/)
    const { runs } = (await (await comeIn(link, 'developer@localhost')).call('GET', '/runs')).body
    expect(runs.map(({ createdAt }: { createdAt: string }) => createdAt.slice(0, 15))).toEqual(['2026-03-04T10:0', '2026-03-02T10:0'])
    await stop(dev)
  }, 60_000)
})

test('a workflow in a workflow, an event, a tool of the model, a card number and the ids of the run are all replayed', async () => {
  const folder = finance.fill(join(folders.root, 'wide'))
  widen(folder)
  change(join(folder, 'tests/small-refund.yaml'), 'letter: ', 'letter: My card is 4111 1111 1111 1111. ')
  const recording = join(folders.root, 'wide.json')
  finance.vendors.reset()
  finance.reads('120.00')
  finance.vendors.plan({ kind: 'tool', name: 'get-invoice', input: JSON.stringify({ invoiceId: 'INV-1' }) })
  finance.reads('120.00')
  const dev = folders.start(folder, ['--record', recording, '--run', 'small-refund'])
  const link = (await dev.line(LINK))[1]!
  await dev.line(/^INV-1 invoice: done/)
  await dev.line(/^INV-1 goods: waits for the event goods-back with the key INV-1, at the latest until \d{4}-\S+Z$/)
  const developer = await comeIn(link, 'developer@localhost')
  const came = () => developer.call('POST', '/events', { event: 'goods-back', key: 'INV-1', value: { place: 'Hall 3' } }, { 'idempotency-key': 'goods-1' })
  while ((await came()).body.heard === 0) await Bun.sleep(50)
  // the same one once more is no second event
  expect((await came()).body.heard).toBe(1)
  await dev.line(/^INV-1\/1 sure: waits for an answer of finance-lead: /)
  const [entry] = (await developer.call('GET', '/inbox')).body.entries
  expect((await developer.call('POST', `/questions/${entry.id}/answer`, { answer: { note: 'It is' } })).body.outcome).toBe('taken')
  await dev.line(/^INV-1 is in .*wide\.json now, which has 1 run\.$/)
  await stop(dev)

  const text = readFileSync(recording, 'utf8')
  const [run] = read(recording).runs
  expect(run.calls.filter(({ step }: { step: string }) => step === 'once-more/look-again/read-again').map(({ kind }: { kind: string }) => kind)).toEqual(['cost', 'model', 'read', 'cost', 'model'])
  expect(run.events).toEqual([{ event: 'goods-back', key: 'INV-1', value: { place: 'Hall 3' } }])
  expect(run.people).toEqual([{ step: 'once-more/look-again/sure', about: 'question', by: 'developer@localhost', answer: { note: 'It is' } }])
  // what the run began with is there as it came
  expect(run.input.letter).toContain('4111 1111 1111 1111')
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/)

  const calls = finance.calls
  const again = folders.start(colleague('wide-too', folder), ['--replay', recording])
  await again.line(/^Replayed 1 run: as in the recording\.$/)
  // each run has its own ids, its own time and its own letters for what is hidden
  const alike = (text: string) => linesOf(text, 'INV-1').map((line) => line.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'an id').replace(/begun [^:]+:\d\d:[\d.]+Z/, 'begun').replace(/\[card 1 [a-z]{5}\]/, 'a card'))
  expect(alike(again.read())).toEqual(alike(dev.read()))
  expect(again.read()).not.toContain('4111 1111')
  expect(finance.calls).toBe(calls)
  await stop(again)
}, 60_000)

test('one run starts the same workflow several times, also inside another one: each gets the answer that was given to it, also after a new start of the Runtime', async () => {
  const folder = finance.fill(join(folders.root, 'pairs'))
  pairs(folder)
  const recording = join(folders.root, 'pairs.json')
  const dev = folders.start(folder, ['--record', recording])
  const developer = await comeIn((await dev.line(LINK))[1]!, 'developer@localhost')
  await dev.line(READY)
  expect((await developer.call('POST', '/workflows/all-pairs/runs', { input: { ids: ['A', 'B', 'C'] } })).status).toBe(201)
  /** What waits for somebody, by the question. */
  const asked = async (count: number): Promise<Map<string, string>> => {
    for (;;) {
      const { entries } = (await developer.call('GET', '/inbox')).body
      if (entries.length !== count) await Bun.sleep(50)
      else return new Map(await Promise.all(entries.map(async ({ id }: { id: string }) => [(await developer.call('GET', `/questions/${id}`)).body.text, id])))
    }
  }
  const answer = async (questions: Map<string, string>, about: string) =>
    expect((await developer.call('POST', `/questions/${questions.get(`${about}?`)}/answer`, { answer: { note: `about ${about}` } })).body.outcome).toBe('taken')
  const questions = await asked(6)
  await answer(questions, 'C-right')
  change(join(folder, '.nexgile-dev.yaml'), 'input: "1.00"', 'input: "2.00"')
  await dev.line(/^The Runtime is back, after /)
  for (const about of ['A-right', 'C-left', 'B-left', 'A-left', 'B-right']) await answer(questions, about)
  await answer(await asked(1), 'INV-L')
  await dev.line(/ is in .*pairs\.json now, which has 1 run\.$/)
  await stop(dev)

  const [run] = read(recording).runs
  const inner = Object.fromEntries([...['A', 'B', 'C'].flatMap((id, at) => ['left', 'right'].map((side) => [`pair/${at + 1}/a-pair/${side}/one-invoice`, `${id}-${side}`])), ['last/one-invoice', 'INV-L']])
  expect(Object.fromEntries(run.people.map(({ step, answer: { note } }: { step: string; answer: { note: string } }) => [step, note]))).toEqual(Object.fromEntries(Object.entries(inner).map(([name, id]) => [`${name}/sure`, `about ${id}`])))
  // the last step of the outer run asks for the id of an inner one
  expect(run.calls.map(({ step, asked: { input } }: { step: string; asked: { input: { invoiceId: string } } }) => `${step} ${input.invoiceId}`).toSorted()).toEqual([...Object.keys(inner).flatMap((name) => [`${name}/look \${${name}.id}`, `${name}/when \${${name}.startedAt}`]), 'look ${last/one-invoice.id}'].toSorted())
  expect(readFileSync(recording, 'utf8')).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[78][0-9a-f]{3}-/)

  const again = folders.start(colleague('pairs-too', folder), ['--replay', recording])
  await again.line(/: as in the recording, \d+ steps\.$/)
  await again.line(/^Replayed 1 run: as in the recording\.$/)
  await stop(again)
  // it starts the Runtime three times
}, 120_000)

test('a run that somebody has ended is not recorded, because nobody ends it in the replay', async () => {
  const folder = finance.fill(join(folders.root, 'ended'))
  const recording = join(folders.root, 'ended.json')
  finance.vendors.reset()
  const dev = folders.start(folder, ['--record', recording])
  const developer = await comeIn((await dev.line(LINK))[1]!, 'developer@localhost')
  await dev.line(READY)
  const begin = async (invoiceId: string, amount: string): Promise<string> => {
    finance.reads(amount)
    return (await developer.call('POST', '/workflows/refund/runs', { input: { invoiceId, letter: 'Late.' } })).body.runId
  }
  await begin('INV-1', '120.00')
  await dev.line(/^INV-1 is in .*ended\.json now, which has 1 run\.$/)
  const id = await begin('INV-2', '900.00')
  await dev.line(/^INV-2 book: waits for a yes /)
  expect((await developer.call('POST', '/stops', { covers: 'run', id, form: 'end', reason: 'A mistake' })).status).toBe(201)
  await dev.line(/^INV-2 was ended by a person, so it is not in .*ended\.json\.$/)
  await stop(dev)
  expect(dev.read()).not.toContain('INV-2 has not ended')
  expect(read(recording).runs.map(({ input }: { input: { invoiceId: string } }) => input.invoiceId)).toEqual(['INV-1'])
}, 60_000)

test('what cannot be a recording is said before anything starts', async () => {
  const folder = finance.fill(join(folders.root, 'wrong'))
  const other = join(folders.root, 'other.json')
  writeFileSync(other, '{ "format": "something" }')
  const newer = join(folders.root, 'newer.json')
  writeFileSync(newer, '{ "format": "nexgile.recording/v2" }')
  const calls: Array<[string[], RegExp]> = [
    [['--record', join(folder, 'runs.json')], /would become a file of the package/],
    [['--record', other], /other\.json is there and is no recording\. Take another name: nothing is written over it\./],
    [['--record', join(folders.root, 'nowhere/runs.json')], /There is no folder nowhere for the recording\./],
    [['--record', 'a.json', '--replay', 'a.json'], /Take one of the two\./],
    [['--replay', 'a.json'], /There is no file a\.json\. "nexgile-agents dev --record a\.json" makes it\./],
    [['--replay', other], /other\.json is no recording that this version can read, at /],
    [['--replay', newer], /newer\.json was written by a newer version of this command line/],
    [['--replay', newer, '--run', 'small-refund'], /--run does not go together with --replay/],
    [['--replay', newer, '--forget'], /--forget only deletes/],
  ]
  for (const [options, message] of calls) {
    const { exit, error } = await folders.call(['dev', folder, ...options])
    expect({ options, exit, error }).toEqual({ options, exit: 2, error: expect.stringMatching(message) })
  }
  expect(readFileSync(other, 'utf8')).toBe('{ "format": "something" }')
  expect(existsSync(join(folder, '.nexgile'))).toBe(false)
}, 60_000)

test('what runs before the recording had kept stands in it, and a colleague who has kept nothing sees the same', async () => {
  const folder = join(folders.root, 'kept')
  cpSync(join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/letters'), folder, { recursive: true })
  writeFileSync(join(folder, '.nexgile-dev.yaml'), 'features: [memory]\n')
  // what the run finds when it begins, beside what its steps look up
  change(join(folder, 'workflows/letters-of-a-day.yaml'), '  twice: ${steps.found.output.twice}', '  twice: ${steps.found.output.twice}\n  last_time: ${kept.last-letter}')
  const letter = (number: number, customer: string, print: string) => ({ number, customer, print })
  const work = async (options: string[], letters: object[], done: RegExp) => {
    const dev = folders.start(folder, options)
    const developer = await comeIn((await dev.line(LINK))[1]!, 'developer@localhost')
    await dev.line(READY)
    expect((await developer.call('POST', '/workflows/letters-of-a-day/runs', { input: { letters } })).status).toBe(201)
    await dev.line(done)
    await stop(dev)
  }
  await work([], [letter(107, 'C-1', 'paper-a')], /: done, after .*taken/)
  const recording = join(folders.root, 'kept.json')
  await work(['--record', recording], [letter(107, 'C-1', 'paper-0'), letter(108, 'C-1', 'paper-b'), letter(109, 'C-2', 'paper-a'), letter(110, 'C-2', 'paper-c')], / is in .*kept\.json now, which has 1 run\.$/)

  const [run] = read(recording).runs
  expect(run.output).toEqual({ taken: 3, twice: 1, last_time: 107 })
  expect(run.calls.filter(({ kind, step }: { kind: string; step: string }) => kind === 'kept' && step === '@kept')).toMatchObject([{ asked: { connection: 'letters-of-a-day', operation: { does: 'find' } }, answer: { found: ['last-letter'], values: { 'last-letter': 107 } } }])
  // the count of the customer who had written before goes on in the inner run
  expect(run.calls.filter(({ asked: { operation } }: { asked: { operation: object } }) => (operation as { name?: string }).name === 'letters-of-customer').map(({ asked, answer }: any) => [asked.input.key, answer.output.value]).toSorted()).toEqual([['C-1', 2], ['C-2', 1]])

  const replayed = colleague('kept-too', folder)
  const again = folders.start(replayed, ['--replay', recording])
  await again.line(/^Replayed 1 run: as in the recording\.$/)
  // a step that keeps something else now finds no answer, and says so
  change(join(replayed, 'workflows/letters-of-a-day.yaml'), 'last: \'max(pick(', 'last: \'1 + max(pick(')
  expect((await again.line(/not as in the recording\. (.*)$/))[1]).toMatchInlineSnapshot(`"At the step keep-last, the call has another input now: value is 111 and was 110."`)
  await stop(again)
}, 60_000)
