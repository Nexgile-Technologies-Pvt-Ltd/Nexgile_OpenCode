import { describe, expect, test } from 'bun:test'
import { microphoneProblem, SoundAsleep } from '../microphone'
import { soundBegins } from '../sound-begins'

const context = (state: AudioContextState, resume: () => Promise<void> = () => new Promise(() => {})) => ({ state, resume })

describe('the sound of a page begins', () => {
  test('at once where it goes already, and nothing is asked', async () => {
    let asked = 0
    await soundBegins(context('running', async () => void asked++), new AbortController().signal, 1)
    expect(asked).toBe(0)
  })

  test('when the browser lets it', async () => {
    const one = context('suspended', async () => { one.state = 'running' })
    await soundBegins(one, new AbortController().signal, 1)
    expect(one.state).toBe('running')
  })

  test('a browser that never answers, as Firefox without a loudspeaker, is a problem with a name of its own', async () => {
    const error = await soundBegins(context('suspended'), new AbortController().signal, 5).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(SoundAsleep)
    expect(microphoneProblem(error)).toBe('asleep')
  })

  test('a browser that began without an answer is no problem', async () => {
    const one = context('suspended')
    setTimeout(() => { one.state = 'running' }, 1)
    await soundBegins(one, new AbortController().signal, 20)
    expect(one.state).toBe('running')
  })

  test('what the browser throws goes on', async () => {
    await expect(soundBegins(context('suspended', () => Promise.reject(new DOMException('no', 'NotAllowedError'))), new AbortController().signal, 5)).rejects.toThrow('no')
  })

  test('whoever stops the dictation meanwhile waits no longer', async () => {
    const stopped = new AbortController()
    const waits = soundBegins(context('suspended'), stopped.signal, 60_000)
    stopped.abort()
    await waits
  })
})
