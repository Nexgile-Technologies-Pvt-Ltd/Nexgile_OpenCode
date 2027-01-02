/** A program tidies up before its container is full, and not when that helps nobody. */
import { afterEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memoryOfContainer, roomInContainer } from '../memory.ts'
import { tidiesInTime } from '../tidy.ts'

const MB = 1024 * 1024
/** A container of 1,000 MB with a program in it that only grows, and something else. */
const box = { program: 300, others: 0, needed: 300, tidied: 0, looks: 0, tookMs: 0 }
let end: () => void = () => {}
afterEach(() => end())

function begin(limit: number | null = 1_000): void {
  Object.assign(box, { program: 300, others: 0, needed: 300, tidied: 0, looks: 0, tookMs: 0 })
  end = tidiesInTime({
    lookMs: 1,
    used: () => box.program * MB,
    memory: async () => (box.looks++, limit === null ? null : { most: limit * MB, left: (limit - box.program - box.others) * MB }),
    tidy: () => {
      box.tidied++
      box.program = box.needed
      Bun.sleepSync(box.tookMs)
    },
  })
}
const looks = async (more: number): Promise<void> => {
  for (const until = box.looks + more; box.looks < until; ) await Bun.sleep(1)
}

test('with enough left it does nothing, and with little left it tidies up once', async () => {
  begin()
  box.program = 640
  await looks(5)
  expect(box.tidied).toBe(0)
  box.program = 660
  await looks(5)
  expect(box).toMatchObject({ tidied: 1, program: 300 })
  box.program = 700
  await looks(5)
  expect(box.tidied).toBe(2)
})

test('when others fill the container, or all of it is needed, it does not try again and again', async () => {
  begin()
  Object.assign(box, { needed: 720, program: 760 })
  await looks(10)
  expect(box.tidied).toBe(1)
  Object.assign(box, { program: 765 })
  await looks(10)
  expect(box.tidied).toBe(1)
  Object.assign(box, { program: 771, others: 200 })
  await looks(10)
  expect(box.tidied).toBe(2)
})

test('it rests for twenty times as long as it took, and for five times when hardly anything is left', async () => {
  begin()
  Object.assign(box, { program: 700, tookMs: 20 })
  const grows = async (program: number, others: number): Promise<number> => {
    for (const from = box.tidied; box.tidied === from; ) await Bun.sleep(1)
    const at = performance.now()
    Object.assign(box, { program, others })
    for (const from = box.tidied; box.tidied === from; ) await Bun.sleep(1)
    return performance.now() - at
  }
  expect(await grows(700, 0)).toBeWithin(390, 800)
  box.program = 700
  expect(await grows(700, 200)).toBeWithin(95, 380)
})

test('without a limit nobody looks twice, and after the end nobody looks', async () => {
  begin(null)
  await Bun.sleep(30)
  expect(box.looks).toBe(1)
  begin()
  await looks(2)
  end()
  await Bun.sleep(10)
  const { looks: before } = box
  await Bun.sleep(20)
  expect(box.looks).toBe(before)
})

test('the container says how much it may have and what is left, the files that give way at once not counted', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'container-'))
  try {
    expect(await memoryOfContainer(folder)).toBeNull()
    await Promise.all([writeFile(join(folder, 'memory.max'), '1000\n'), writeFile(join(folder, 'memory.current'), '700\n'), writeFile(join(folder, 'memory.stat'), 'anon 500\ninactive_file 120\nactive_file 30\n')])
    expect(await memoryOfContainer(folder)).toEqual({ most: 1_000, left: 450 })
    expect(await roomInContainer(folder)).toBe(450)
    await writeFile(join(folder, 'memory.max'), 'max\n')
    expect(await memoryOfContainer(folder)).toBeNull()
    await mkdir(join(folder, 'memory'))
    await Promise.all([writeFile(join(folder, 'memory/memory.limit_in_bytes'), '2000\n'), writeFile(join(folder, 'memory/memory.usage_in_bytes'), '900\n'), writeFile(join(folder, 'memory/memory.stat'), 'total_inactive_file 100\n')])
    expect(await memoryOfContainer(folder)).toEqual({ most: 2_000, left: 1_200 })
  } finally {
    await rm(folder, { recursive: true })
  }
})
