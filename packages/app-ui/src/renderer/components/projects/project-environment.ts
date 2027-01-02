/**
 * The Environment form of a project's Settings (PRJ-07): pure rules shared by the form
 * and its tests. Secret values never pass through here: the form only lists secret
 * names, and a new value goes straight to `projects:setSecret`.
 */

import { projectEnvNameProblem } from '@nexgile/shared/projects/environment'
import type { ProjectConfig, ProjectEnvironmentInput } from '@nexgile/shared/projects/types'
import { sameSaved } from '@nexgile/shared/utils/same-saved'
import type { TFunction } from 'i18next'
import { bothFields, bothLists } from '@/lib/meanwhile'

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
  /** The environment as it is stored: what a save says that it began from */
  stored?: ProjectEnvironmentInput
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
    stored: { variables: env?.variables, setupCommand: env?.setupCommand, runCommand: env?.runCommand, basePort: env?.basePort },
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

export const sameEnvironment = (a: EnvironmentForm, b: EnvironmentForm): boolean => sameSaved(environmentInputFromForm(a), environmentInputFromForm(b))

/** Two people changed it at the same time: both changes in one, or null when they are about the same variable or command. */
export function bothEnvironments(begun: EnvironmentForm, mine: EnvironmentForm, theirs: EnvironmentForm): EnvironmentForm | null {
  const [was, own, other] = [begun, mine, theirs].map(environmentInputFromForm) as [ProjectEnvironmentInput, ProjectEnvironmentInput, ProjectEnvironmentInput]
  const variables = bothLists(was.variables ?? [], own.variables ?? [], other.variables ?? [], variable => variable.name.toUpperCase())
  const rest = bothFields({ ...was, variables: undefined }, { ...own, variables: undefined }, { ...other, variables: undefined })
  return variables && rest ? { ...environmentFormFromConfig({ environment: { ...rest, variables } }), stored: theirs.stored } : null
}

/** The environment as lines, for "Show the difference". */
export function environmentText(form: EnvironmentForm, t: TFunction): string {
  const { variables = [], setupCommand, runCommand, basePort } = environmentInputFromForm(form)
  return [
    ...variables.map(({ name, value }) => `${name}=${value}`),
    ...(setupCommand ? [`# ${t('projectEnvironment.setupCommand')}`, setupCommand] : []),
    ...(runCommand ? [`# ${t('projectEnvironment.runCommand')}`, runCommand] : []),
    ...(basePort ? [`# ${t('projectEnvironment.basePort')}`, String(basePort)] : []),
    '',
  ].join('\n')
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
