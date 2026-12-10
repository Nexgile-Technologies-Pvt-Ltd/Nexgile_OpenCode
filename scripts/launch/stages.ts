/**
 * OPS-10 steps 6 and 7: the launch stages and each product's `docs/launch/<product>.md`. That file holds one
 * `Current stage: <stage>` line, which a stage-change pull request edits, and one sign-off line for every sign-off
 * `CHECKS` asks of the product (unticked until someone checks it; signoffs.ts reads them).
 *
 * `internal` is stage 0 (staff organisations only): nothing is launched yet, so the weekly workflow has nothing that
 * could stop passing. The other stages are the `--stage` values of `launch:check`.
 */
import { CHECKS } from './gate'
import { labelKey, parseSignoffs, SIGNOFF_FILES } from './signoffs'
import { STAGES, type Product, type Stage } from './types'

export const LAUNCH_STAGES = ['internal', ...STAGES] as const
export type LaunchStage = (typeof LAUNCH_STAGES)[number]

const CURRENT = /^Current stage:\s*`?([a-z-]+)`?\s*$/

/** The `Current stage:` line of a product's file: its stage, or what is wrong with it. */
export function readCurrentStage(text: string | null, file = 'the launch file'): { ok: true; stage: LaunchStage } | { ok: false; problem: string } {
  if (text === null) return { ok: false, problem: `${file} does not exist` }
  const found = text.split(/\r?\n/).map((line) => CURRENT.exec(line.trim())).filter((m): m is RegExpExecArray => m !== null)
  if (found.length === 0) return { ok: false, problem: `${file} has no "Current stage: <stage>" line` }
  if (found.length > 1) return { ok: false, problem: `${file} has ${found.length} "Current stage" lines; keep one` }
  const stage = found[0]![1]!
  if (!(LAUNCH_STAGES as readonly string[]).includes(stage)) return { ok: false, problem: `${file}: "${stage}" is not a stage (${LAUNCH_STAGES.join(', ')})` }
  return { ok: true, stage: stage as LaunchStage }
}

/** The stage `launch:check` checks after launch: the current one; none while the product is internal. */
export function stageToCheck(stage: LaunchStage): Stage | null {
  return stage === 'internal' ? null : stage
}

/** Every sign-off line the product's file must hold, unticked, in `CHECKS` order. */
export function signoffTemplate(product: Product): string[] {
  return CHECKS.filter((c) => c.products.includes(product)).flatMap((c) => (c.signoffs ?? []).map((s) => `- [ ] ${c.id} ${s.label}`))
}

/** The template lines with no line (ticked or not) of the same row and label in `text`. */
export function missingSignoffLines(product: Product, text: string): string[] {
  const have = new Set(parseSignoffs(text).map((l) => `${l.id} ${labelKey(l.label)}`))
  return CHECKS.filter((c) => c.products.includes(product))
    .flatMap((c) => (c.signoffs ?? []).map((s) => ({ key: `${c.id} ${labelKey(s.label)}`, line: `- [ ] ${c.id} ${s.label}` })))
    .filter((s) => !have.has(s.key))
    .map((s) => s.line)
}

export { SIGNOFF_FILES }
