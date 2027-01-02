/**
 * The folder of a skill in the hands of an agent (LIB-2): its text, its files by their paths, and its programs, which run as programs of this
 * machine in place of the sealed boxes (infra/tests/agent-box.test.ts has the real ones). The package is `claims` of the format.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage, wordsOf } from '@nexgile/agent-spec/files'
import { toldTo } from '@nexgile/agent-spec/judges'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { ProcessBoxes } from '../../box/testing/without-box.ts'
import { CodeDesk } from '../../code/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, type ContentPolicy } from '../../content-checks/index.ts'
import type { BoxCall, BoxEnd, JsonObject, RunEvent } from '../../contracts/index.ts'
import type { Store } from '../../store/index.ts'
import { type AgentStepRequest, agentRequests, runAgentStep } from '../index.ts'
import { buildInstructions } from '../prompt.ts'
import { programInput, readSkill, starts, type StepSkill } from '../skills.ts'
import { calls, type Kept, KeptRecord, nothingKept, PlayedModel, PlayedStops, ProcessStopped, says, services, TestContext, withLostCalls } from './support.ts'

const ANSWER = '{"letter":"Dear customer","answer_by":"2027-01-18"}'
const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/claims')
const read = readPackage(new Map((readdirSync(FOLDER, { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).map((path) => [path.slice(FOLDER.length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))])))
if (!read.ok) throw new Error(JSON.stringify(read.problems))
const claims = (change: (pkg: AgentPackage) => void = () => undefined): AgentPackage => {
  const pkg = structuredClone(read.package.model)
  change(pkg)
  return pkg
}
const requestOf = (pkg: AgentPackage): AgentStepRequest => agentRequests({ dollarsFor: () => '1.10' }).requestFor({
  pkg, agentId: 'claim-writer', key: 'write', scope: { areaId: 'service', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256:made-up' }, workflowId: 'claim', forPerson: null,
  input: { received: '2027-01-04', claim: 'The pump is broken.' }, observationIds: [], startedAt: '2027-01-04T09:00:00Z',
})

interface Options { pkg?: AgentPackage; isOn?: boolean; content?: ContentPolicy; hasBoxes?: boolean; boxes?: ProcessBoxes; stops?: PlayedStops }
/** The agent calls these tools, one after the other, and then answers. */
async function played(asked: Array<[string, JsonObject]>, { pkg = claims(), isOn = true, content = DEFAULT_CONTENT_POLICY, hasBoxes = true, boxes = new ProcessBoxes(), stops = new PlayedStops() }: Options = {}) {
  const model = new PlayedModel([...asked.map((one) => says('', calls(one))), says(ANSWER)])
  const record = new KeptRecord()
  const values = new MemoryHiddenValues()
  const checks = createContentChecks({ values, policyOf: () => content })
  const code = new CodeDesk({ store: { inArea: async () => ({ isOn }) } as unknown as Store, clock: { now: () => new Date() }, record, content: checks, stops, boxes, isHere: () => true })
  const ctx = new TestContext(nothingKept())
  const result = await runAgentStep(requestOf(pkg), services(model, undefined, { ctx, record, content: checks, stops, ...(hasBoxes && { code }) }))
  const told = result.messages.filter((message) => message.role === 'tool')
  const events = (type: RunEvent['type']) => [...record.events.values()].filter((event) => event.type === type)
  return { result, model, told, record, boxes, events }
}
/** Says what stands behind the name of the program, always in the same time. */
class MadeUpProgram extends ProcessBoxes {
  override run = async (call: BoxCall): Promise<BoxEnd> => ({ kind: 'ended', code: 0, signal: null, output: call.program.slice(-14), errors: '', files: [], times: { waitedMs: 0, startMs: 0, tookMs: 5 } })
}
const text = async (...of: Parameters<typeof played>) => (await played(...of)).told.at(-1)!

