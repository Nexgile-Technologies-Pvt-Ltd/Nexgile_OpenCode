/**
 * RUN-08 step 3: OPS-16's switched-off features inside the runner, from the heartbeat answer's `disabledFeatures`.
 * False until an answer lists a key and after an answer leaves it out; listeners hear of changes only.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { disabledFeatures, isFeatureDisabled, onDisabledFeaturesChanged, resetDisabledFeatures, setDisabledFeatures, TASKS_START_FEATURE } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'

const lines: string[] = []
let restore = () => {}
beforeAll(() => { restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restore())
afterEach(() => {
  resetDisabledFeatures()
  lines.length = 0
})

describe('RUN-08 disabled features', () => {
  it('nothing is switched off before an answer, nor by an answer without the field', () => {
    expect(isFeatureDisabled(TASKS_START_FEATURE)).toBe(false)
    setDisabledFeatures(undefined)
    expect(disabledFeatures()).toEqual([])
    expect(lines).toEqual([])
  })

  it('keeps the last list: on while listed, off once left out; each change is one runner.features line', () => {
    setDisabledFeatures(['cloud.tasks.start', 'cloud.terminal'])
    expect(isFeatureDisabled('cloud.tasks.start')).toBe(true)
    expect(isFeatureDisabled('cloud.terminal')).toBe(true)
    expect(isFeatureDisabled('cloud.browser_tool')).toBe(false)
    expect(disabledFeatures()).toEqual(['cloud.tasks.start', 'cloud.terminal'])
    // The same list again (in another order) changes nothing
    setDisabledFeatures(['cloud.terminal', 'cloud.tasks.start'])
    setDisabledFeatures([])
    expect(isFeatureDisabled('cloud.tasks.start')).toBe(false)
    expect(lines.filter(l => l.includes('runner.features'))).toHaveLength(2)
    expect(lines[0]).toContain('WARN')
    expect(lines[0]).toContain('"disabled":["cloud.tasks.start","cloud.terminal"]')
  })

  it('listeners hear each change once; a listener that throws does not stop the others; removal works', () => {
    const heard: string[][] = []
    const off = onDisabledFeaturesChanged(set => heard.push([...set].sort()))
    onDisabledFeaturesChanged(() => { throw new Error('boom') })
    setDisabledFeatures(['cloud.tasks.start'])
    setDisabledFeatures(['cloud.tasks.start'])
    setDisabledFeatures([])
    expect(heard).toEqual([['cloud.tasks.start'], []])
    expect(lines.some(l => l.includes('listener_failed'))).toBe(true)
    off()
    setDisabledFeatures(['x'])
    expect(heard).toHaveLength(2)
  })

  it('ignores entries that are not keys (empty, too long, not strings)', () => {
    setDisabledFeatures(['', 'k'.repeat(101), 42 as unknown as string, 'cloud.signin'])
    expect(disabledFeatures()).toEqual(['cloud.signin'])
  })
})
