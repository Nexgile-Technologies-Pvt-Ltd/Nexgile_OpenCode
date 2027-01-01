/**
 * A Pi subprocess that crashes before it reports ready fails its callers at once, with the
 * crash's own error (QA 2026-11-10 item 13: with bun missing from PATH the subprocess died with
 * "__require is not a function", and the onboarding connection test only showed a request
 * timeout after 30 s while the backend kept waiting 45 s).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureConfigDir } from '../../config/storage/config-file.ts'
import { PiAgent } from '../pi-agent.ts'
import { stderrErrorLine } from '../pi-agent/subprocess-requests.ts'
import type { BackendConfig } from '../backend/types.ts'

const dir = mkdtempSync(join(tmpdir(), 'pi-startup-crash-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function agentRunning(script: string): PiAgent {
  const server = join(dir, `server-${Math.random().toString(36).slice(2)}.js`)
  writeFileSync(server, script)
  const config: BackendConfig = {
    provider: 'pi',
    providerType: 'pi_compat',
    authType: 'none',
    workspace: { id: 'ws-test', name: 'Test', rootPath: dir } as any,
    isHeadless: true,
    runtime: {
      paths: { piServer: server, node: process.execPath },
      baseUrl: 'http://127.0.0.1:9/v1',
      customEndpoint: { api: 'openai-completions' },
    },
  } as BackendConfig
  return new PiAgent(config)
}

describe('Pi subprocess crashing at startup', () => {
  it('fails runMiniCompletion right away with the error from stderr', async () => {
    const agent = agentRunning(`
      process.stderr.write('file:///app/pi-agent-server/index.js:12\\n')
      process.stderr.write('TypeError: __require is not a function\\n    at file:///app/pi-agent-server/index.js:12:5\\n')
      process.exit(1)
    `)
    const started = Date.now()
    try {
      await expect(agent.runMiniCompletion('Say ok')).rejects.toThrow(
        'Pi subprocess exited before it was ready (code 1): TypeError: __require is not a function',
      )
      expect(Date.now() - started).toBeLessThan(10_000)
    } finally {
      agent.destroy()
    }
  })
})

describe('Pi subprocess that ends while it is asked something', () => {
  const READY = `process.stdout.write(JSON.stringify({ type: 'ready', callbackPort: 0 }) + '\\n')\n`
  /** Answers what every start asks, and nothing else. */
  const LISTENS = `${READY}require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { type, id } = JSON.parse(line)
    if (type === 'set_auto_compaction') process.stdout.write(JSON.stringify({ type: 'set_auto_compaction_result', id, success: true, enabled: true }) + '\\n')
  })`
  const uncaught: unknown[] = []
  const note = (error: unknown) => void uncaught.push(error)
  beforeAll(() => {
    ensureConfigDir()
    process.on('uncaughtException', note)
  })
  afterAll(() => void process.off('uncaughtException', note))

  // In a workspace of the cloud all chats of everybody are in one process: a line for an agent that the system had just
  // ended for want of memory ended that process too
  it('is refused, and the process that asked goes on', async () => {
    const agent = agentRunning(LISTENS)
    try {
      await agent.ensureSubprocess()
      const { pid } = agent.subprocess!
      const asked = [agent.runMiniCompletion('Say ok'), agent.queryLlm({ prompt: 'Say ok' })]
      const answers = Promise.allSettled(asked)
      await Bun.sleep(20)
      // It ends in the middle of a line that is too long for one write
      agent.send({ type: 'abort', filler: 'x'.repeat(5_000_000) })
      process.kill(pid!, 'SIGKILL')
      agent.send({ type: 'abort' })
      expect((await answers).map(one => one.status === 'rejected' && String(one.reason))).toEqual([
        'Error: Pi subprocess exited unexpectedly (signal SIGKILL)',
        'Error: Pi subprocess exited unexpectedly (signal SIGKILL)',
      ])
      await Bun.sleep(50)
      expect(uncaught).toEqual([])
    } finally {
      agent.destroy()
    }
  })

  it('a question that finds no process any more is refused at once, not after its time limit', async () => {
    const agent = agentRunning(`${READY}setTimeout(() => process.exit(3), 200)`)
    const started = Date.now()
    try {
      // The process is ready, and ends while its first settings are agreed
      await expect(agent.runMiniCompletion('Say ok')).rejects.toThrow('The agent process has ended')
      // The next one starts another, and every other kind of question is refused in the same way
      for (const ask of [() => agent.queryLlm({ prompt: 'Say ok' }), () => agent.requestEnsureSessionReady(), () => agent.requestCompact()]) {
        await expect(ask()).rejects.toThrow('The agent process has ended')
      }
      expect(Date.now() - started).toBeLessThan(4_000)
    } finally {
      agent.destroy()
    }
  })

  it('one that stays but reads no more is ended, so that nobody waits for it', async () => {
    const agent = agentRunning(LISTENS)
    try {
      await agent.ensureSubprocess()
      const child = agent.subprocess!
      const answer = agent.runMiniCompletion('Say ok').catch(String)
      await Bun.sleep(20)
      child.stdin!.emit('error', new Error('EPIPE: broken pipe, write'))
      expect(await answer).toContain('exited unexpectedly (signal SIGKILL)')
      expect(uncaught).toEqual([])
    } finally {
      agent.destroy()
    }
  })
})

