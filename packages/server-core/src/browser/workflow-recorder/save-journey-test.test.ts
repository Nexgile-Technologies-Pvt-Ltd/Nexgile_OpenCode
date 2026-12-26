import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveJourneyTest } from './index'
import type { RecordedStep } from '@nexgile/shared/browser-workflow/types'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

const steps: RecordedStep[] = [{ type: 'navigate', url: 'https://shop.example.test/report', at: 0 }]

function folder(): string {
  const made = mkdtempSync(join(tmpdir(), 'journey-'))
  folders.push(made)
  return made
}

describe('saving a recorded test', () => {
  it('takes a name without Latin letters: the file has its usual name, the test keeps the person\'s', () => {
    const at = folder()
    const first = saveJourneyTest(at, { name: '日报 😀', steps })
    expect(first.relative).toBe('e2e/recorded-journey.spec.ts')
    expect(readFileSync(first.path, 'utf8')).toContain("test('日报 😀'")
    expect(saveJourneyTest(at, { name: '月报', steps }).relative).toBe('e2e/recorded-journey-2.spec.ts')
  })

  it('numbers a second test of the same name, also of one that fills the file name', () => {
    const at = folder()
    const long = 'a name that is much longer than the sixty letters a file may have here'
    const first = saveJourneyTest(at, { name: long, steps }).relative
    expect(saveJourneyTest(at, { name: long, steps }).relative).toBe(first.replace('.spec.ts', '-2.spec.ts'))
  })

  it('asks for a name when there is none', () => {
    expect(() => saveJourneyTest(folder(), { name: '  ', steps })).toThrow('Give the test a name')
  })
})
