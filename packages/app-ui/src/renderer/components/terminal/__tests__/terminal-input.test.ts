/**
 * WEB-08: the terminal's keys are sent under the gateway's message limit (PLT-08: 50 a second, a burst of 200).
 */
import { describe, expect, test } from 'bun:test'
import { TYPED_KEPT_MS, WEB_TERMINAL_INPUT_INTERVAL_MS, createTerminalInput } from '../terminal-input'

function setup(intervalMs = WEB_TERMINAL_INPUT_INTERVAL_MS, maxBytes?: number) {
  let clock = 1_000
  const sent: Array<{ at: number; data: string }> = []
  const timers = new Map<number, { at: number; callback: () => void }>()
  let next = 1
  const input = createTerminalInput({
    send: data => { sent.push({ at: clock, data }) },
    intervalMs,
    maxBytes,
    now: () => clock,
    setTimer: (callback, ms) => { const id = next++; timers.set(id, { at: clock + ms, callback }); return id },
    clearTimer: id => { timers.delete(id as number) },
  })
  /** Moves the clock on by `ms`, running the timers due meanwhile in order */
  const advance = (ms: number) => {
    const end = clock + ms
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      timers.delete(due[0])
      clock = Math.max(clock, due[1].at)
      due[1].callback()
    }
    clock = end
  }
  return { input, sent, timers, advance }
}

describe('terminal input', () => {
  test('a single key goes out at once', () => {
    const t = setup()
    t.input.write('a')
    expect(t.sent).toEqual([{ at: 1_000, data: 'a' }])
    expect(t.timers.size).toBe(0)
  })

  test('keys sooner than the interval wait and go together, in order, at its end', () => {
    const t = setup()
    t.input.write('e')
    t.advance(5)
    t.input.write('c')
    t.advance(5)
    t.input.write('h')
    t.input.write('o')
    expect(t.sent.map(s => s.data)).toEqual(['e'])
    t.advance(40)
    expect(t.sent).toEqual([{ at: 1_000, data: 'e' }, { at: 1_050, data: 'cho' }])
  })

  test('a 1,000-key burst at 1 ms a key is at most 20 writes a second, and nothing is lost', () => {
    const t = setup()
    const typed = Array.from({ length: 1_000 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('')
    for (const key of typed) {
      t.input.write(key)
      t.advance(1)
    }
    t.advance(100)
    expect(t.sent.map(s => s.data).join('')).toBe(typed)
    for (const { at } of t.sent) {
      expect(t.sent.filter(s => s.at > at - 1_000 && s.at <= at).length).toBeLessThanOrEqual(20)
    }
  })

  test('a key after a quiet interval goes out at once again', () => {
    const t = setup()
    t.input.write('a')
    t.input.write('b')
    t.advance(50)
    t.advance(60)
    t.input.write('c')
    expect(t.sent.map(s => [s.at, s.data])).toEqual([[1_000, 'a'], [1_050, 'b'], [1_110, 'c']])
  })

  test('no write is over the runner\'s limit in bytes, also when what waits and the next key are together', () => {
    const t = setup(WEB_TERMINAL_INPUT_INTERVAL_MS, 10)
    t.input.write('1')
    t.input.write('2345')
    t.input.write('é'.repeat(4))
    t.advance(100)
    expect(t.sent).toEqual([{ at: 1_000, data: '1' }, { at: 1_050, data: '2345éé' }, { at: 1_100, data: 'éé' }])
  })

  // 5,000 pasted lines are more than one write may carry: the runner refused them, and the terminal stayed empty without a word
  test('a large paste goes out whole, in parts of at most the limit, 20 a second, and what is typed after it comes after it', () => {
    const t = setup()
    const paste = Array.from({ length: 5_000 }, (_, i) => `line ${i} äöü 😀 ${'x'.repeat(20)}`).join('\n')
    t.input.write(paste)
    t.input.write('\x04')
    t.advance(5_000)
    expect(t.sent.map(s => s.data).join('')).toBe(`${paste}\x04`)
    expect(t.sent.length).toBeGreaterThan(2)
    for (const [i, { at, data }] of t.sent.entries()) {
      expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64 * 1024)
      expect(data.isWellFormed()).toBe(true)
      expect(at).toBe(1_000 + i * WEB_TERMINAL_INPUT_INTERVAL_MS)
    }
    expect(t.timers.size).toBe(0)
  })

  test('a view that goes away in the middle of a large paste sends the rest at once', () => {
    const t = setup(WEB_TERMINAL_INPUT_INTERVAL_MS, 4)
    t.input.write('123456789')
    t.input.dispose()
    expect(t.sent.map(s => s.data)).toEqual(['1234', '5678', '9'])
    expect(t.timers.size).toBe(0)
  })

  test('a paste is one write; dispose sends what waits, and nothing after', () => {
    const t = setup()
    t.input.write('x')
    t.input.write('pasted text\r')
    t.input.dispose()
    t.input.write('late')
    t.advance(100)
    expect(t.sent.map(s => s.data)).toEqual(['x', 'pasted text\r'])
    expect(t.timers.size).toBe(0)
  })

  test('with interval 0 (the desktop) every key goes out as it comes', () => {
    const t = setup(0)
    for (const key of 'abc') t.input.write(key)
    expect(t.sent.map(s => s.data)).toEqual(['a', 'b', 'c'])
    expect(t.timers.size).toBe(0)
  })
})

/** A terminal behind a connection that can break: what its process got, as the runner counts it (`TypedPart`). */
function line({ intervalMs = WEB_TERMINAL_INPUT_INTERVAL_MS, counts = true } = {}) {
  let clock = 1_000
  let got = ''
  let last = 0
  let state: 'up' | 'down' = 'up'
  /** Parts on their way: whether the process gets them is decided when the connection breaks */
  const onTheirWay: Array<{ data: string; n: number; answer: () => void; fail: (error: Error) => void }> = []
  const timers = new Map<number, { at: number; callback: () => void }>()
  let next = 1
  let sends = 0
  const take = (data: string, n: number) => {
    if (counts && n <= last) return
    last = n
    got += data
  }
  const input = createTerminalInput({
    send: (data, n) => {
      sends++
      if (state === 'down') return Promise.reject(new Error('Not connected (channel: terminal:write)'))
      return new Promise<void>((resolve, reject) => { onTheirWay.push({ data, n, answer: resolve, fail: reject }) })
    },
    intervalMs,
    now: () => clock,
    setTimer: (callback, ms) => { const id = next++; timers.set(id, { at: clock + ms, callback }); return id },
    clearTimer: id => { timers.delete(id as number) },
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))
  return {
    input,
    settle,
    get got() { return got },
    get sends() { return sends },
    get waiting() { return onTheirWay.length },
    async advance(ms: number) {
      const end = clock + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        clock = Math.max(clock, due[1].at)
        due[1].callback()
        await settle()
      }
      clock = end
      await settle()
    },
    /** Everything on its way arrives and is answered */
    async answer() {
      for (const one of onTheirWay.splice(0)) { take(one.data, one.n); one.answer() }
      await settle()
    },
    /** The connection breaks: the first `arrived` parts had reached the process, and no answer comes back */
    async breaks(arrived: number) {
      state = 'down'
      for (const [i, one] of onTheirWay.splice(0).entries()) {
        if (i < arrived) take(one.data, one.n)
        one.fail(new Error('Connection lost'))
      }
      await settle()
    },
    /** There is a connection again, and the terminal was opened again on it */
    back() {
      state = 'up'
      return input.resume(counts ? last : undefined)
    },
    late(data: string, n: number) { take(data, n) },
  }
}