describe('Pi subprocess ending while a turn waits for it', () => {
  beforeAll(() => ensureConfigDir())

  const answerOf = async (script: string, before?: (agent: PiAgent) => void) => {
    const agent = agentRunning(script)
    before?.(agent)
    const events: { type: string; text?: string; error?: { title: string; message: string } }[] = []
    try {
      for await (const event of agent.chat('Say ok')) events.push(event as never)
    } finally {
      agent.destroy()
    }
    return events.filter(event => ['error', 'typed_error', 'text_complete', 'complete'].includes(event.type))
  }

  it('killed by the system: says once that memory ran out, whatever its last lines name', async () => {
    const events = await answerOf(`
      process.stderr.write('Killed: service 503\\n')
      setTimeout(() => process.kill(process.pid, 'SIGKILL'), 50)
    `)
    expect(events.map(event => event.type)).toEqual(['typed_error', 'complete'])
    expect(events[0]!.error).toMatchObject({ title: 'The agent stopped', message: expect.stringContaining('ran out of memory') })
  }, 20_000)

  it('started once more for a chat with a session: the turn shows no error of the first start', async () => {
    const marker = join(dir, 'second-start')
    const events = await answerOf(`
      const fs = require('node:fs')
      if (!fs.existsSync(${JSON.stringify(marker)})) {
        fs.writeFileSync(${JSON.stringify(marker)}, '')
        process.kill(process.pid, 'SIGKILL')
      } else {
        const say = message => process.stdout.write(JSON.stringify(message) + '\\n')
        say({ type: 'ready', sessionId: null })
        require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
          const { type, id } = JSON.parse(line)
          if (id && type !== 'prompt') say({ type: type + '_result', id, enabled: true, updated: true })
          if (type !== 'prompt') return
          say({ type: 'event', event: { type: 'agent_start' } })
          say({ type: 'event', event: { type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }], stopReason: 'stop' } } })
          say({ type: 'event', event: { type: 'agent_end', messages: [] } })
        })
      }
    `, agent => { Object.assign(agent, { piSessionId: 'earlier' }) })
    expect(events.map(event => event.type)).toEqual(['text_complete', 'complete'])
  }, 20_000)
})