describe('what the model is offered', () => {
  test('both tools, with the names of the skills and of those that have programs', async () => {
    const { model } = await played([])
    const offered = model.requests[0]!.tools
    expect(offered.map(({ name }) => name)).toEqual(['read-skill', 'run-skill-program'])
    expect(offered[0]).toMatchObject({ description: 'Gives the whole text of one piece of know-how, or one of its files. It changes nothing.', input: { properties: { name: { enum: ['claim-letters', 'house-style'] }, file: { type: 'string' }, from_line: { minimum: 1 } }, required: ['name'] } })
    expect(offered[1]!.input).toMatchObject({ properties: { name: { enum: ['claim-letters'] } }, required: ['name', 'program'] })
    const { instructions } = model.requests[0]!
    expect(instructions).toContain('- claim-letters: How we answer a claim')
    expect(instructions).toContain('use the tool "run-skill-program", and never guess')
    // the files and the programs are for later: in the instructions stands no word of them
    for (const word of ['answer_by.py', 'tone.md', 'Letters for claims']) expect(instructions).not.toContain(word)
  })

  test('a package whose skills are texts gives the same words as before there were files', () => {
    const pkg = claims((all) => { all.skillFiles = {} })
    const { agent, ...request } = requestOf(pkg)
    const { text: words } = buildInstructions({ ...agent, ...request, skillTool: 'read-skill', programTool: null })
    expect(words).toContain('# Know-how\n\nThe tool "read-skill" gives you the whole text. Read it before you do what it is about:\n\n- claim-letters: ')
    expect(words).not.toContain('run-skill-program')
    expect(words).not.toContain('never guess')
    expect(agent.skills.map(({ files }) => files)).toEqual([[], []])
    expect(programInput(agent.skills)).toBeNull()
  })

  test('without a program there is no tool for one, and files that no box can run are none', async () => {
    const { model } = await played([], { pkg: claims((all) => {
      all.skillFiles = { 'claim-letters/scripts/run.sh': 'echo 1\n', 'claim-letters/tools/a.py': 'print(1)\n', 'claim-letters/scripts/b.py': wordsOf(new Uint8Array([0, 1, 2])) }
    }) })
    expect(model.requests[0]!.tools.map(({ name }) => name)).toEqual(['read-skill'])
  })
})

describe('reading', () => {
  test('the text, with the list of its files', async () => {
    const told = await text([['read-skill', { name: 'claim-letters' }]])
    expect(told).toMatchObject({ isError: false })
    expect(told.text).toStartWith('# Letters for claims')
    expect(told.text).toEndWith(`Its files, which this tool gives you by their path in "file":

- assets/paper.png (77 bytes, no text)
- references/answers.csv (141 bytes)
- references/tone.md (205 bytes)
- scripts/answer_by.py (179 bytes, a program in Python that "run-skill-program" can start)`)
    // one without files is its text and nothing else
    expect((await text([['read-skill', { name: 'house-style' }]])).text).toBe(claims().skills['house-style']!.body)
  })

  test('a file by its path, also as a text writes it', async () => {
    const own = claims().skillFiles
    for (const file of ['references/tone.md', './references/tone.md']) expect(await text([['read-skill', { name: 'claim-letters', file }]])).toMatchObject({ isError: false, text: own['claim-letters/references/tone.md']! })
    expect((await text([['read-skill', { name: 'claim-letters', file: 'scripts/answer_by.py' }]])).text).toBe(own['claim-letters/scripts/answer_by.py']!)
    expect((await text([['read-skill', { name: 'claim-letters', file: 'SKILL.md' }]])).text).toStartWith('# Letters for claims')
  })

  test('nothing beside its own files, and a picture is no text', async () => {
    for (const file of ['../house-style/SKILL.md', '/etc/passwd', 'references', 'References/Tone.md', '__proto__']) {
      expect(await text([['read-skill', { name: 'claim-letters', file }]])).toMatchObject({ isError: true, text: expect.stringContaining('has no file') })
    }
    expect(await text([['read-skill', { name: 'claim-letters', file: 'assets/paper.png' }]])).toMatchObject({ isError: true, text: expect.stringContaining('is no text') })
    expect(await text([['read-skill', { name: 'letters' }]])).toMatchObject({ isError: true })
  })

  test('a long file comes in pieces of whole lines, and every line once', () => {
    const lines = Array.from({ length: 6_000 }, (_, at) => `line ${at + 1} of the list`)
    const skill = { name: 's', description: 'd', body: 'b', files: [{ path: 'long.txt', content: lines.join('\n') }, { path: 'one.txt', content: 'x'.repeat(100_000) }] } as StepSkill
    const seen: string[] = []
    for (let from = 1; from <= lines.length; ) {
      const told = readSkill([skill], { name: 's', file: 'long.txt', from_line: from }, null) as { text: string }
      expect(told.text.length).toBeLessThan(41_000)
      const shown = told.text.split('\n').filter((line) => line.startsWith('line '))
      seen.push(...shown)
      from += shown.length
      expect(told.text.includes(`Go on with "from_line": ${from}.`)).toBe(from <= lines.length)
    }
    expect(seen).toEqual(lines)
    expect(readSkill([skill], { name: 's', file: 'long.txt', from_line: 6_001 }, null)).toMatchObject({ text: '[The file has 6000 lines.]' })
    const one = readSkill([skill], { name: 's', file: 'one.txt' }, null) as { text: string }
    expect([one.text.length < 41_000, one.text.includes('60000 of 100000 characters are left out')]).toEqual([true, true])
  })
})

