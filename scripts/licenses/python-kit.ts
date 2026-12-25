/**
 * The licence check of the kit for Python (sdks/python, ADK-5 #1419), as an entry of `bun run licenses:check`.
 *
 * The kit needs nothing outside the standard library, so a customer installs our own files and no others: there is no third-party list,
 * and this file keeps it so. A dependency at run time fails here until somebody writes the check of its licence. What only its tests need
 * (`dependency-groups`) reaches no customer, as with the packages for npm.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const PYTHON_KIT = 'sdks/python'

interface Project {
  license?: string
  'license-files'?: string[]
  dependencies?: string[]
  'optional-dependencies'?: Record<string, string[]>
  dynamic?: string[]
}

/** What stands against giving the kit to a customer. Empty when nothing does. */
export function pythonKitProblems(root: string): string[] {
  const file = join(root, PYTHON_KIT, 'pyproject.toml')
  if (!existsSync(file)) return [`${PYTHON_KIT}/pyproject.toml is missing`]
  const { project = {} } = Bun.TOML.parse(readFileSync(file, 'utf8')) as { project?: Project }
  const problems: string[] = []
  if (project.license !== 'Apache-2.0') problems.push(`${PYTHON_KIT}/pyproject.toml names the licence "${project.license ?? 'none'}", and the repository has Apache-2.0`)
  const needs = [...(project.dependencies ?? []), ...Object.values(project['optional-dependencies'] ?? {}).flat()]
  for (const need of needs) problems.push(`${PYTHON_KIT} needs "${need}" at run time. The kit has no dependency on purpose (its README says so), and nothing here checks the licence of a Python package`)
  for (const field of ['dependencies', 'optional-dependencies', 'license'] as const) {
    if (project.dynamic?.includes(field)) problems.push(`${PYTHON_KIT}/pyproject.toml lets the build decide "${field}": write it down, so that it can be checked`)
  }
  for (const name of ['LICENSE', 'NOTICE']) {
    const copy = join(root, PYTHON_KIT, name)
    if (!project['license-files']?.includes(name)) problems.push(`${PYTHON_KIT}/pyproject.toml does not name ${name} in "license-files", so an installed kit is without it`)
    if (!existsSync(copy) || readFileSync(copy, 'utf8') !== readFileSync(join(root, name), 'utf8')) problems.push(`${PYTHON_KIT}/${name} is not the one of the repository: copy ${name} there`)
  }
  return problems
}
