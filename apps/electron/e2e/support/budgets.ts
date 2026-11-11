/** Accessibility targets and performance budgets (apps/electron/quality/budgets.json, issue #92). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from './app'

export interface QualityBudgets {
  accessibility: { standard: string; axeTags: string[]; failOnImpact: string[] }
  runtime: {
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
