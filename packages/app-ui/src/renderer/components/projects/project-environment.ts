/**
 * The Environment form of a project's Settings (PRJ-07): pure rules shared by the form
 * and its tests. Secret values never pass through here: the form only lists secret
 * names, and a new value goes straight to `projects:setSecret`.
 */

import { projectEnvNameProblem } from '@nexgile/shared/projects/environment'
import type { ProjectConfig, ProjectEnvironmentInput } from '@nexgile/shared/projects/types'

export interface VariableRow {
  /** Stable React key */
  key: string
  name: string
  value: string
}

export interface EnvironmentForm {
  variables: VariableRow[]
  setupCommand: string
  runCommand: string
  /** As typed (a number field may hold "") */
  basePort: string
}

let rowCounter = 0
export function newVariableRow(name = '', value = ''): VariableRow {
  rowCounter += 1
  return { key: `var-${rowCounter}`, name, value }
}

export function environmentFormFromConfig(config: Pick<ProjectConfig, 'environment'>): EnvironmentForm {
  const env = config.environment
  return {
    variables: (env?.variables ?? []).map(v => newVariableRow(v.name, v.value)),
    setupCommand: env?.setupCommand ?? '',
    runCommand: env?.runCommand ?? '',
    basePort: env?.basePort ? String(env.basePort) : '',
  }
}

/** What Save sends: rows left completely empty are dropped. */
export function environmentInputFromForm(form: EnvironmentForm): ProjectEnvironmentInput {
  const variables = form.variables
    .filter(row => row.name.trim() || row.value)
    .map(row => ({ name: row.name.trim(), value: row.value }))
  const port = form.basePort.trim()
  return {
    ...(variables.length > 0 ? { variables } : {}),
    ...(form.setupCommand.trim() ? { setupCommand: form.setupCommand.trim() } : {}),
    ...(form.runCommand.trim() ? { runCommand: form.runCommand.trim() } : {}),
    ...(port ? { basePort: Number(port) } : {}),
  }
}

export type VariableProblem = 'empty' | 'invalid' | 'reserved' | 'duplicate' | 'secret'

/** Why a row can't be saved (shown under it), or null. */
export function variableRowProblem(row: VariableRow, rows: readonly VariableRow[], secretNames: readonly string[]): VariableProblem | null {
  const name = row.name.trim()
  if (!name && !row.value) return null
  const problem = projectEnvNameProblem(name)
  if (problem) return problem
  const upper = name.toUpperCase()
  if (rows.some(other => other !== row && other.name.trim().toUpperCase() === upper)) return 'duplicate'
  if (secretNames.some(s => s.toUpperCase() === upper)) return 'secret'
  return null
}

export function basePortProblem(value: string): boolean {
  const port = value.trim()
  if (!port) return false
  const n = Number(port)
  return !Number.isInteger(n) || n < 1 || n > 65_535
}

/** Save is possible: every row and the port are valid. */
export function canSaveEnvironment(form: EnvironmentForm, secretNames: readonly string[]): boolean {
  return !basePortProblem(form.basePort) && form.variables.every(row => variableRowProblem(row, form.variables, secretNames) === null)
}
