import { describe, it, expect } from 'bun:test'
import { canPause, canResume, canStop, formatParams } from '../workflow-run-state'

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
})
