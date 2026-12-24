import { describe, it, expect } from 'bun:test'
import { canPause, canResume, canStop, formatParams, isJson } from '../workflow-run-state'

describe('workflow run controls', () => {
  it('offers Pause / Resume / Stop by status and liveness', () => {
    expect([canPause, canResume, canStop].map(f => f({ status: 'running', active: true }))).toEqual([true, false, true])
    expect([canPause, canResume, canStop].map(f => f({ status: 'paused', active: true }))).toEqual([false, true, true])
    expect([canPause, canResume, canStop].map(f => f({ status: 'interrupted', active: false }))).toEqual([false, true, false])
    expect([canPause, canResume, canStop].map(f => f({ status: 'completed', active: false }))).toEqual([false, false, false])
    expect([canPause, canResume, canStop].map(f => f({ status: 'verifying', active: true }))).toEqual([false, false, true])
  })

  it('formats params as key=value', () => {
    expect(formatParams({ files: 'a.ts, b.ts', n: 2, dry: false })).toBe('files=a.ts, b.ts n=2 dry=false')
  })

  it("tells a step's data from the text an agent wrote", () => {
    expect(isJson('{"score": 7}')).toBe(true)
    expect(isJson('\n["a.ts", "b.ts"]')).toBe(true)
    expect(isJson('1. **Edit one file**')).toBe(false)
    expect(isJson('[ResultCode.java](mall-common/ResultCode.java) needs one constant')).toBe(false)
    expect(isJson('42')).toBe(false)
  })
})