describe('Pi subprocess ending in the middle of a turn', () => {
  beforeAll(() => ensureConfigDir())

  it('the turn after it has its tools, also when a request beside it started the new process first', async () => {
    const seen = join(dir, 'seen-by-the-processes')
    const agent = agentRunning(`
      const fs = require('node:fs')
      const say = message => process.stdout.write(JSON.stringify(message) + '\\n')
      const first = !fs.existsSync(${JSON.stringify(seen)})
      const note = what => fs.appendFileSync(${JSON.stringify(seen)}, (first ? '1 ' : '2 ') + what + '\\n')
      let asked = false, later = () => {}
      note('ready')
      say({ type: 'ready', sessionId: null })
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const { type, id, tools } = JSON.parse(line)
        if (type === 'register_tools') note(tools.some(tool => tool.name === 'mcp__session__SubmitPlan') ? 'tools' : 'other tools')
        if (type === 'mini_completion') return say({ type: 'mini_completion_result', id, text: 'ok' })
        // The start of the second process takes long: it answers only when the turn's prompt is there
        const answer = () => say({ type: type + '_result', id, success: true, enabled: true, updated: true })
        if (!first && !asked && type === 'set_auto_compaction') return void (later = answer)
        if (id && type !== 'prompt') return answer()
        if (type !== 'prompt') return
        note('prompt')
        if (first) process.kill(process.pid, 'SIGKILL')
        say({ type: 'event', event: { type: 'agent_start' } })
        say({ type: 'event', event: { type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }], stopReason: 'stop' } } })
        say({ type: 'event', event: { type: 'agent_end', messages: [] } })
        asked = true
        later()
      })
    `)
    const types = async (message: string) => {
      const found: string[] = []
      for await (const event of agent.chat(message)) if (['typed_error', 'text_complete'].includes(event.type)) found.push(event.type)
      return found
    }
    try {
      expect(await types('Say ok')).toEqual(['typed_error'])
      const beside = agent.runMiniCompletion('Beside it').catch(() => null)
      expect(await types('Go on')).toEqual(['text_complete'])
      expect(await beside).toBe('ok')
      expect(readFileSync(seen, 'utf8').trim().split('\n')).toEqual(['1 ready', '1 tools', '1 prompt', '2 ready', '2 tools', '2 prompt'])
    } finally {
      agent.destroy()
    }
  }, 20_000)

  it('a turn that read a text with U+2028 in it ends: its last message, which holds the text, is one line', async () => {
    const agent = agentRunning(`
      const say = message => process.stdout.write(JSON.stringify(message) + '\\n')
      say({ type: 'ready', sessionId: null })
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const { type, id } = JSON.parse(line)
        if (id && type !== 'prompt') say({ type: type + '_result', id, enabled: true, updated: true })
        if (type !== 'prompt') return
        const read = { role: 'toolResult', content: [{ type: 'text', text: 'first line\\u2028second line\\u2029third line' }] }
        say({ type: 'event', event: { type: 'agent_start' } })
        say({ type: 'event', event: { type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'one\\u2028two' }], stopReason: 'stop' } } })
        say({ type: 'event', event: { type: 'agent_end', messages: [read] } })
      })
    `)
    const events: { type: string; text?: string }[] = []
    const giveUp = setTimeout(() => agent.destroy(), 10_000)
    try {
      for await (const event of agent.chat('Say ok')) events.push(event as never)
    } finally {
      clearTimeout(giveUp)
      agent.destroy()
    }
    expect(events.filter(event => ['error', 'typed_error', 'text_complete', 'complete'].includes(event.type)).map(event => [event.type, event.text])).toEqual([['text_complete', 'one\u2028two'], ['complete', undefined]])
  }, 20_000)

  it('killed after it was ready, while the model answers: the turn says so and ends', async () => {
    const agent = agentRunning(`
      const say = message => process.stdout.write(JSON.stringify(message) + '\\n')
      say({ type: 'ready', sessionId: null })
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const { type, id } = JSON.parse(line)
        if (id && type !== 'prompt') say({ type: type + '_result', id, enabled: true, updated: true })
        if (type !== 'prompt') return
        say({ type: 'event', event: { type: 'agent_start' } })
        setTimeout(() => process.kill(process.pid, 'SIGKILL'), 50)
      })
    `)
    const events: { type: string; error?: { title: string } }[] = []
    try {
      for await (const event of agent.chat('Say ok')) events.push(event as never)
    } finally {
      agent.destroy()
    }
    expect(events.filter(event => event.type === 'typed_error').map(event => event.error?.title)).toEqual(['The agent stopped'])
  }, 10_000)

  const ended = (code: number | null, signal: string | null, stderr = '') => {
    const agent = agentRunning('')
    const events: { type: string; error?: { title: string; message: string; details?: string[]; canRetry: boolean } }[] = []
    Object.assign(agent, { _isProcessing: true, getRecentStderr: () => stderr, eventQueue: { enqueue: (event: never) => events.push(event), complete: () => {} } })
    agent.handleSubprocessExit(code, signal)
    return events
  }

  it('killed by the system: says that memory ran out and what helps, not a signal', () => {
    const [event] = ended(null, 'SIGKILL', 'Killed\n')
    expect(event).toMatchObject({ type: 'typed_error', error: { title: 'The agent stopped', canRetry: true } })
    expect(event!.error!.message).toContain('ran out of memory')
    expect(event!.error!.message).toContain('What it did so far is kept')
    expect(event!.error!.message).not.toContain('SIGKILL')
    expect(event!.error!.details).toBeUndefined()
  })

  it('a crash: names its end and the last error it wrote', () => {
    const [event] = ended(1, null, 'warn: x\nTypeError: boom\n')
    expect(event!.error!.message).toContain('(code 1)')
    expect(event!.error!.details).toEqual(['TypeError: boom'])
  })
})

describe('stderrErrorLine', () => {
  it('picks the last line naming an error, not the stack frames', () => {
    expect(stderrErrorLine('warn: x\nTypeError: boom\n    at a (b.js:1:1)\n    at c (d.js:2:2)\n')).toBe('TypeError: boom')
  })
  it('falls back to the last line, and to nothing for empty output', () => {
    expect(stderrErrorLine('starting\nKilled\n')).toBe('Killed')
    expect(stderrErrorLine('  \n')).toBeUndefined()
  })
})
