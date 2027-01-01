/**
 * Messages steered into a running Pi turn that the model has not read come back to the host on a
 * Stop (takePendingSteers), and leave the subprocess's queue so a later prompt does not carry them.
 * Found in QA (2026-11-28): with DeepSeek, a message sent while the agent wrote and then Stop was
 * neither answered nor returned to the box, and reached the model only with the next message.
 * They come back at the normal end of a turn too (`steer_undelivered`, #846): a message sent while the
 * model gave its last reply was forgotten, and the thread was never answered.
 */
import { afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { ensureConfigDir } from '../../config/storage.ts'
import { PiAgent } from '../pi-agent.ts'
import { PiSteerTracker } from '../pi-agent/steer-tracker.ts'
import { midTurnMessagesText } from '../core/mid-turn-messages.ts'

describe('PiSteerTracker', () => {
  it('returns a steer that is queued, and forgets one the model read', () => {
    const tracker = new PiSteerTracker()
    tracker.sent({ message: 'first', messageId: 'a', text: 'T1' })
    tracker.sent({ message: 'second', messageId: 'b', text: 'T2' })
    tracker.queueUpdate(['T1', 'T2'])
    // The loop took T1: it was delivered
    tracker.queueUpdate(['T2'])
    expect(tracker.take()).toEqual([{ message: 'second', messageId: 'b', text: 'T2' }])
    expect(tracker.size).toBe(0)
  })

  it('keeps a steer not seen in the queue yet (still on its way to the subprocess)', () => {
    const tracker = new PiSteerTracker()
    tracker.sent({ message: 'first', text: 'T1' })
    tracker.queueUpdate([])
    expect(tracker.take()).toEqual([{ message: 'first', text: 'T1' }])
  })

  it('tells identical texts apart by count', () => {
    const tracker = new PiSteerTracker()
    tracker.sent({ message: 'same', messageId: 'a', text: 'T' })
    tracker.sent({ message: 'same', messageId: 'b', text: 'T' })
    tracker.queueUpdate(['T', 'T'])
    tracker.queueUpdate(['T'])
    expect(tracker.take().map(s => s.messageId)).toEqual(['a'])
  })

  it('ignores a malformed queue_update and starts empty after reset', () => {
    const tracker = new PiSteerTracker()
    tracker.sent({ message: 'x', text: 'X' })
    tracker.queueUpdate(undefined)
    expect(tracker.size).toBe(1)
    tracker.reset()
    expect(tracker.take()).toEqual([])
  })
})

const agents: PiAgent[] = []
function makeAgent(): any {
  const agent = new PiAgent({
    provider: 'pi', isHeadless: true,
    workspace: { id: 'pi-steer-test', name: 'Test', rootPath: '/tmp/pi-steer-test' } as any,
  })
  agents.push(agent)
  ;(agent as any).ensureSubprocess = async () => {}
  return agent
}
afterEach(() => { for (const agent of agents.splice(0)) agent.destroy() })

describe('PiAgent steering and Stop', () => {
  function runningAgent() {
    const agent = makeAgent()
    const sent: any[] = []
    agent.send = (msg: any) => { sent.push(msg) }
    agent._isProcessing = true
    // A stand-in for the child process (destroy() kills it after the test)
    agent.subprocess = { kill: () => true } as any
    return { agent, sent }
  }

  it('hands back a steer the model has not read and has the subprocess drop it', () => {
    const { agent, sent } = runningAgent()
    expect(agent.redirect('Also remember PINEAPPLE-42', { messageId: 'm1' })).toBe(true)
    const text = midTurnMessagesText([{ message: 'Also remember PINEAPPLE-42' }])
    expect(sent).toEqual([{ type: 'steer', message: text }])
    agent.handleSubprocessEvent({ type: 'queue_update', steering: [text], followUp: [] })

    expect(agent.takePendingSteers()).toEqual([{ message: 'Also remember PINEAPPLE-42', messageId: 'm1' }])
    expect(sent.at(-1)).toEqual({ type: 'drop_steers', texts: [text] })
    // Taken once: a second call hands back nothing and sends nothing
    sent.length = 0
    expect(agent.takePendingSteers()).toEqual([])
    expect(sent).toEqual([])
  })

  it('does not hand back a steer the model already read', () => {
    const { agent, sent } = runningAgent()
    agent.redirect('Answer this too', { messageId: 'm1' })
    const text = midTurnMessagesText([{ message: 'Answer this too' }])
    agent.handleSubprocessEvent({ type: 'queue_update', steering: [text], followUp: [] })
    agent.handleSubprocessEvent({ type: 'queue_update', steering: [], followUp: [] })
    sent.length = 0
    expect(agent.takePendingSteers()).toEqual([])
    expect(sent).toEqual([])
  })

  it('keeps who sent a steer (coordinator, app) for the host', () => {
    const { agent } = runningAgent()
    agent.redirect('Check the tests first', { messageId: 'm1', sender: 'coordinator' })
    expect(agent.takePendingSteers()).toEqual([{ message: 'Check the tests first', messageId: 'm1', sender: 'coordinator' }])
  })

  it('tells the model the note that goes with a steer, and gives it back with the steer', () => {
    const { agent, sent } = runningAgent()
    agent.redirect('Check the tests first', { messageId: 'm1', note: 'From Slack, #shop' })
    expect(sent.at(-1).message).toEndWith('(From Slack, #shop)\nCheck the tests first')
    expect(agent.takePendingSteers()).toEqual([{ message: 'Check the tests first', messageId: 'm1', note: 'From Slack, #shop' }])
  })

  it('tracks nothing for a refused steer', () => {
    const { agent, sent } = runningAgent()
    agent._isProcessing = false
    agent.forceAbort = () => {}
    expect(agent.redirect('too late')).toBe(false)
    sent.length = 0
    expect(agent.takePendingSteers()).toEqual([])
    expect(sent).toEqual([])
  })
})

describe('PiAgent steering and the end of a turn', () => {
  // A turn reads the default settings (config-defaults.json) before its prompt goes out
  beforeAll(() => ensureConfigDir())

  // Worded for the model as a message of the app, not of the person
  const text = midTurnMessagesText([{ message: 'The build failed', sender: 'app' }])

  /** One turn in which "The build failed" is steered in; `queues` is the SDK's steering queue as it changes after that. */
  async function turnWithSteer(queues: string[][]) {
    const agent = makeAgent()
    const sent: any[] = []
    agent.subprocess = { kill: () => true } as any
    agent.send = (msg: any) => {
      sent.push(msg)
      if (msg.type !== 'prompt') return
      agent.handleSubprocessEvent({ type: 'agent_start' })
      expect(agent.redirect('The build failed', { messageId: 'm1', sender: 'app' })).toBe(true)
      for (const steering of queues) agent.handleSubprocessEvent({ type: 'queue_update', steering, followUp: [] })
      agent.handleSubprocessEvent({ type: 'agent_end', messages: [], willRetry: false })
    }
    const events: any[] = []
    for await (const event of agent.chat('Say hello')) events.push(event)
    return { events, dropped: sent.filter(msg => msg.type === 'drop_steers') }
  }

  it('hands back a steer the model did not read any more, before the turn is complete', async () => {
    const { events, dropped } = await turnWithSteer([[text]])
    expect(events.slice(-2)).toEqual([
      { type: 'steer_undelivered', message: 'The build failed', messageId: 'm1', sender: 'app' },
      { type: 'complete' },
    ])
    // The subprocess forgets it, or the next prompt would carry it a second time
    expect(dropped).toEqual([{ type: 'drop_steers', texts: [text] }])
  })

  it('hands back a steer that was still on its way to the subprocess', async () => {
    const { events } = await turnWithSteer([])
    expect(events.map(event => event.type).slice(-2)).toEqual(['steer_undelivered', 'complete'])
  })

  it('hands back nothing when the model read the steer', async () => {
    const { events, dropped } = await turnWithSteer([[text], []])
    expect(events.at(-1)).toEqual({ type: 'complete' })
    expect(events.some(event => event.type === 'steer_undelivered')).toBe(false)
    expect(dropped).toEqual([])
  })
})

describe('PiAgent says when its program has a message', () => {
  beforeAll(() => ensureConfigDir())

  it('for the prompt and for each message sent into the turn, not for what the model writes, and not after the turn', async () => {
    const agent = makeAgent()
    const heard: string[] = []
    let now = 'before the prompt'
    const ended = (role: string) => agent.handleSubprocessEvent({ type: 'message_end', message: { role, content: [{ type: 'text', text: 'x' }] } })
    agent.subprocess = { kill: () => true } as any
    agent.send = (msg: any) => {
      if (msg.type !== 'prompt') return
      agent.handleSubprocessEvent({ type: 'agent_start' })
      now = 'the prompt'
      ended('user')
      now = 'the answer'
      ended('assistant')
      now = 'the message sent into the turn'
      ended('user')
      agent.handleSubprocessEvent({ type: 'agent_end', messages: [], willRetry: false })
    }
    for await (const _event of agent.chat('Say hello', undefined, { onPromptHeard: () => { heard.push(now) } })) { /* to its end */ }
    now = 'after the turn'
    ended('user')
    expect(heard).toEqual(['the prompt', 'the message sent into the turn'])
  })
})
