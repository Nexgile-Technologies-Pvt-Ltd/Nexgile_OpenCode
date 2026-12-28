/** LIV-1: the steps and the to-do list out of the tool calls of a turn (agent-steps.ts). */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { AgentSteps, AgentTodoList, stepTarget, type AgentToolEvent } from './agent-steps'

const SLUG = 'specs-chat-1'
let root: string
let linked: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'liv1-'))
  mkdirSync(join(root, 'acme', 'shop', 'src'), { recursive: true })
  mkdirSync(join(root, '.releases', 'acme', 'shop@v1', 'src'), { recursive: true })
  writeFileSync(join(root, 'acme', 'shop', 'src', 'basket.ts'), 'export {}\n')
  writeFileSync(join(root, '.releases', 'acme', 'shop@v1', 'src', 'basket.ts'), 'export {}\n')
  linked = `${root}-link`
  symlinkSync(root, linked)
})
afterAll(() => {
  rmSync(linked)
  rmSync(root, { recursive: true })
})

/** What a turn's calls tell, in short. */
function turn(o: { slug?: string | null } = {}) {
  const told: string[] = []
  const raw: unknown[] = []
  const steps = new AgentSteps({
    slug: o.slug === undefined ? SLUG : o.slug,
    workingDirectory: root,
    push: (e) => {
      raw.push(e)
      if (e.kind === 'todo') told.push(`list ${e.todo.lines.map((l) => `${l.id}:${l.state}`).join(' ')}${e.todo.more ? ` +${e.todo.more}` : ''}`)
      else told.push(e.step.state === 'running' ? `${e.step.id} ${e.step.tool}${e.step.target ? ` ${e.step.target.kind} ${e.step.target.ref}` : ''}` : `${e.step.id} ${e.step.state}`)
    },
  })
  const start = (toolUseId: string, toolName: string, input: unknown = {}) => steps.started({ toolUseId, toolName, input })
  const end = (toolUseId: string, over: Partial<AgentToolEvent> = {}) => steps.finished({ toolUseId, toolName: 'x', ...over })
  return { steps, told, raw, start, end }
}
const own = (name: string) => `mcp__${SLUG}__${name}`

describe('a call is a step', () => {
  it('starts once the engine has its input, and ends with its result; told of twice it is one', () => {
    const t = turn()
    t.start('1', own('read_spec_document'))
    expect(t.told).toEqual([])
    t.start('1', own('read_spec_document'), { document: 'd1' })
    t.start('1', own('read_spec_document'), { document: 'd1' })
    t.end('1')
    t.end('1')
    t.start('1', own('read_spec_document'), { document: 'd1' })
    expect(t.told).toEqual(['s1 read_spec_document document d1', 's1 done'])
    expect(t.steps.calls).toBe(1)
  })

  it('one whose input never comes is a step without a target; a failed one has failed', () => {
    const t = turn()
    t.start('1', own('read_spec_document'))
    t.end('1', { isError: true })
    t.start('2', own('search_specs'), { query: 'SECRET words' })
    t.end('2', { result: 'SECRET text' })
    expect(t.told).toEqual(['s1 read_spec_document', 's1 failed', 's2 search_specs', 's2 done'])
    expect(JSON.stringify(t.raw)).not.toContain('SECRET')
  })

  it('several at once, and those without an id', () => {
    const t = turn()
    t.start('1', 'Grep')
    t.start('2', 'Bash', { command: 'cat /etc/passwd' })
    t.end('2')
    t.end('1')
    t.steps.started({ toolName: 'Grep' })
    t.steps.finished({ toolName: 'Grep' })
    t.steps.finished({ toolName: 'Grep' })
    t.steps.started({})
    expect(t.told).toEqual(['s1 search_code', 's2 run_command', 's2 done', 's1 done', 's3 search_code', 's3 done'])
    expect(JSON.stringify(t.raw)).not.toContain('passwd')
  })

  it('what goes on when the turn ends has ended with it, and a result that comes later tells nothing', () => {
    const t = turn()
    t.start('1', 'Grep')
    t.start('2', own('read_spec_document'))
    t.steps.close('stopped')
    t.end('1')
    t.steps.close('done')
    expect(t.told).toEqual(['s1 search_code', 's1 stopped'])
  })

  it('200 calls are 200 steps, and telling them costs no time that a person would notice', () => {
    const t = turn()
    const from = performance.now()
    for (let i = 0; i < 200; i++) {
      t.start(String(i), 'Read')
      t.start(String(i), 'Read', { file_path: join(root, 'acme/shop/src/basket.ts'), offset: i + 1 })
      t.end(String(i))
    }
    const ms = performance.now() - from
    expect([t.told.length, t.steps.calls]).toEqual([400, 200])
    // an answer of 200 calls takes minutes
    expect(ms).toBeLessThan(500)
  })
})