describe('a program of a skill', () => {
  const run = (more: JsonObject = {}): [string, JsonObject] => ['run-skill-program', { name: 'claim-letters', program: 'scripts/answer_by.py', arguments: ['2027-01-04'], ...more }]

  test('runs with its files beside it, and the record has it like every other program', async () => {
    const { told: [told], boxes, events } = await played([run()])
    expect(told).toMatchObject({ isError: false, text: expect.stringMatching(/^<data-\w+ source="program claim-letters\/scripts\/answer_by.py">\n2027-01-18\n<\/data-\w+>$/) })
    expect(boxes.seen[0]).toMatchObject({ language: 'python', writtenBy: 'people', sites: [] })
    expect(boxes.seen[0]!.files.map(({ name }) => name)).toEqual(['assets/paper.png', 'references/answers.csv', 'references/tone.md', 'scripts/answer_by.py'])
    expect(events('code.asked')).toEqual([expect.objectContaining({ step: 'write', writtenBy: 'people', program: 'import os, sys\nos.execv(sys.executable, [sys.executable, *["scripts/answer_by.py","2027-01-04"]])\n' })])
    expect(events('code.ended')).toEqual([expect.objectContaining({ result: 'done', output: '2027-01-18\n' })])
  })

  const withPrograms = (programs: Record<string, string>) => claims((all) => { for (const [path, content] of Object.entries(programs)) all.skillFiles[`claim-letters/${path}`] = content })

  test('gets what stands behind its name, its standard input and files, in Python and in JavaScript', async () => {
    const pkg = withPrograms({
      'scripts/words.py': 'import sys, words_of\nprint(sys.argv[1:], repr(sys.stdin.read()), open("data/orders.csv").read(), words_of.TONE, __name__)\n',
      'scripts/words_of.py': 'TONE = open("references/tone.md").read()[:3]\n',
      'scripts/words.mjs': "import { readFileSync } from 'node:fs'\nimport { two } from './two.mjs'\nconsole.log(JSON.stringify([process.argv.slice(2), readFileSync(0, 'utf8'), readFileSync('data/orders.csv', 'utf8'), two]))\n",
      'scripts/two.mjs': 'export const two = 2\n',
      'scripts/old.js': "const { basename } = require('node:path')\nconsole.log(basename(__filename), require.main === module)\n",
    })
    const args = ['--day', "it's \"5 o'clock\" \\n $HOME `id`", 'ü 🌍', '']
    const more = { arguments: args, input: 'first\nsecond', files: [{ name: 'data/orders.csv', text: 'a;1' }] }
    const python = await text([run({ ...more, program: 'scripts/words.py' })], { pkg })
    const tone = pkg.skillFiles['claim-letters/references/tone.md']!.slice(0, 3)
    expect(python.text).toContain(`['--day', 'it\\'s "5 o\\'clock" \\\\n $HOME \`id\`', 'ü 🌍', ''] 'first\\nsecond' a;1 ${tone} __main__`)
    const javascript = await text([run({ ...more, program: 'scripts/words.mjs' })], { pkg })
    expect(javascript.text).toContain(JSON.stringify([args, 'first\nsecond', 'a;1', 2]))
    expect((await text([run({ program: 'scripts/old.js', arguments: [] })], { pkg })).text).toContain('old.js true')
  })

  test('that wants to read without an input gets none, and does not wait', async () => {
    const pkg = withPrograms({ 'scripts/reads.py': 'import sys\nprint([sys.stdin.read()])\n', 'scripts/reads.js': "console.log([require('node:fs').readFileSync(0, 'utf8')])\n" })
    expect((await text([run({ program: 'scripts/reads.py' })], { pkg })).text).toContain("['']")
    expect((await text([run({ program: 'scripts/reads.js' })], { pkg })).text).toContain("[ '' ]")
  })

  test('an error says where in the program, with its own words as data', async () => {
    const wrong = await text([run({ arguments: ['tomorrow'] })])
    expect(wrong.isError).toBe(true)
    expect(wrong.text).toStartWith('The program "scripts/answer_by.py" ended with an error (1, line 5). It said:\n<data-')
    expect(wrong.text).toContain('Invalid isoformat string')
    const pkg = withPrograms({ 'scripts/fails.mjs': 'process.exit(3)\n', 'scripts/silent.py': '\n' })
    expect((await text([run({ program: 'scripts/fails.mjs' })], { pkg })).text).toBe('The program "scripts/fails.mjs" ended with an error (3).')
    expect((await text([run({ program: 'scripts/silent.py' })], { pkg })).text).toBe('The program "scripts/silent.py" ended without an error and printed nothing.')
  })

  test('what it writes: a text is shown, everything else is named, and what was there before is not', async () => {
    const pkg = withPrograms({ 'scripts/writes.py': 'open("out.csv", "w").write("a;1\\n")\nopen("chart.png", "wb").write(bytes([0, 1, 2]))\nopen("references/tone.md", "a").write("!")\nimport sys\nprint("done")\nprint("two rows", file=sys.stderr)\n' })
    const { text: said } = await text([run({ program: 'scripts/writes.py', input: 'x' })], { pkg })
    expect(said).toContain('done\n\nWhat it said beside its result:\ntwo rows\n\nFiles that it wrote. They are gone now:\n- chart.png (3 bytes)\n- out.csv:\na;1\n- references/tone.md:')
    expect(said).not.toContain('.standard-input')
  })

  test('a text of the model never becomes a program or a file of the skill', async () => {
    for (const name of ['scripts/answer_by.py', 'scripts/new.txt', 'json.py', 'a/os.PY', 'x.js', 'package.json', 'references/tone.md', 'References/Tone.md', 'references', 'references/tone.md/x.txt', '../a.txt', '/a.txt', 'a//b.txt', '.standard-input', '.env', 'a\\b.txt', '']) {
      const { told: [told], boxes } = await played([run({ files: [{ name, text: 'x' }] })])
      expect([name, told!.isError, told!.text.includes('cannot be made'), boxes.seen.length]).toEqual([name, true, true, 0])
    }
    expect(await text([run({ files: [{ name: 'a.txt', text: 'x' }, { name: 'A.txt', text: 'y' }] })])).toMatchObject({ isError: true, text: 'The file "A.txt" stands twice in "files".' })
  })

  test('a program that is none is refused with the names of those that are', async () => {
    for (const program of ['scripts/other.py', 'references/tone.md', '../../a.py', '__proto__']) {
      expect(await text([run({ program })])).toMatchObject({ isError: true, text: expect.stringContaining('It has: scripts/answer_by.py.') })
    }
    expect(await text([['run-skill-program', { name: 'house-style', program: 'scripts/answer_by.py' }]])).toMatchObject({ isError: true })
    const wrongs: JsonObject[] = [{ arguments: '2027-01-04' }, { arguments: [5] }, { input: 5 }, { files: [{ name: 'a' }] }, { shell: true }]
    for (const wrong of wrongs) expect(await text([run(wrong)])).toMatchObject({ isError: true, text: expect.stringContaining('The input does not fit') })
  })
})

