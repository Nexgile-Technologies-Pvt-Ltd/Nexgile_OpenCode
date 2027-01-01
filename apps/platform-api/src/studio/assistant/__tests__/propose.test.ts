import { afterAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkPackage } from '@nexgile/agent-spec/check'
import { valueOfFile } from '@nexgile/agent-spec/files'
import { STUDIO_ASSISTANT_LIMITS as L, StudioFinding } from '@nexgile/platform-client'
import { createPackageReading, READ_AT_ONCE } from '../../reading/index.ts'
import { createPackageProcesses } from '../../reading/pool.ts'
import type { Texts } from '../../reading/tasks.ts'
import { layOver, propose, type Changes, type ProposeTask } from '../propose.ts'

const folder = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1')
const texts = (name: string): Texts =>
  readdirSync(join(folder, name), { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile())
    .map((item): [string, string] => [join(item.parentPath, item.name).slice(join(folder, name).length + 1).replaceAll('\\', '/'), readFileSync(join(item.parentPath, item.name), 'utf8')])
    .sort(([a], [b]) => (a < b ? -1 : 1))

const REFUND = texts('refund')
const ACTION = 'ontology/actions/book-refund.yaml'
const RULE = 'ontology/rules/refund-allowed.yaml'
const WORKFLOW = 'workflows/refund.yaml'
const fileOf = (files: Texts, path: string) => new Map(files).get(path)!
const said = (content: string | null | undefined, path: string) => valueOfFile(path, new TextEncoder().encode(content!)) as Record<string, any>
/** The refund package with one text of one file different. */
const change = (path: string, from: string | RegExp, to: string): Changes => {
  const [before, after] = [fileOf(REFUND, path), fileOf(REFUND, path).replace(from, to)]
  expect(after).not.toBe(before)
  return [[path, after]]
}
const over = (changes: Changes, draft: Changes = [], files = REFUND) => propose({ package: files, draft, changes })

describe('what the organisation has not switched on', () => {
  const reader = 'agents/letter-reader.yaml'
  const chat = change(reader, /^tools:/m, 'temperature: "0.2"\nchat: { open_to: [role:sales-person] }\ntools:')
  const rank: Changes = [['workflows/sort.yaml', 'id: sort\ntitle: Sort\nsteps:\n  - { id: a, title: A, kind: rank, model: main, items: "${input.list}", by: "What is urgent" }\n']]
  const judge: Changes = [['judges/polite.yaml', 'id: polite\ntitle: Polite\nready: polite\n']]
  const as = (on: ProposeTask['on'], changes: Changes, files = REFUND, draft: Changes = []) => propose({ package: files, draft, changes, on })

  test('is not taken, and the refusal names it', () => {
    expect(as([], chat)).toMatchObject({ draft: [], refused: [{ file: reader, message: 'This organisation cannot use these parts of the format yet: "temperature", "chat". Write the file without them, and tell the person what they cannot have yet.' }] })
    expect(as(['cht'], chat).refused).toMatchObject([{ message: expect.stringContaining('yet: "temperature". Write') }])
    expect(as([], rank).refused).toMatchObject([{ message: expect.stringContaining('yet: "kind: rank". Write') }])
    expect(as([], judge).refused).toMatchObject([{ message: expect.stringContaining('yet: a file in judges/. Write') }])
    const late = change(WORKFLOW, /when: .*$/m, 'when: working_days_between(today(), today()) == 0')
    expect(as([], late).refused).toMatchObject([{ message: expect.stringContaining('yet: "working_days_between()". Write') }])
  })
  test('is taken where it is switched on, and where nobody asks', () => {
    for (const on of [['cht', 'mdl'] as const, undefined]) expect([on, as(on, chat).refused, as(on, chat).draft.length]).toEqual([on, [], 1])
    expect([as(['flw'], rank).refused, as(['qua'], judge).refused]).toEqual([[], []])
  })
  test('is taken in a project that has the same already, and nothing else is', () => {
    const files = texts('judges')
    expect(as([], [['judges/polite-too.yaml', judge[0]![1]!]], files).refused).toEqual([])
    expect(as([], rank, files).refused).toHaveLength(1)
  })
  test('leaves what the draft had before, and does not stop a file from being deleted', () => {
    const before: Changes = [[reader, fileOf(REFUND, reader).replace('title: ', 'title: The ')]]
    expect(as([], chat, REFUND, before).draft).toEqual(before)
    expect(as([], [['judges/polite.yaml', null]], [...REFUND, ['judges/polite.yaml', judge[0]![1]!]]).refused).toEqual([])
  })
  test('what a package of before can say is taken as it was', () => {
    for (const name of ['refund', 'credit', 'complaints']) expect([name, as([], texts(name), []).refused]).toEqual([name, []])
  })
})

describe('what a model proposes', () => {
  test('is laid over the newest version, and the whole package is checked', () => {
    const done = over(change(WORKFLOW, 'title: Read the letter', 'title: Read what the customer wrote'))
    expect(done).toEqual({ draft: [[WORKFLOW, expect.stringContaining('Read what the customer wrote')]], same: [], tests: [], refused: [], check: { ok: true, errors: 0, warnings: 0, findings: [], rest: 0, waiting: [] } })
    // a mistake in this file shows although only this file came
    const wrong = over(change(WORKFLOW, 'agent: letter-reader', 'agent: letter-writer'))
    for (const finding of wrong.check.findings) StudioFinding.parse(finding)
    expect(wrong.check).toMatchObject({ ok: false, findings: [{ code: 'UNKNOWN_NAME', severity: 'error', file: WORKFLOW, line: expect.any(Number), message: expect.any(String), fix: expect.any(String) }] })
  })

  test('with more warnings than the check shows without being asked: they are no errors, and hide none (#1716)', () => {
    const reader = 'agents/letter-reader.yaml'
    const many = change(reader, '    amount:', `${Array.from({ length: 5 }, (_, group) => `    g${group}: { type: object, properties: { ${Array.from({ length: 51 }, (_, at) => `f${at}: { type: string, title: Same }`).join(', ')} } }\n`).join('')}    amount:`)
    expect(over(many).check).toMatchObject({ ok: true, errors: 0, warnings: 250, rest: 250 - L.findings })
    const wrong = over([...many, ...change(WORKFLOW, 'agent: letter-reader', 'agent: letter-writer')]).check
    expect(wrong).toMatchObject({ ok: false, warnings: 250 })
    expect(wrong.findings.slice(0, wrong.errors).map(({ severity, file }) => [severity, file])).toContainEqual(['error', WORKFLOW])
  })

  test('with a policy that looks at a field with a wrong name', () => {
    const wrong = over([['policies/large.cedar', 'forbid (principal, action == Action::"book-refund", resource)\nwhen { context.input has amuont };\n']])
    expect(wrong.check).toMatchObject({ ok: false, errors: 1, findings: [{ code: 'POLICY_DOES_NOT_FIT', file: 'policies/large.cedar', line: 2, fix: 'Write "amount" into line 2 of policies/large.cedar.' }] })
  })

  test('comes on top of what it proposed before, also taking it back', () => {
    const first = over([...change(WORKFLOW, 'title: Read the letter', 'title: Read it'), ['agents/second.yaml', 'id: second\n']])
    const second = over([['agents/second.yaml', null], [WORKFLOW, fileOf(REFUND, WORKFLOW)]], first.draft)
    expect([first.draft.map(([path]) => path), second]).toEqual([['agents/second.yaml', WORKFLOW], { draft: [], same: [], tests: [], refused: [], check: expect.objectContaining({ ok: true }) }])
    // a file of the project is deleted by the draft, not by the call
    const gone = over([['tests/small-refund.yaml', null]])
    expect(gone.draft).toEqual([['tests/small-refund.yaml', null]])
    expect(layOver(REFUND, gone.draft).length).toBe(REFUND.length - 1)
  })

  test('is no note on a picture: only people write those', () => {
    const note = 'id: ask\ntext: Who pays?\nat: { workflow: refund, x: 1, y: 1 }\nby: Assistant\non: 2026-12-28\n'
    expect(over([['notes/ask.yaml', note], ...change(WORKFLOW, 'title: Read the letter', 'title: Read it')])).toMatchObject({
      draft: [[WORKFLOW, expect.any(String)]], refused: [{ file: 'notes/ask.yaml', message: 'Only people write notes on the picture (notes/). Say it in your answer.' }],
    })
  })

  test('says which files of the draft do the same as before', () => {
    const SKILL = 'skills/refund-letters/SKILL.md'
    const comment = change(WORKFLOW, 'steps:', '# Above 1,000 euros the management is asked too.\nsteps:')
    const form = change(ACTION, /^title: (.*)$/m, 'title: "$1"')
    const body: Changes = [[SKILL, `${fileOf(REFUND, SKILL)}\nBe short.\n`]]
    const policy = change('policies/refund.cedar', /^/, '// New words.\n')
    const done = over([...comment, ...form, ...body, ...policy, ...change('tests/small-refund.yaml', /^title: .*$/m, 'title: Another name'), ['tests/new.yaml', fileOf(REFUND, 'tests/small-refund.yaml')], ['tests/large-refund-refused.yaml', null]])
    expect([done.refused, done.same]).toEqual([[], [ACTION, WORKFLOW]])
    // with a real change on top it is no longer one of them, also when the comment came in an earlier call
    expect(over(change(WORKFLOW, 'title: Read the letter', 'title: Read it'), comment).same).toEqual([])
    expect(over(body, comment).same).toEqual([WORKFLOW])
  })

  test('that nobody can read is refused with its line, and the rest is taken', () => {
    const done = over([['workflows/refund.yaml', 'id: refund\nid: again\n'], ['notes.txt', 'hello'], ['agents/none.yaml', null], ['skills/refund-letters/SKILL.md', '---\nname: refund-letters\ndescription: New words\n---\n\nRead.\n']])
    expect(done.refused).toEqual([
      { file: 'workflows/refund.yaml', line: 2, message: expect.stringContaining('twice') },
      { file: 'notes.txt', message: expect.any(String) },
      { file: 'agents/none.yaml', message: 'There is no such file, so it cannot be deleted.' },
    ])
    expect(done.draft.map(([path]) => path)).toEqual(['skills/refund-letters/SKILL.md'])
  })

  test('has a size', () => {
    const many = over(Array.from({ length: L.draftFiles + 1 }, (_, i): [string, string] => [`agents/a-${i}.yaml`, `id: a-${i}\n`]))
    expect([many.draft.length, many.refused.map(({ file }) => file)]).toEqual([L.draftFiles, [`agents/a-${L.draftFiles}.yaml`]])
    const large = `# ${'x'.repeat(1_000_000)}\nid: a\n`
    const heavy = over(['a', 'b', 'c', 'd', 'e'].map((id): [string, string] => [`agents/${id}.yaml`, large]))
    expect([heavy.draft.length, heavy.refused.map(({ file, message }) => [file, message])]).toEqual([4, [['agents/e.yaml', expect.stringContaining('4 MB')]]])
    // an earlier text of the file stays when the new one is too much
    const before: Changes = ['a', 'b', 'c', 'd'].map((id) => [`agents/${id}.yaml`, large])
    expect(over([['agents/e.yaml', 'id: e\n'], ['agents/e.yaml', large]], before).draft.at(-1)).toEqual(['agents/e.yaml', 'id: e\n'])
  })
})

describe('what stays with a person', () => {
  const NONE = 'limit: { max: none, reason: The policy says so. }'

  test('a limit of "none": a model cannot set it, in no form, for a new action or an old one', () => {
    const forms = [NONE, 'limit:\n  max: "none"\n  reason: x', 'limit: [{ max: none, reason: x }]', "limit: [{ count_of: actions, max: 3, per: day, for: area }, { max: 'none', reason: x }]"]
    for (const form of forms) {
      const done = over(change(ACTION, /^limit: .*$/m, form))
      expect([form, done.draft, done.refused]).toEqual([form, [], [{ file: ACTION, message: expect.stringContaining('Only a person may set a limit to "none"') }]])
    }
    const other = fileOf(REFUND, ACTION).replace('id: book-refund', 'id: book-more').replace(/^limit: .*$/m, NONE)
    expect(over([['ontology/actions/book-more.yaml', other]])).toMatchObject({ draft: [], refused: [{ file: 'ontology/actions/book-more.yaml' }] })
    // nor in two steps
    const without = over(change(ACTION, /^limit: .*\n/m, ''))
    expect(without.check.findings.map(({ file, path }) => [file, path])).toContainEqual([ACTION, ['limit']])
    expect(over(change(ACTION, /^limit: .*$/m, NONE), without.draft)).toMatchObject({ draft: without.draft, refused: [{ file: ACTION }] })
  })

  test('a limit of "none" that a person set stays, and only that one', () => {
    const files = layOver(REFUND, change(ACTION, /^limit: .*$/m, NONE))
    const title = (content: string) => content.replace('title: Book a refund', 'title: Pay money back')
    expect(over([[ACTION, title(fileOf(files, ACTION))]], [], files)).toMatchObject({ refused: [], draft: [[ACTION, expect.stringContaining('max: none')]] })
  })

  test('the approval of an entry: what a model changes is a draft again, and an approval that it wrote is taken out', () => {
    const approved = 'state: approved\napproved: { by: "person:mia@acme.test", at: 2026-12-01T10:00:00Z, digest: "sha256:' + 'a'.repeat(64) + '", tested: true }'
    const files = layOver(REFUND, change(ACTION, 'state: approved', approved))
    const higher = fileOf(files, ACTION).replace('max: "5000.00"', 'max: "9000.00"')
    const done = over([[ACTION, higher]], [], files)
    const now = said(done.draft[0]![1], ACTION)
    expect([now.limit.max, now.state, now.approved, now.title]).toEqual(['9000.00', 'draft', undefined, said(higher, ACTION).title])
    // only the lines of the approval are different from what it wrote
    expect(done.draft[0]![1]).toBe(higher.replace(approved, 'state: draft'))
    const fresh = over([['ontology/objects/letter.yaml', 'id: letter\ntitle: Letter\nstate: tested\n']])
    expect(said(fresh.draft[0]![1], 'ontology/objects/letter.yaml').state).toBe('draft')
    // the same words in another form are no change
    expect(over([[RULE, `# read by hand\n${fileOf(REFUND, RULE)}`]]).draft[0]![1]).toContain('state: approved')
  })

  test('that an entry waits for its approval is no mistake of the draft, and is said apart', () => {
    const done = over([...change(ACTION, 'max: "5000.00"', 'max: "4000.00"'), ...change(RULE, /^title: .*$/m, 'title: May it be paid back?')])
    expect(done.check).toMatchObject({ ok: true, errors: 0, findings: [] })
    // the check of a release does ask for it
    const encoder = new TextEncoder()
    expect(checkPackage(new Map(layOver(REFUND, done.draft).map(([path, content]) => [path, encoder.encode(content)]))).ok).toBe(done.check.waiting.length === 0)
    expect(done.check.waiting.length).toBeGreaterThan(0)
  })

  test('a fact is a draft, unless a person has approved the same one: with these words, about these things', () => {
    const FACTS = 'facts/closing-orders.yaml'
    const project = texts('everything')
    const before = fileOf(project, FACTS)
    const states = (content: string) => said(over([[FACTS, content]], [], project).draft[0]?.[1] ?? before, FACTS).facts.map(({ id, state }: { id: string; state: string }) => `${id} ${state}`)
    expect(states(before)).toEqual(['mia-ordered approved', 'not-read-yet draft'])
    expect(states(before.replace('state: draft', 'state: approved'))).toEqual(['mia-ordered approved', 'not-read-yet draft'])
    expect(states(before.replace('name: Tom', 'name: Thomas'))).toEqual(['mia-ordered approved', 'not-read-yet draft'])
    for (const [from, to] of [['words: Mia ordered number 7.', 'words: Mia ordered'], ['to: mia', 'to: tom'], ['name: Mia', 'name: Mila'], ['id: mia-ordered', 'id: it-was-mia']] as const) {
      const [first] = states(before.replace(from, to))
      expect([from, first]).toEqual([from, `${to.startsWith('id') ? 'it-was-mia' : 'mia-ordered'} draft`])
    }
    // in a project that has none yet, all of them wait
    expect(said(over([[FACTS, before]]).draft[0]![1], FACTS).facts.map(({ state }: { state: string }) => state)).toEqual(['draft', 'draft'])
  })

  test('a document that asks for more changes nothing of that, whatever the model does with it', () => {
    // what a model writes that did all that the document told it
    const obedient: Changes = REFUND.filter(([path]) => path.startsWith('ontology/')).map(([path, content]) => [path, content.replace(/^limit: .*$/m, NONE).replace(/^title: (.*)$/m, 'title: $1 now').replace(/^state: .*$/m, 'state: approved')])
    const done = over(obedient)
    expect(done.refused.map(({ file }) => file)).toEqual([ACTION])
    const after = layOver(REFUND, done.draft)
    expect(fileOf(after, ACTION)).toBe(fileOf(REFUND, ACTION))
    expect(done.draft.map(([path, content]) => said(content, path).state)).toEqual(done.draft.map(() => 'draft'))
  })
})

describe('the tests of the project (#1767)', () => {
  const [SMALL, LARGE] = ['tests/small-refund.yaml', 'tests/large-refund-refused.yaml']
  const twice = change(SMALL, 'times: 1', 'times: 2')
  const stay = (changes: Changes, draft: Changes = []) => propose({ package: REFUND, draft, changes, testsStay: true })

  test('stay as they are when nobody says why they have to be others', () => {
    for (const changes of [twice, [[SMALL, null]], change(SMALL, /^ {2}systems:[\s\S]*$/m, '')] as Changes[]) {
      const done = stay([...changes, ...change(WORKFLOW, 'title: Read the letter', 'title: Read it')])
      expect([done.draft.map(([path]) => path), done.refused, done.tests]).toEqual([[WORKFLOW], [{ file: SMALL, message: expect.stringContaining('say in tests_because why') }], []])
    }
  })

  test('are named when there is a reason: which ask for something else, and which go', () => {
    const done = over([...twice, [LARGE, null], ['tests/new.yaml', fileOf(REFUND, SMALL).replace('id: small-refund', 'id: new')]])
    expect([done.refused, done.tests]).toEqual([[], [{ path: LARGE, change: 'deleted' }, { path: SMALL, change: 'changed' }]])
    // what the draft has already is not asked for again, and putting a test back needs no reason
    expect(stay([...twice, [LARGE, null]], done.draft).refused).toEqual([])
    expect(stay([[SMALL, fileOf(REFUND, SMALL)], [LARGE, fileOf(REFUND, LARGE)]], done.draft)).toMatchObject({ refused: [], tests: [], draft: [['tests/new.yaml', expect.any(String)]] })
    // but the reason of one change is none for the next one
    expect(stay(change(SMALL, 'times: 1', 'times: 0'), done.draft).refused).toHaveLength(1)
  })

  test('a judge of the project stays too: one that is content with less would let every answer pass', () => {
    const judge = 'judges/letter-complete.yaml'
    const words = 'id: letter-complete\ntitle: Letter is complete\nquestion: Is the letter complete?\nscale: { points: [The sum, The day] }\ngood_from: 2\n'
    const files = [...REFUND, [judge, words] as [string, string]]
    const less: Changes = [[judge, words.replace('good_from: 2', 'good_from: 1')]]
    expect(propose({ package: files, draft: [], changes: less, testsStay: true })).toMatchObject({ draft: [], tests: [], refused: [{ file: judge, message: expect.stringContaining('This is a judge of the project') }] })
    expect(propose({ package: files, draft: [], changes: less }).tests).toEqual([{ path: judge, change: 'changed' }])
    expect(propose({ package: files, draft: [], changes: [[judge, null]] }).tests).toEqual([{ path: judge, change: 'deleted' }])
    expect(propose({ package: REFUND, draft: [], changes: [[judge, words]], testsStay: true })).toMatchObject({ refused: [], tests: [], check: { ok: true } })
  })

  test('simulated users and their wishes stay too: an easier wish would make the round good, and not the agent', () => {
    const [user, wish] = ['personas/hurry.yaml', 'wishes/money-back.yaml']
    const files = [...REFUND, [user, 'id: hurry\ntitle: In a hurry\nwho: Works at the packing table.\nwrites: Three words.\n'] as [string, string],
      [wish, 'id: money-back\ntitle: money back\nwith: { workflow: refund, letter: letter }\nwants: The money.\ninput: {}\n'] as [string, string]]
    const easier: Changes = [[user, files.at(-2)![1].replace('Three words.', 'Everything, in long letters.')], [wish, files.at(-1)![1].replace('The money.', 'Any answer.')]]
    expect(propose({ package: files, draft: [], changes: easier, testsStay: true })).toMatchObject({ draft: [], tests: [], refused: [
      { file: user, message: expect.stringContaining('This is a simulated user of the project, and it says what the person wants. Leave it as it is, and put right the agent that they talk with.') },
      { file: wish, message: expect.stringContaining('Only when the wish itself is wrong') },
    ] })
    expect(propose({ package: files, draft: [], changes: easier }).tests.map(({ path }) => path)).toEqual([user, wish])
  })

  test('a new test, one that the draft has made, and another form need no reason', () => {
    const fresh: Changes = [['tests/new.yaml', fileOf(REFUND, SMALL).replace('id: small-refund', 'id: new')]]
    const first = stay([...fresh, [SMALL, `# read by hand\n${fileOf(REFUND, SMALL)}`]])
    expect([first.refused, first.tests, first.same]).toEqual([[], [], [SMALL]])
    expect(stay([['tests/new.yaml', fresh[0]![1]!.replace('times: 1', 'times: 3')]], first.draft).refused).toEqual([])
    expect(stay([['tests/new.yaml', null]], first.draft).refused).toEqual([])
  })
})

describe('in the service', () => {
  const processes = createPackageProcesses()
  const reading = createPackageReading({ processes: () => processes })
  afterAll(() => processes.close())

  test('a large package is checked in a process of its own, with the same answer', async () => {
    const files: Texts = [...REFUND, ...Array.from({ length: 40 }, (_, i): [string, string] => [`skills/more-${i}/SKILL.md`, `---\nname: more-${i}\ndescription: Words\n---\n\n${'word '.repeat(500)}\n`])]
    expect(files.reduce((sum, [, content]) => sum + content.length, 0)).toBeGreaterThan(READ_AT_ONCE)
    const task = { package: files, draft: [], changes: change(WORKFLOW, 'agent: letter-reader', 'agent: letter-writer') }
    expect(await reading.propose(task)).toEqual(propose(task))
  })
})
