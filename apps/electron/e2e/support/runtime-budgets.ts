/**
 * The runtime budgets that apply on one OS (DSK-10). `budgets.json` `runtime` holds one number per
 * measurement for every OS; `runtime.byPlatform.<platform>` (darwin, win32, linux) may replace some of
 * them where that OS's measured median is above 60% of the common number (docs/quality.md "Per-OS
 * runtime numbers"). No imports, so `bun test` can check it without Playwright.
 */

/** Measurement name (coldStartToOnboardingMs, totalMemoryMb, ...) → budget. */
export type RuntimeNumbers = Record<string, number>

export interface RuntimeBudgetSection {
  [name: string]: number | Partial<Record<string, RuntimeNumbers>> | undefined
  byPlatform?: Partial<Record<string, RuntimeNumbers>>
}

export interface EffectiveRuntimeBudgets {
  /** The budget of every measurement on this OS. */
  budgets: RuntimeNumbers
  /** The measurements whose budget comes from `byPlatform.<platform>`. */
  overridden: string[]
}

/**
 * The common numbers with `byPlatform[platform]` applied. An override for a measurement that has no
 * common number, or that is not a positive number, is a mistake in budgets.json and throws.
 */
export function runtimeBudgetsFor(runtime: RuntimeBudgetSection, platform: string): EffectiveRuntimeBudgets {
  const budgets: RuntimeNumbers = {}
  for (const [name, value] of Object.entries(runtime)) {
    if (name === 'byPlatform' || name.startsWith('$')) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(`budgets.json runtime.${name} must be a positive number`)
    }
    budgets[name] = value
  }
  const overrides = runtime.byPlatform?.[platform] ?? {}
  const overridden: string[] = []
  for (const [name, value] of Object.entries(overrides)) {
    if (name.startsWith('$')) continue
    if (!(name in budgets)) throw new Error(`budgets.json runtime.byPlatform.${platform}.${name} overrides a budget that does not exist`)
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(`budgets.json runtime.byPlatform.${platform}.${name} must be a positive number`)
    }
    budgets[name] = value
    overridden.push(name)
  }
  return { budgets, overridden }
}