describe('where no program may run', () => {
  const asked: Array<[string, JsonObject]> = [['run-skill-program', { name: 'claim-letters', program: 'scripts/answer_by.py', arguments: ['2027-01-04'] }]]

  test('it can be read, and the agent hears why it did not run', async () => {
    for (const [options, why, isInRecord] of [[{ isOn: false }, 'No administrator of this area has allowed that code runs here.', true], [{ hasBoxes: false }, 'There is no sealed box on this server', false]] as const) {
      const { told: [told], boxes, events } = await played(asked, options)
      expect(told!.isError).toBe(true)
      expect(told!.text).toStartWith(`The program "scripts/answer_by.py" did not run. ${why}`)
      expect(told!.text).toContain('Do not guess what it would have given')
      expect(boxes.seen).toEqual([])
      expect(events('code.ended').length).toBe(isInRecord ? 1 : 0)
    }
    expect((await text([['read-skill', { name: 'claim-letters', file: 'scripts/answer_by.py' }]], { isOn: false })).text).toContain('timedelta')
  })

  test('each end of a box is said, and only what is over the limit counts as such', async () => {
    const boxes = new ProcessBoxes()
    const times = { waitedMs: 0, startMs: 0, tookMs: 60_000 }
    const end = async (...ends: BoxEnd[]) => { boxes.ends.push(...ends); return text(asked, { boxes }) }
    expect(await end({ kind: 'broke_off', limit: 'time', output: 'half', errors: '', times })).toMatchObject({ isError: true, text: expect.stringMatching(/^The program "scripts\/answer_by.py" was broken off: it took longer than 60 seconds\. It said:\n<data-.*>\nhalf\n/) })
    const lost: BoxEnd = { kind: 'lost', message: 'gone', times }
    expect((await end(lost, lost, lost)).text).toContain('did not run. The box broke 3 times')
    expect((await end({ kind: 'refused', code: 'too_large', message: 'The files are too large.' })).text).toContain('did not run. The files are too large.')
  })

  test('the stops of the area are asked before it, as before an action', async () => {
    const stops = new PlayedStops()
    await played(asked, { stops })
    expect(stops.asked.filter(({ step }) => step === 'write/tool-1')).toEqual([{ question: { areaId: 'service', runId: 'run-1', workflowId: 'claim', agentId: 'claim-writer' }, step: 'write/tool-1', again: false }])
  })
})