describe('what a call is about', () => {
  const at = (tool: string, input: Record<string, unknown>, dir = root) => stepTarget(tool, input, { workingDirectory: dir })

  it('a file of the checkouts by its repository, also through a link, by its place, and in a release', () => {
    const code = (ref: string, line?: number) => ({ kind: 'code' as const, ref, ...(line ? { line } : {}) })
    expect(at('read_code_file', { file_path: join(root, 'acme/shop/src/basket.ts'), offset: 12 })).toEqual(code('acme/shop/src/basket.ts', 12))
    expect(at('read_code_file', { path: 'acme/shop/src/basket.ts' })).toEqual(code('acme/shop/src/basket.ts'))
    expect(at('read_code_file', { file_path: join(root, 'acme/shop/src/basket.ts') }, linked)).toEqual(code('acme/shop/src/basket.ts'))
    expect(at('read_code_file', { file_path: '.releases/acme/shop@v1/src/basket.ts' })).toEqual(code('acme/shop@v1/src/basket.ts'))
  })

  it('no file outside the checkouts, none that is not there, no folder', () => {
    for (const file_path of ['/etc/passwd', '../../etc/passwd', join(root, '..', 'x'), root, 'acme/shop/src', 'acme/shop/src/none.ts', '', 7, null]) expect(at('read_code_file', { file_path })).toBeNull()
    expect(stepTarget('read_code_file', { file_path: join(root, 'acme/shop/src/basket.ts') }, {})).toBeNull()
  })

  it('a document by its id, or by its spec and which it is; an item, a file, a skill by what the call named', () => {
    expect(at('read_spec_document', { document: 'd1', project: 'NEX' })).toEqual({ kind: 'document', ref: 'd1', project: 'NEX' })
    expect(at('read_spec_document', { spec: 'saved-basket', kind: 'design', project: 'NEX' })).toEqual({ kind: 'document', ref: 'saved-basket', part: 'design', project: 'NEX' })
    expect(at('read_spec_document', { spec: 'saved-basket' })).toBeNull()
    expect(at('get_work_item', { item: ' NEX-12 ' })).toEqual({ kind: 'workItem', ref: 'NEX-12' })
    expect(at('read_skill', { skill: 'write-short', project: 'NEX' })).toEqual({ kind: 'skill', ref: 'write-short', project: 'NEX' })
    expect(at('read_code_file_as_rules', { repository: 'acme/shop', path: 'flow.bpmn' })).toEqual({ kind: 'code', ref: 'acme/shop/flow.bpmn' })
    expect(at('read_code_file_as_rules', { repository: '0193a000-0000-7000-8000-000000000001', path: 'flow.bpmn' })).toBeNull()
  })

  it('nothing for a tool without one, for words that are too long, and for a value of another kind', () => {
    expect(at('search_specs', { query: 'SECRET', document: 'd1' })).toBeNull()
    expect(at('get_work_item', { item: 'x'.repeat(1201) })).toBeNull()
    expect(at('get_work_item', { item: { id: 1 } })).toBeNull()
    expect(at('constructor', { item: 'NEX-1' })).toBeNull()
  })
})