describe('a connection that breaks while somebody types', () => {
  const COMMAND = "for i in $(seq 1 300); do printf 't%d ' $i; sleep 0.5; done; echo\r"

  test.each([0, 1, 2, 3, 4])('the process gets every key once, in order, however many parts had arrived (%d of 4)', async (arrived) => {
    const t = line()
    for (const [i, key] of [...COMMAND].entries()) {
      if (i === 30) {
        expect(t.waiting).toBe(4)
        await t.breaks(arrived)
      }
      if (i === 50) expect(t.back()).toBe(true)
      t.input.write(key)
      await t.advance(5)
      if (i > 55) await t.answer()
    }
    await t.advance(200)
    await t.answer()
    expect(t.got).toBe(COMMAND)
  })

  test('while it is gone nothing goes out, and a part that comes late all the same is not typed twice', async () => {
    const t = line()
    t.input.write('a')
    await t.breaks(0)
    const sends = t.sends
    for (const key of 'bcd') { t.input.write(key); await t.advance(100) }
    expect(t.sends).toBe(sends)
    t.back()
    await t.answer()
    t.late('a', 1)
    await t.advance(100)
    await t.answer()
    expect(t.got).toBe('abcd')
  })

  test('it breaks again before the answers came: still every key once', async () => {
    const t = line()
    t.input.write('a')
    await t.advance(60)
    t.input.write('b')
    await t.breaks(1)
    t.input.write('c')
    t.back()
    await t.breaks(0)
    t.input.write('d')
    t.back()
    await t.advance(60)
    await t.answer()
    await t.advance(60)
    await t.answer()
    expect(t.got).toBe('abcd')
  })

  test('a runner that does not count: what certainly never left goes out, what may have arrived is not typed twice', async () => {
    const t = line({ counts: false })
    t.input.write('a')
    await t.advance(60)
    await t.breaks(1)
    expect(t.back()).toBe(true)
    await t.advance(60)
    expect(t.got).toBe('a')
    t.input.write('b')
    await t.advance(60)
    await t.answer()
    expect(t.got).toBe('ab')
    // gone before it was sent
    await t.breaks(0)
    t.input.write('c')
    await t.advance(60)
    t.input.write('d')
    t.back()
    await t.advance(60)
    await t.answer()
    expect(t.got).toBe('abcd')
  })

  test('what was typed more than a minute ago is thrown away, and the view is told; so is what was for another process', async () => {
    const t = line()
    t.input.write('a')
    await t.breaks(0)
    t.input.write('rm -r build\r')
    await t.advance(TYPED_KEPT_MS + 1)
    expect(t.back()).toBe(false)
    t.input.write('x')
    await t.answer()
    await t.breaks(0)
    t.input.write('y')
    expect(t.input.forget()).toBe(false)
    expect(t.input.forget()).toBe(true)
    await t.advance(100)
    expect(t.got).toBe('x')
  })

  test('a break without typing is nothing; a refusal keeps nothing and holds nothing up', async () => {
    const t = line()
    t.input.write('a')
    await t.answer()
    await t.breaks(0)
    expect(t.back()).toBe(true)
    let sent = ''
    const input = createTerminalInput({ send: async (data) => { sent += data; throw new Error('Input too large for one write') }, intervalMs: 0 })
    input.write('a')
    await t.settle()
    input.write('b')
    await t.settle()
    expect(sent).toBe('ab')
  })

  test('at most 40 parts wait for their answer: what is typed meanwhile goes together once one came', async () => {
    const t = line()
    for (let i = 0; i < 60; i++) { t.input.write(String(i % 10)); await t.advance(50) }
    expect(t.waiting).toBe(40)
    await t.answer()
    await t.advance(50)
    await t.answer()
    expect(t.got).toBe(Array.from({ length: 60 }, (_, i) => String(i % 10)).join(''))
  })
})
