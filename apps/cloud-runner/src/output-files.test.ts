import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keepOutputFilesSmall, sweepOutputFiles } from './output-files.ts'

let folder: string
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'output-files-')) })
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const NOW = Date.now()
/** A file of the engine; `n` makes its name, `age` in seconds. */
const output = (n: number, bytes: number, age: number, name = `pi-bash-${n.toString(16).padStart(16, '0')}.log`) => {
  const path = join(folder, name)
  writeFileSync(path, 'x'.repeat(bytes))
  utimesSync(path, NOW / 1000 - age, NOW / 1000 - age)
  return path
}
const sweep = (mostBytes: number) => sweepOutputFiles({ folder, mostBytes, youngMs: 15_000, now: NOW })

describe('sweepOutputFiles', () => {
  test('keeps the newest files within the room there is, and takes the others away', () => {
    const [newest, second, third, oldest] = [output(1, 100, 20), output(2, 100, 30), output(3, 100, 40), output(4, 100, 50)]
    expect(sweep(250)).toBe(2)
    expect([newest, second, third, oldest].map(existsSync)).toEqual([true, true, false, false])
    expect(sweep(250)).toBe(0)
  })

  test('a file that the agent was told of a moment ago stays, however large it is, and leaves no room to the older ones', () => {
    const [young, old] = [output(1, 1_000, 5), output(2, 10, 60)]
    expect(sweep(100)).toBe(1)
    expect([young, old].map(existsSync)).toEqual([true, false])
  })

  test('touches nothing but the files of the engine: not those of the person, not a folder, not where a link leads', () => {
    const outside = mkdtempSync(join(tmpdir(), 'output-files-outside-'))
    try {
      const target = join(outside, 'kept.txt')
      writeFileSync(target, 'x'.repeat(500))
      const others = ['build.log', 'pi-bash-1.log', 'pi-bash-000000000000000g.log', 'my-pi-bash-0000000000000001.log', 'pi-bash-0000000000000001.log.bak.gz'].map((name, n) => output(n, 500, 600, name))
      const directory = join(folder, 'pi-bash-00000000000000aa')
      mkdirSync(directory)
      symlinkSync(target, join(folder, 'pi-bash-00000000000000ab.log'))
      expect(sweep(0)).toBe(0)
      expect([...others, directory, target].map(existsSync)).toEqual(Array.from({ length: 7 }, () => true))
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  test('a folder that is not there is no mistake', () => {
    expect(sweepOutputFiles({ folder: join(folder, 'none') })).toBe(0)
  })
})

test('it looks again and again, says how many went, and stops when it is told to', async () => {
  const told: number[] = []
  const stop = keepOutputFilesSmall(gone => told.push(gone), { folder, mostBytes: 0, youngMs: 0 }, 10)
  const first = output(1, 10, 60)
  for (let i = 0; i < 200 && existsSync(first); i++) await Bun.sleep(5)
  await Bun.sleep(20)
  stop()
  const later = output(2, 10, 60)
  await Bun.sleep(50)
  expect({ told, later: existsSync(later) }).toEqual({ told: [1], later: true })
})
