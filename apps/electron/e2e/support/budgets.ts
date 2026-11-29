/** Accessibility targets and performance budgets (apps/electron/quality/budgets.json, issue #92). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from './app'
import { runtimeBudgetsFor, type EffectiveRuntimeBudgets, type RuntimeBudgetSection } from './runtime-budgets'

export interface QualityBudgets {
  accessibility: { standard: string; axeTags: string[]; failOnImpact: string[] }
  runtime: RuntimeBudgetSection & {
    coldStartToOnboardingMs: number
    warmStartToComposerMs: number
    firstReplyMs: number
    editorOpenMs: number
    searchPaletteOpenMs: number
    keystrokeToPaintMs: number
    totalMemoryMb: number
  }
}

export const budgets: QualityBudgets = JSON.parse(readFileSync(join(REPO_ROOT, 'apps/electron/quality/budgets.json'), 'utf-8'))

/** The runtime budgets of this OS: the common numbers with `runtime.byPlatform.<platform>` applied (DSK-10). */
export function runtimeBudgets(platform: string = process.platform): EffectiveRuntimeBudgets {
  return runtimeBudgetsFor(budgets.runtime, platform)
}
