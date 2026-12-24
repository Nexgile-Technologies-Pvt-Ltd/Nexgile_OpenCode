import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { forgetIconReads, MISSING_KEPT_MS, readIconFile } from '../icon-reads'

const originalWindow = globalThis.window
let asked: string[] = []
let files: Record<string, string | null | Error> = {}

beforeEach(() => {
  asked = []
  files = {}
  forgetIconReads()
  ;(globalThis as unknown as { window: unknown }).window = {
    electronAPI: {
      readWorkspaceImage: async (_workspaceId: string, path: string) => {
        asked.push(path)
        const file = files[path] ?? null
        if (file instanceof Error) throw file
        return file
      },
    },
  }
})
afterEach(() => { (globalThis as unknown as { window: unknown }).window = originalWindow })

describe('readIconFile', () => {
  it('asks once for a status that stands on every row of a list', async () => {
    const rows = await Promise.all(Array.from({ length: 11 }, () => readIconFile('w1', 'statuses/icons/todo.svg')))
    expect(rows).toEqual(Array(11).fill(null))
    // A row that comes into view later
    await readIconFile('w1', 'statuses/icons/todo.svg')
    expect(asked).toEqual(['statuses/icons/todo.svg'])
  })

  it('keeps workspaces apart', async () => {
    await Promise.all([readIconFile('w1', 'icon.svg'), readIconFile('w2', 'icon.svg')])
    expect(asked).toHaveLength(2)
  })

  it('finds an icon that was added later', async () => {
    let time = 0
    expect(await readIconFile('w1', 'icon.svg', () => time)).toBeNull()
    files['icon.svg'] = '<svg/>'
    expect(await readIconFile('w1', 'icon.svg', () => time)).toBeNull()
    time = MISSING_KEPT_MS
    expect(await readIconFile('w1', 'icon.svg', () => time)).toBe('<svg/>')
    // Its content is the icon cache's to keep: a changed file is read again
    files['icon.svg'] = '<svg id="2"/>'
    expect(await readIconFile('w1', 'icon.svg', () => time)).toBe('<svg id="2"/>')
  })

  it('finds it at once after the icons were told to be read again', async () => {
    await readIconFile('w1', 'icon.svg')
    files['icon.svg'] = '<svg/>'
    forgetIconReads()
    expect(await readIconFile('w1', 'icon.svg')).toBe('<svg/>')
  })

  it('tries a read that failed again', async () => {
    files['icon.svg'] = new Error('the connection closed')
    await expect(readIconFile('w1', 'icon.svg')).rejects.toThrow('closed')
    files['icon.svg'] = '<svg/>'
    expect(await readIconFile('w1', 'icon.svg')).toBe('<svg/>')
  })
})
