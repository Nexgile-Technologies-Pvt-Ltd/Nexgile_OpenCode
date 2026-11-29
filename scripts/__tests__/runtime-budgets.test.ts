import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runtimeBudgetsFor, type RuntimeBudgetSection } from '../../apps/electron/e2e/support/runtime-budgets'

const COMMON: RuntimeBudgetSection = { coldStartToOnboardingMs: 10000, firstReplyMs: 6000, totalMemoryMb: 1400 }

describe('runtimeBudgetsFor', () => {
  it('uses the common numbers when the OS has no override', () => {
    expect(runtimeBudgetsFor(COMMON, 'linux')).toEqual({ budgets: { coldStartToOnboardingMs: 10000, firstReplyMs: 6000, totalMemoryMb: 1400 }, overridden: [] })
  })

  it("applies only this OS's overrides and says which", () => {
    const runtime: RuntimeBudgetSection = { ...COMMON, byPlatform: { win32: { coldStartToOnboardingMs: 15000 }, darwin: { totalMemoryMb: 1800 } } }
    expect(runtimeBudgetsFor(runtime, 'win32')).toEqual({ budgets: { coldStartToOnboardingMs: 15000, firstReplyMs: 6000, totalMemoryMb: 1400 }, overridden: ['coldStartToOnboardingMs'] })
    expect(runtimeBudgetsFor(runtime, 'darwin')).toEqual({ budgets: { coldStartToOnboardingMs: 10000, firstReplyMs: 6000, totalMemoryMb: 1800 }, overridden: ['totalMemoryMb'] })
    expect(runtimeBudgetsFor(runtime, 'linux').overridden).toEqual([])
  })

  it('skips $-keys (reasons) in the section and in an override', () => {
    const runtime = { ...COMMON, $comment: 'why', byPlatform: { win32: { $why: 'measured 6,100 ms median', coldStartToOnboardingMs: 15000 } } } as unknown as RuntimeBudgetSection
    expect(runtimeBudgetsFor(runtime, 'win32')).toEqual({ budgets: { coldStartToOnboardingMs: 15000, firstReplyMs: 6000, totalMemoryMb: 1400 }, overridden: ['coldStartToOnboardingMs'] })
  })

  it('throws for an override of a budget that does not exist, or one that is not a positive number', () => {
    expect(() => runtimeBudgetsFor({ ...COMMON, byPlatform: { darwin: { coldStartMs: 1 } } }, 'darwin')).toThrow('budgets.json runtime.byPlatform.darwin.coldStartMs overrides a budget that does not exist')
    expect(() => runtimeBudgetsFor({ ...COMMON, byPlatform: { darwin: { firstReplyMs: 0 } } }, 'darwin')).toThrow('budgets.json runtime.byPlatform.darwin.firstReplyMs must be a positive number')
    expect(() => runtimeBudgetsFor({ ...COMMON, byPlatform: { darwin: { firstReplyMs: '9000' as unknown as number } } }, 'darwin')).toThrow('must be a positive number')
    expect(() => runtimeBudgetsFor({ ...COMMON, firstReplyMs: -5 }, 'linux')).toThrow('budgets.json runtime.firstReplyMs must be a positive number')
  })

  it('accepts the real budgets.json on every OS', () => {
    const runtime = JSON.parse(readFileSync(join(import.meta.dir, '../../apps/electron/quality/budgets.json'), 'utf-8')).runtime as RuntimeBudgetSection
    for (const platform of ['linux', 'darwin', 'win32']) {
      const { budgets } = runtimeBudgetsFor(runtime, platform)
      expect(Object.keys(budgets)).toEqual(['coldStartToOnboardingMs', 'warmStartToComposerMs', 'firstReplyMs', 'editorOpenMs', 'searchPaletteOpenMs', 'keystrokeToPaintMs', 'totalMemoryMb'])
    }
  })
})
