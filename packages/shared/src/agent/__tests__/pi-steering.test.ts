/**
 * Messages steered into a running Pi turn that the model has not read come back to the host on a
 * Stop (takePendingSteers), and leave the subprocess's queue so a later prompt does not carry them.
 * Found in QA (2026-11-28): with DeepSeek, a message sent while the agent wrote and then Stop was
 * neither answered nor returned to the box, and reached the model only with the next message.
 */
import { afterEach, describe, expect, it } from 'bun:test'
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
