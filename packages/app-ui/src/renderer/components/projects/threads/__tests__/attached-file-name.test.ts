import { describe, expect, it } from 'bun:test'
import { attachedFileName } from '../attached-file-name'

describe('the name on an attached file', () => {
  it('is the last part of its path', () => {
    expect(attachedFileName('/data/workspace/.nexgile/uploads/a1b2/Größe & Kosten 🚀.csv')).toBe('Größe & Kosten 🚀.csv')
    expect(attachedFileName('C:\\Users\\olga\\plan.csv')).toBe('plan.csv')
  })

  it('of a pasted picture leaves out the time and the characters it is stored under (#1115)', () => {
    expect(attachedFileName('/data/projects/cortex/threads/pasted/2026-12-24T12-58-19-966Z-a72d4c-pasted-image-1.png')).toBe('pasted-image-1.png')
    expect(attachedFileName('C:\\ws\\threads\\pasted\\2026-12-24T12-58-19-966Z-a72d4c-screen.png')).toBe('screen.png')
  })

  it("keeps a file's own time in its name", () => {
    expect(attachedFileName('/data/logs/2026-12-24T12-58-19-966Z-a72d4c-ingester.log')).toBe('2026-12-24T12-58-19-966Z-a72d4c-ingester.log')
  })
})