describe('what the area hides', () => {
  const IBAN = 'DE89370400440532013000'

  test('the program works with the true value, and the model and the record see its sign', async () => {
    const pkg = claims((all) => { all.skillFiles['claim-letters/scripts/check.py'] = 'import sys\nprint(sys.argv[1], len(sys.argv[1]), sys.stdin.read()[-4:])\nopen("x.csv", "w").write(sys.argv[1])\n' })
    const pays = { ...requestOf(pkg), input: { received: '2027-01-04', claim: `Pay it to ${IBAN}.` } }
    const model = new PlayedModel([says('', calls(['read-skill', { name: 'house-style' }])), says(ANSWER)])
    const checks = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY })
    // first the sign, as the model gets it
    await runAgentStep(pays, services(model, undefined, { content: checks }))
    const sign = /\[iban[^\]]*\]/i.exec(JSON.stringify(model.requests[0]!.messages))![0]
    const record = new KeptRecord()
    const boxes = new ProcessBoxes()
    const code = new CodeDesk({ store: { inArea: async () => ({ isOn: true }) } as unknown as Store, clock: { now: () => new Date() }, record, content: checks, stops: new PlayedStops(), boxes, isHere: () => true })
    const second = new PlayedModel([says('', calls(['run-skill-program', { name: 'claim-letters', program: 'scripts/check.py', arguments: [sign], input: `to ${sign}` }])), says(ANSWER)])
    const result = await runAgentStep(pays, services(second, undefined, { content: checks, record, code }))
    const told = result.messages.find(({ role }) => role === 'tool')!
    expect(told.text).toContain(`${sign} 22 3000`)
    expect(told.text).toContain(`- x.csv:\n${sign}`)
    expect(boxes.seen[0]!.program).toContain(IBAN)
    // what the person wrote is theirs; what goes to the model and what is written down has the sign
    expect(JSON.stringify([told, second.requests, [...record.events.values()]])).not.toContain(IBAN)
  })
})

