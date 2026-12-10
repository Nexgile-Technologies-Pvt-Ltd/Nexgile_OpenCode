/**
 * OPS-08 "How to evaluate": the load fake model. Scripts by model id, the position taken from each conversation (so
 * concurrent runners do not share one), the turn cycle, timings within their bounds and the same on every run, the
 * streamed answers an OpenAI-compatible client reads, and `server.ts` refusing production. The Dockerfile follows
 * OPS-03's image rules.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dockerfileProblems } from '../../../image-rules.ts'
import { AUTO_MODE_SYSTEM_PROMPT, parseAutoModeVerdict } from '../../../../packages/shared/src/agent/auto-mode/classifier-prompt.ts'
import { answerFor, delayMs, loadModelHandler, loadScripts, position, REVIEWER, scriptFor, splitInto, startLoadModel, type ServedRequest } from '../model.ts'
import { parseServerArgs, refuseProduction } from '../server.ts'

const scripts = loadScripts()
const OFFERED = ['read', 'bash', 'write', 'edit', 'browser_tool']
const dirs: string[] = []
const bundleDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'load-bundle-'))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

type Msg = { role: string; content?: unknown; tool_calls?: unknown[] }
const user = (content: string): Msg => ({ role: 'user', content })
const call = (): Msg => ({ role: 'assistant', content: null, tool_calls: [{}] })
const tool = (): Msg => ({ role: 'tool', content: 'ok' })
const reply = (): Msg => ({ role: 'assistant', content: 'done' })

describe('the scripts', () => {
  it('fake-load reads a file, runs git status, writes a file and runs a short command, then replies', () => {
    const load = scripts.get('load')!
    expect(load.turns).toHaveLength(1)
    expect(load.turns[0]!.calls.map((c) => [c.toolPattern.source, Object.keys(c.arguments)])).toEqual([
      ['^read$', ['path']],
      ['^bash$', ['command']],
      ['^write$', ['path', 'content']],
      ['^bash$', ['command']],
    ])
    expect(load.turns[0]!.calls[1]!.arguments.command).toContain('git status')
  })

  it('fake-phase4 (SPC-18 on staging) commits a file, pushes, opens the pull request "NEX-1: …" and reports it finished', () => {
    const phase4 = scriptFor('fake-phase4', scripts)
    expect(phase4.name).toBe('phase4')
    const offered = ['bash', 'session__report_to_project']
    const messages: Msg[] = [user('Work on NEX-1.')]
    const answers = []
    for (let i = 0; i < 5; i++) {
      const { answer } = answerFor(phase4, messages, offered)
      answers.push(answer)
      messages.push(call(), tool())
    }
    expect(answers.map((a) => (a.kind === 'tool' ? a.name : 'reply'))).toEqual(['bash', 'bash', 'bash', 'session__report_to_project', 'reply'])
    const commands = answers.slice(0, 3).map((a) => (a.kind === 'tool' ? String(a.arguments.command) : ''))
    expect(commands[0]).toContain("git commit -qm 'NEX-1: count failed sign-ins'")
    expect(commands[1]).toBe('git push -u origin HEAD')
    expect(commands[2]).toContain("gh pr create --base main")
    expect(commands[2]).toContain("--title 'NEX-1: Count failed sign-ins'")
    expect(answers[3]).toMatchObject({ arguments: { outcome: 'finished' } })
    expect(answers[4]).toEqual({ kind: 'reply', text: expect.stringContaining('NEX-1: Count failed sign-ins') })
  })

  it('chooses the script by the model id fake-<name>; any other id gets fake-load', () => {
    expect(scriptFor('fake-load', scripts).name).toBe('load')
    expect(scriptFor('scripted-0a1b2c3d', scripts).name).toBe('load')
    expect(scriptFor('fake-nonexistent', scripts).name).toBe('load')
    expect(scriptFor(undefined, scripts).name).toBe('load')
  })

  it('refuses a script folder without fake-load, a file without steps or with a bad pattern, naming the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'load-scripts-'))
    dirs.push(dir)
    expect(() => loadScripts(dir)).toThrow('has no load.json')
    writeFileSync(join(dir, 'load.json'), JSON.stringify({ steps: [{ reply: 'hi' }] }))
    writeFileSync(join(dir, 'broken.json'), JSON.stringify({ steps: [{ toolPattern: '(', arguments: {} }] }))
    expect(() => loadScripts(dir)).toThrow('broken.json: step 1: toolPattern is not a regular expression')
    writeFileSync(join(dir, 'broken.json'), JSON.stringify({ nope: true }))
    expect(() => loadScripts(dir)).toThrow('broken.json: a script file is { "steps": [...] }')
    rmSync(join(dir, 'broken.json'))
    writeFileSync(join(dir, 'Bad Name.json'), JSON.stringify({ steps: [] }))
    expect(() => loadScripts(dir)).toThrow('Bad Name.json: a script')
  })
})

describe('the position comes from the conversation', () => {
  it('counts the assistant messages since the last user message, and the user messages before it', () => {
    expect(position([user('a')])).toEqual({ turn: 0, step: 0 })
    expect(position([user('a'), call(), tool(), call(), tool()])).toEqual({ turn: 0, step: 2 })
    expect(position([user('a'), call(), tool(), reply(), user('b')])).toEqual({ turn: 1, step: 0 })
    expect(position([{ role: 'system', content: 'x' }, user('a'), call(), tool()])).toEqual({ turn: 0, step: 1 })
    expect(position([])).toEqual({ turn: 0, step: 0 })
  })

  it('walks one turn: four tool calls in order with ids unique in the conversation, then the reply; the next message starts again', () => {
    const load = scripts.get('load')!
    const convo: Msg[] = [user('runner 1 turn 1')]
    const seen: string[] = []
    for (let i = 0; i < 5; i++) {
      const { answer } = answerFor(load, convo, OFFERED)
      if (answer.kind === 'tool') {
        seen.push(`${answer.name}:${answer.id}`)
        convo.push(call(), tool())
      } else {
        seen.push(`reply:${answer.text.slice(0, 14)}`)
        convo.push(reply())
      }
    }
    expect(seen).toEqual(['read:call_load_t1_s1', 'bash:call_load_t1_s2', 'write:call_load_t1_s3', 'bash:call_load_t1_s4', 'reply:Load turn done'])
    convo.push(user('runner 1 turn 2'))
    const next = answerFor(load, convo, OFFERED).answer
    expect(next).toMatchObject({ kind: 'tool', name: 'read', id: 'call_load_t2_s1' })
  })

  it('serves two conversations at different steps at the same time, each its own next step', () => {
    const load = scripts.get('load')!
    const a: Msg[] = [user('a'), call(), tool(), call(), tool()]
    const b: Msg[] = [user('b')]
    expect(answerFor(load, a, OFFERED).answer).toMatchObject({ kind: 'tool', name: 'write' })
    expect(answerFor(load, b, OFFERED).answer).toMatchObject({ kind: 'tool', name: 'read' })
    expect(answerFor(load, a, OFFERED).answer).toMatchObject({ kind: 'tool', name: 'write' })
  })

  it('leaves out a step whose tool is not offered instead of hanging, and replies once the offered ones are done', () => {
    const load = scripts.get('load')!
    const convo: Msg[] = [user('no write tool')]
    const names: string[] = []
    for (;;) {
      const { answer } = answerFor(load, convo, ['read', 'bash'])
      if (answer.kind === 'reply') break
      names.push(answer.name)
      convo.push(call(), tool())
    }
    expect(names).toEqual(['read', 'bash', 'bash'])
    expect(answerFor(load, [user('no tools at all')], []).answer.kind).toBe('reply')
  })

  it('cycles a script cut into turns at its replies', () => {
    const dir = mkdtempSync(join(tmpdir(), 'load-scripts-'))
    dirs.push(dir)
    writeFileSync(join(dir, 'load.json'), JSON.stringify({ steps: [{ toolPattern: '^read$', arguments: { path: 'a' } }, { reply: 'first' }, { toolPattern: '^bash$', arguments: { command: 'b' } }], finalReply: 'second' }))
    const two = loadScripts(dir).get('load')!
    expect(two.turns.map((t) => [t.calls.length, t.reply])).toEqual([[1, 'first'], [1, 'second']])
    const turn = (n: number) => answerFor(two, [...Array.from({ length: n }, (_, i) => [user(`m${i}`), reply()]).flat(), user('now')], OFFERED).answer
    expect([turn(0), turn(1), turn(2)].map((a) => (a.kind === 'tool' ? a.name : a.text))).toEqual(['read', 'bash', 'read'])
  })
})

describe('the timings', () => {
  it('a turn takes between the bounds, split over its answers, and the same on every run for the same conversation', () => {
    const convo: Msg[] = [user('runner 3 turn 1')]
    const delays = Array.from({ length: 5 }, (_, step) => delayMs(convo, 0, step, 4, [2, 10]))
    for (const d of delays) {
      expect(d).toBeGreaterThanOrEqual(2000 / 5)
      expect(d).toBeLessThanOrEqual(10000 / 5)
    }
    expect(Array.from({ length: 5 }, (_, step) => delayMs(convo, 0, step, 4, [2, 10]))).toEqual(delays)
    // Another conversation draws other values; across many the mean sits near the middle (6 s a turn)
    const many = Array.from({ length: 400 }, (_, i) => delayMs([user(`runner ${i}`)], 0, 0, 0, [2, 10]))
    expect(new Set(many).size).toBeGreaterThan(300)
    const mean = many.reduce((a, b) => a + b, 0) / many.length
    expect(mean).toBeGreaterThan(5500)
    expect(mean).toBeLessThan(6500)
    expect(delayMs(convo, 0, 0, 4, [0, 0])).toBe(0)
  })

  it('splits a reply into at most four non-empty parts that join back', () => {
    expect(splitInto('abcdefghij', 4).join('')).toBe('abcdefghij')
    expect(splitInto('abcdefghij', 4).length).toBeLessThanOrEqual(4)
    expect(splitInto('ab', 4)).toEqual(['ab'])
  })
})

describe('the HTTP model', () => {
  it('streams a tool call and a reply as an OpenAI-compatible client reads them, waiting the drawn time', async () => {
    const waits: number[] = []
    const served: ServedRequest[] = []
    const handler = loadModelHandler({ scripts, turnSeconds: [2, 10], sleep: async (ms) => void waits.push(ms) }, served)
    const post = (messages: Msg[]) =>
      handler(new Request('http://x/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'fake-load', stream: true, messages, tools: OFFERED.map((name) => ({ type: 'function', function: { name } })) }) }))
    const first = await (await post([user('stream')])).text()
    const chunks = first.split('\n\n').filter(Boolean)
    expect(chunks.at(-1)).toBe('data: [DONE]')
    const deltas = chunks.slice(0, -1).map((c) => JSON.parse(c.slice(6)).choices[0])
    expect(deltas.at(-1).finish_reason).toBe('tool_calls')
    expect(deltas.find((d: { delta: { tool_calls?: unknown } }) => d.delta.tool_calls).delta.tool_calls[0]).toMatchObject({ id: 'call_load_t1_s1', function: { name: 'read', arguments: '{"path":"README.md"}' } })
    const last = await (await post([user('stream'), call(), tool(), call(), tool(), call(), tool(), call(), tool()])).text()
    const text = last.split('\n\n').filter((c) => c.startsWith('data: {')).map((c) => JSON.parse(c.slice(6)).choices[0].delta.content ?? '').join('')
    expect(text).toBe(scripts.get('load')!.turns[0]!.reply)
    expect(waits[0]).toBe(delayMs([user('stream')], 0, 0, 4, [2, 10]))
    expect(served.map((s) => [s.script, s.step, s.answer])).toEqual([['load', 0, 'tool'], ['load', 4, 'reply']])
  })

  it("allows Auto mode's reviewer at once, streamed or not, whichever script the model names (SPC-18)", async () => {
    const waits: number[] = []
    const served: ServedRequest[] = []
    const handler = loadModelHandler({ scripts, turnSeconds: [2, 10], sleep: async (ms) => void waits.push(ms) }, served)
    const review = (model: string, stream: boolean) =>
      handler(new Request('http://x/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model, stream, messages: [{ role: 'system', content: AUTO_MODE_SYSTEM_PROMPT }, user('<action_under_review>git push</action_under_review>')] }) }))
    const plain = (await (await review('fake-phase4', false)).json()) as { choices: Array<{ message: { content: string }; finish_reason: string }> }
    expect(plain.choices[0]!.finish_reason).toBe('stop')
    expect(parseAutoModeVerdict(plain.choices[0]!.message.content)).toMatchObject({ decision: 'allow' })
    const streamed = await (await review('fake-load', true)).text()
    const text = streamed.split('\n\n').filter((c) => c.startsWith('data: {')).map((c) => JSON.parse(c.slice(6)).choices[0].delta.content ?? '').join('')
    expect(parseAutoModeVerdict(text)).toMatchObject({ decision: 'allow' })
    expect(waits.every((ms) => ms === 0)).toBe(true)
    expect(served.map((s) => [s.model, s.script, s.answer])).toEqual([['fake-phase4', REVIEWER, 'reply'], ['fake-load', REVIEWER, 'reply']])
    // A thread's own request still follows its script, even with the reviewer's words in it
    const thread = (await (await handler(new Request('http://x/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'fake-load', messages: [user('You review one action an AI coding agent wants to take')], tools: OFFERED.map((name) => ({ type: 'function', function: { name } })) }) }))).json()) as { choices: Array<{ finish_reason: string }> }
    expect(thread.choices[0]!.finish_reason).toBe('tool_calls')
    expect(served.at(-1)!.script).toBe('load')
  })

  it('answers /v1/models with fake-<name>, /healthz, a non-streamed completion, and 404 or 400 otherwise', async () => {
    const model = startLoadModel({ scripts, turnSeconds: [0, 0] })
    try {
      expect(await (await fetch(`${model.baseUrl}/models`)).json()).toEqual({ object: 'list', data: [{ id: 'fake-load', object: 'model', owned_by: 'nexgile-load' }, { id: 'fake-phase4', object: 'model', owned_by: 'nexgile-load' }] })
      expect((await fetch(model.baseUrl.replace('/v1', '/healthz'))).status).toBe(200)
      const r = await fetch(`${model.baseUrl}/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'fake-load', messages: [user('x')] }) })
      expect(((await r.json()) as { choices: unknown[] }).choices[0]).toMatchObject({ message: { role: 'assistant', content: scripts.get('load')!.turns[0]!.reply }, finish_reason: 'stop' })
      expect((await fetch(`${model.baseUrl}/embeddings`, { method: 'POST', body: '{}' })).status).toBe(404)
      expect((await fetch(`${model.baseUrl}/chat/completions`, { method: 'POST', body: '{nope' })).status).toBe(400)
    } finally {
      await model.close()
    }
  })
})

describe('server.ts', () => {
  it('refuses production only', () => {
    expect(refuseProduction({ NEXGILE_ENV: 'production' })).toContain('never runs in production')
    for (const env of ['staging', 'development', 'test', undefined]) expect(refuseProduction({ NEXGILE_ENV: env })).toBeNull()
  })

  it('exits 1 with NEXGILE_ENV=production before listening', () => {
    const r = spawnSync('bun', [join(import.meta.dir, '..', 'server.ts'), '--port', '0'], { env: { ...process.env, NEXGILE_ENV: 'production' }, encoding: 'utf8', timeout: 30_000 })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('never runs in production')
  })

  it('reads its port from --port or PORT, and refuses bad options', () => {
    expect(parseServerArgs([], { PORT: '9000' }).port).toBe(9000)
    expect(parseServerArgs(['--port', '81', '--turn-seconds', '0-0'], {})).toMatchObject({ port: 81, turnSeconds: [0, 0] })
    expect(() => parseServerArgs(['--turn-seconds', '10-2'], {})).toThrow('min <= max')
    expect(() => parseServerArgs(['--port', 'x'], {})).toThrow('not a port')
    expect(() => parseServerArgs(['--key', 'x'], {})).toThrow('unknown option')
  })
})

describe('the image', () => {
  it("follows OPS-03's image rules and uses the API image's Bun base digest", () => {
    const text = readFileSync(join(import.meta.dir, '..', 'Dockerfile'), 'utf8')
    // The manifest rule (a `deps` stage that copies every package.json before `bun install --frozen-lockfile`) is for
    // images that install packages; this one installs none, so every other rule applies
    expect(text).not.toMatch(/bun install/)
    expect(dockerfileProblems(text, []).filter((p) => p !== 'no stage named deps')).toEqual([])
    const api = readFileSync(join(import.meta.dir, '..', '..', '..', 'Dockerfile.api'), 'utf8')
    const digests = (t: string) => new Set([...t.matchAll(/oven\/bun:[\w.-]+@sha256:[0-9a-f]{64}/g)].map((m) => m[0]))
    expect(digests(text)).toEqual(digests(api))
  })

  it('sends the bundle every file it imports (its own .dockerignore), and nothing else', () => {
    const ignore = readFileSync(join(import.meta.dir, '..', 'Dockerfile.dockerignore'), 'utf8')
    const allowed = ignore.split('\n').filter((l) => l.startsWith('!')).map((l) => l.slice(1))
    const dockerfile = readFileSync(join(import.meta.dir, '..', 'Dockerfile'), 'utf8')
    const copied = [...dockerfile.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((m) => m[1]!.split(/\s+/))
    for (const path of copied) expect([path, allowed.some((a) => path === a || path.startsWith(a) || `${path}/` === a)]).toEqual([path, true])
    const r = spawnSync('bun', ['build', join(import.meta.dir, '..', 'server.ts'), '--target', 'bun', '--outdir', bundleDir()], { encoding: 'utf8', timeout: 60_000 })
    expect([r.status, r.stderr.trim()]).toEqual([0, ''])
  })
})