describe('the to-do list', () => {
  const todos = (...lines: Array<[string, string]>) => lines.map(([content, status]) => ({ content, status, activeForm: 'x' }))

  it('the whole list each time: told when it changed, each line with an id that stays', () => {
    const t = turn()
    t.start('1', 'TodoWrite', { todos: todos(['Read', 'in_progress'], ['Compare', 'pending'], ['Answer', 'pending']) })
    t.end('1')
    t.start('2', 'TodoWrite', { todos: todos(['Read', 'in_progress'], ['Compare', 'pending'], ['Answer', 'pending']) })
    t.start('3', 'TodoWrite', { todos: todos(['Read', 'completed'], ['Compare', 'in_progress'], ['Answer', 'pending']) })
    expect(t.told).toEqual(['list t1:doing t2:open t3:open', 'list t1:done t2:doing t3:open'])
    expect(t.steps.calls).toBe(3)
  })

  it('a plan that changes: a line more, one left out, one in other words, one done that is gone from the list', () => {
    const l = new AgentTodoList()
    l.write(todos(['Read', 'completed'], ['Compare', 'pending'], ['Answer', 'pending']))
    l.changed()
    l.write(todos(['Look at the code', 'in_progress'], ['Answer', 'pending']))
    expect(l.changed()!.lines).toEqual([{ id: 't1', words: 'Read', state: 'done' }, { id: 't2', words: 'Compare', state: 'left_out' }, { id: 't4', words: 'Look at the code', state: 'doing' }, { id: 't3', words: 'Answer', state: 'open' }])
    l.write(todos(['Look at the code of the basket', 'completed'], ['Answer', 'in_progress']))
    expect(l.changed()!.lines.map((x) => [x.id, x.state])).toEqual([['t1', 'done'], ['t2', 'left_out'], ['t4', 'done'], ['t3', 'doing']])
  })

  it('lines one by one: created with their number, changed by it, and only once that worked', () => {
    const t = turn()
    t.start('1', 'TaskCreate', { subject: 'Read' })
    expect(t.told).toEqual([])
    t.end('1', { result: 'Task #7 created successfully: Read' })
    t.start('2', 'TaskCreate', { subject: 'Never made' })
    t.end('2', { isError: true })
    t.start('3', 'TaskUpdate', { taskId: '7', status: 'in_progress' })
    t.end('3')
    t.start('4', 'TaskUpdate', { taskId: '99', status: 'completed' })
    t.end('4')
    t.start('5', 'TaskUpdate', { taskId: 7, status: 'deleted' })
    t.end('5')
    expect(t.told).toEqual(['list t1:open', 'list t1:doing', 'list t1:left_out'])
  })

  it('30 lines are told and the rest counted; a line is one line of at most 300 characters', () => {
    const l = new AgentTodoList()
    l.write(Array.from({ length: 45 }, (_, i) => ({ content: `Line ${i + 1}`, status: 'pending' })))
    const first = l.changed()!
    expect([first.lines.length, first.more, first.lines[29]!.words]).toEqual([30, 15, 'Line 30'])
    l.write([{ content: `  a\nb\u0007\tc ${'x'.repeat(400)}`, status: 'pending' }, { content: '   ' }, null, { content: 5 }, 'x'])
    const words = l.changed()!.lines.find((x) => x.state === 'open')!.words
    expect([words.length, words.startsWith('a b c x'), words.endsWith('…')]).toEqual([300, true, true])
    // an emoji is not cut in two
    l.write([{ content: `${'x'.repeat(298)}😀😀`, status: 'pending' }])
    expect(l.changed()!.lines.find((x) => x.state === 'open')!.words).toBe(`${'x'.repeat(298)}…`)
  })

  it('what is no list tells nothing', () => {
    const l = new AgentTodoList()
    for (const x of [undefined, null, 'x', {}, []]) l.write(x)
    l.update({ taskId: undefined, status: 'completed' })
    expect(l.changed()).toBeNull()
  })
})