test('a judge reads what the agent could read: its text and its notes, and of a long file that it is there', () => {
  const pkg = claims((all) => { all.skillFiles['claim-letters/references/z.md'] = 'x'.repeat(50_000) })
  const told = toldTo(pkg, ['claim-writer'])
  expect(told).toContain('## claim-letters\n# Letters for claims')
  expect(told).toContain(`### references/tone.md\n${pkg.skillFiles['claim-letters/references/tone.md']!.trim()}`)
  expect(told).toContain('### references/z.md\n(This file is left out here, because it is long.)')
  for (const none of ['### scripts', '### assets']) expect(told).not.toContain(none)
})

test('reading, running a program and an answer give the same after a stop at every step, and the record has each thing once', async () => {
  const script = () => new PlayedModel([
    says('', calls(['read-skill', { name: 'claim-letters' }], ['run-skill-program', { name: 'claim-letters', program: 'scripts/answer_by.py', arguments: ['2027-01-04'] }])),
    says('', calls(['run-skill-program', { name: 'claim-letters', program: 'scripts/answer_by.py', arguments: ['2027-02-01'] }])),
    says(ANSWER),
  ])
  const life = (kept: Kept, record: KeptRecord, model: PlayedModel, stop?: { after: number; result: 'kept' | 'lost' }) => {
    const content = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY })
    const stops = new PlayedStops()
    const boxes = new MadeUpProgram()
    const code = new CodeDesk({ store: { inArea: async () => ({ isOn: true }) } as unknown as Store, clock: { now: () => new Date() }, record, content, stops, boxes, isHere: () => true })
    const ctx = new TestContext(kept, stop)
    return { ctx, run: () => runAgentStep(requestOf(claims()), services(model, undefined, { ctx, record, content, stops, code })) }
  }
  const [whole, record] = [nothingKept(), new KeptRecord()]
  const expected = await life(whole, record, script()).run()
  expect(expected).toMatchObject({ kind: 'done', use: { toolCalls: 3 } })
  // three calls of the model with their events, and for each program that it is asked, that it ran and that it ended
  expect([whole.steps.size, record.types().filter((type) => type.startsWith('code.')).sort()]).toEqual([3 * 2 + 2 * 3, ['code.asked', 'code.asked', 'code.ended', 'code.ended']])
  for (const result of ['kept', 'lost'] as const) {
    for (let after = 1; after <= whole.steps.size; after++) {
      const [kept, again, model] = [nothingKept(), new KeptRecord(), script()]
      await life(kept, again, model, { after, result }).run().then(() => undefined, (error) => { if (!(error instanceof ProcessStopped)) throw error })
      const done = await life(kept, again, model).run()
      expect({ ...done, use: null }).toEqual({ ...expected, ...withLostCalls(expected, model.requests.length - 3), use: null })
      expect([...again.events].sort()).toEqual([...record.events].sort())
    }
  }
})

test('the lines that start a program are the same in every run', () => {
  expect(starts('python', ['a.py', '\u2028"\\'], true)).toBe('import os, sys\nos.dup2(os.open(".standard-input", os.O_RDONLY), 0)\nos.remove(".standard-input")\nos.execv(sys.executable, [sys.executable, *["a.py","\u2028\\"\\\\"]])\n')
  expect(starts('javascript', ['a.js'], false)).toContain('[...process.execArgv, ...["a.js"]], { stdio: [input, \'inherit\', \'inherit\'] }')
})
