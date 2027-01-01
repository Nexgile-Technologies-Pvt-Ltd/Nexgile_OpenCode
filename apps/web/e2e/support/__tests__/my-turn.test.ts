/** One after the other, although the workers of a run are processes of their own (`my-turn.ts`). */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { myTurn } from '../my-turn.ts'

let folder = ''
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'my-turn-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))
/** A process that lives as long as this test, and is not this one. */
const OTHER = process.ppid
const file = () => join(folder, 'nexgile-e2e-machine')

describe('the turn of a test', () => {
  test('the second one waits until the first one gives it back, and hears how long', async () => {
    const giveBack = await myTurn('machine', undefined, { folder, pid: OTHER })
    const waited: number[] = []
    let hasIt = false
    const second = myTurn('machine', (ms) => void waited.push(ms), { folder }).then((end) => ((hasIt = true), end))
    await Bun.sleep(1_200)
    expect(hasIt).toBe(false)
    expect(waited.length).toBeGreaterThanOrEqual(1)
    giveBack()
    ;(await second)()
    expect(existsSync(file())).toBe(false)
  })

  test('another name waits for nobody', async () => {
    await myTurn('machine', undefined, { folder, pid: OTHER })
    ;(await myTurn('printer', undefined, { folder }))()
  })

  test('a process that ended, and this one after a test that never gave it back, do not hold it', async () => {
    const ended = Bun.spawn(['true'])
    await ended.exited
    await myTurn('machine', undefined, { folder, pid: ended.pid })
    await myTurn('machine', undefined, { folder })
    ;(await myTurn('machine', undefined, { folder }))()
  })

  test('one that ended while it took the turn holds it for some seconds only', async () => {
    writeFileSync(file(), '')
    const old = new Date(Date.now() - 60_000)
    utimesSync(file(), old, old)
    ;(await myTurn('machine', undefined, { folder }))()
  })
})
