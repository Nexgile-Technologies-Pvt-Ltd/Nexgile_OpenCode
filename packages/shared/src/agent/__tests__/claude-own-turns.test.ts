/**
 * Turns that the Claude program begins by itself, with the program itself and a made-up model: it does when a command in the background ended.
 * The app asked about that command once more, and everything after it was off by one: whoever wrote while the program was at it got the answer
 * to the message before, and the answer to the last one never came.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { removeFolder } from '../../utils/remove-folder.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { getDefaultOptions } from '../options.ts'

let root: string
let model: ReturnType<typeof Bun.serve>
/** What the model was asked, and what it waits for before it answers. */
let asked: string[] = []
let holds: Promise<void> | null = null
const agents: Array<{ teardownPersistentQuery(reason: string): void }> = []

const textsOf = (messages: Array<{ role: string; content: string | Array<{ type: string; text?: string }> }>) =>
  messages.filter(({ role }) => role === 'user').flatMap(({ content }) => (typeof content === 'string' ? [content] : content.map((part) => part.text ?? '')))
    // What the program adds of its own, except the notice that a command ended
    .filter((text) => text && (text.includes('<task-notification>') || !text.startsWith('<system-reminder>')))
const shortOf = (text: string) => (text.includes('<task-notification>') ? `NOTICE ${/<summary>(.*?)<\/summary>/s.exec(text)?.[1] ?? ''}` : text)

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'own-turns-')))
  model = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!request.url.includes('/messages')) return new Response('{}', { status: 404 })
      const body = await request.json() as { model: string; stream?: boolean; tools?: unknown[]; messages: Parameters<typeof textsOf>[0] }
      const question = shortOf(textsOf(body.messages).at(-1) ?? '')
      const answersTool = question.startsWith('Start') && JSON.stringify(body.messages).includes('"tool_result"')
      // The title of the chat is asked for beside it, with no tools
      if ((body.tools?.length ?? 0) < 5) return Response.json({ id: 'm', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'Title' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })
      asked.push(answersTool ? 'RESULT' : question)
      if (!question.startsWith('Start')) await holds
      const command = !answersTool && /^Start (.*)$/.exec(question)?.[1]
      const events = [
        { type: 'message_start', message: { id: `message-${asked.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: command ? { type: 'tool_use', id: `tool-${asked.length}`, name: 'Bash', input: {} } : { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: command ? { type: 'input_json_delta', partial_json: JSON.stringify({ command, description: command, run_in_background: true }) } : { type: 'text_delta', text: answersTool ? 'It runs.' : `About ${question}` } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: command ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } },
        { type: 'message_stop' },
      ]
      return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
    },
  })
})
afterAll(async () => {
  await model.stop(true)
  await removeFolder(root)
})
afterEach(() => {
  asked = []
  holds = null
  for (const agent of agents.splice(0)) agent.teardownPersistentQuery('test')
})

/** A chat with its live program. `turn` gives the texts that the chat shows of it. */
function chat() {
  const agent = Object.create(ClaudeAgent.prototype)
  Object.assign(agent, {
    debug: () => {}, config: {}, pendingSteers: { pause: () => {} }, persistentInput: null, persistentIterator: null, persistentConsumerIterator: null, persistentAbortController: null, currentQuery: null,
    activeTurnChannel: null, stoppedTurn: null, turnPrompt: null, ownTurn: null, tellsWhoseTurn: false, eventAdapter: { wasLaunchedByMainAgent: () => true, ranInForeground: () => false },
  })
  agents.push(agent)
  const told: string[] = []
  agent.setBackgroundEventSink((event: { type: string }) => told.push(event.type))
  agent.setOwnTurnSink(() => told.push('own turn'))
  const options: Options = {
    ...getDefaultOptions({ ANTHROPIC_API_KEY: 'sk-made-up', ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', HOME: root, USERPROFILE: root, CLAUDE_CONFIG_DIR: join(root, '.claude') }, undefined, root, root),
    cwd: root, model: 'claude-haiku-5-5', plugins: [], tools: { type: 'preset', preset: 'claude_code' }, stderr: () => {},
    canUseTool: async (_name, input) => ({ behavior: 'allow', updatedInput: input }),
  }
  const turn = async (text: string, goesOn = false): Promise<string[]> => {
    const shown: string[] = []
    const stream = await agent.beginPersistentTurn({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }, options, {}, goesOn) as AsyncIterable<SDKMessage>
    for await (const message of stream) if (message.type === 'assistant') for (const part of message.message.content) if (part.type === 'text') shown.push(part.text)
    return shown
  }
  const until = async (is: () => boolean) => {
    for (const end = Date.now() + 15_000; !is(); await Bun.sleep(10)) if (Date.now() > end) throw new Error(`waited in vain: ${JSON.stringify({ told, asked })}`)
  }
  return { agent, told, turn, until }
}
const ENDED = 'NOTICE Background command "sleep 1" completed (exit code 0)'
function hold(): () => void {
  let open = () => {}
  holds = new Promise((resolve) => { open = resolve })
  return open
}

describe('a turn that the Claude program begins by itself', () => {
  it('is shown, asked about once only, and every later question gets its own answer', async () => {
    const { agent, told, turn, until } = chat()
    expect(await turn('Start sleep 1')).toEqual(['It runs.'])
    await until(() => told.includes('own turn'))
    expect(told).toContain('task_completed')
    // What was to go with a message that is not sent waits for the next one
    agent.notesOfTurn = 'The mode is Plan now.'
    expect(await turn('The command ended. Report it.', true)).toEqual([`About ${ENDED}`])
    expect(agent.unsaidNotes).toBe('The mode is Plan now.')
    expect(await turn('What is two plus two?')).toEqual(['About What is two plus two?'])
    expect(await turn('And three plus three?')).toEqual(['About And three plus three?'])
    expect(asked).toEqual(['Start sleep 1', 'RESULT', ENDED, 'What is two plus two?', 'And three plus three?'])
    expect(agent.hasOwnTurn()).toBe(false)
    expect(agent.hasIdleProcess()).toBe(true)
  }, 40_000)

  it('is shown before the answer to a question that came while it ran, and the program is not idle meanwhile', async () => {
    const { agent, told, turn, until } = chat()
    await turn('Start sleep 1')
    const open = hold()
    await until(() => told.includes('own turn'))
    expect(agent.hasIdleProcess()).toBe(false)
    const shown = turn('What is two plus two?')
    await Bun.sleep(200)
    open()
    expect(await shown).toEqual([`About ${ENDED}`, 'About What is two plus two?'])
    expect(await turn('And three plus three?')).toEqual(['About And three plus three?'])
  }, 40_000)

  it('a question that is stopped while it waits behind one stays stopped, and the next gets its own answer', async () => {
    const { agent, told, turn, until } = chat()
    await turn('Start sleep 1')
    hold()
    await until(() => told.includes('own turn'))
    const shown = turn('What is two plus two?')
    await Bun.sleep(200)
    expect(agent.stopTurn()).toBe(true)
    expect((await shown).join()).not.toContain('two plus two')
    holds = null
    await until(() => agent.stoppedTurn === null)
    expect(await turn('And three plus three?')).toEqual(['About And three plus three?'])
    expect(told.filter((one) => one === 'own turn')).toHaveLength(1)
  }, 40_000)

  it('a command of the program itself ends like any turn', async () => {
    const { turn } = chat()
    await turn('Hello')
    await turn('/compact')
    expect(await turn('What is two plus two?')).toEqual(['About What is two plus two?'])
  }, 40_000)

  it('the message of the app is sent where the program begins none', async () => {
    const { turn } = chat()
    await turn('Hello')
    expect(await turn('Something in the background has news.', true)).toEqual(['About Something in the background has news.'])
  }, 40_000)
})
