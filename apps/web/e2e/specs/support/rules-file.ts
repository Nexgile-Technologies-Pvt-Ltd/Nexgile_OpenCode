/**
 * RUL-6.1: the rules that a nightly run of a skill proposed, as a file that `scripts/rule-runs.ts` compares with those of
 * other runs over the same code. Written when `NEXGILE_E2E_RULES_DIR` names a folder.
 *
 * No Playwright here: `scripts/__tests__/rule-runs.test.ts` tests it with `bun test`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ComparedRule } from '@nexgile/spec-model/rule-comparison'
import type { ProposedRule } from '@nexgile/spec-model/skills/proposed-rules'

export interface RulesFile {
  skill: string
  model: string
  at: string
  rules: ComparedRule[]
}

/** The rules of a run as they are compared: their words, and the lines of code each was read from. */
export const comparedRules = (rules: readonly ProposedRule[]): ComparedRule[] =>
  rules.map((r) => ({ text: r.text, code: r.evidence.map((e) => ({ repository: e.repository, path: e.path, from: e.lineFrom, to: e.lineTo, text: e.quote })) }))

/** Writes the file of one run, and answers its path; null without a folder. */
export function writeRulesFile(folder: string | undefined, run: { skill: string; model: string; rules: readonly ProposedRule[] }, at = new Date()): string | null {
  if (!folder?.trim()) return null
  mkdirSync(folder, { recursive: true })
  const path = join(folder, `${run.skill.replace(/[^a-z0-9-]+/gi, '-')}-${at.toISOString().replace(/[:.]/g, '-')}.json`)
  const file: RulesFile = { skill: run.skill, model: run.model, at: at.toISOString(), rules: comparedRules(run.rules) }
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`)
  return path
}

/** The file's rules; an error that names `path` for something else. */
export function readRulesFile(text: string, path: string): RulesFile {
  let file: Partial<RulesFile> | null = null
  try {
    file = JSON.parse(text) as Partial<RulesFile> | null
  } catch {
    // said below
  }
  const rules = file?.rules
  if (!file || !Array.isArray(rules) || !rules.every((r) => typeof r?.text === 'string' && Array.isArray(r.code))) throw new Error(`${path} holds no rules of a run.`)
  return { skill: String(file.skill ?? ''), model: String(file.model ?? 'an unknown model'), at: String(file.at ?? ''), rules }
}
