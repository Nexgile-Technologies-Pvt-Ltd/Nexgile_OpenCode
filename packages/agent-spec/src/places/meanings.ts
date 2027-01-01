/** What is wrong with the conditions over rows and the formulas of a package. A database works them out, so they are no places of a run. */
import { checkAcross, checkNumber, checkRows, Reach } from '../meanings/index.ts'
import type { ExprProblem } from '../expr/index.ts'
import type { BusinessObject } from '../schema/objects.ts'
import { filePath, type AgentPackage } from '../schema/package.ts'

export interface MeaningProblem extends ExprProblem {
  severity: 'error' | 'warning'
  file: string
  path: (string | number)[]
}

/** Which rows each role sees of this table. */
export function checkRowsOfRoles(object: BusinessObject): Omit<MeaningProblem, 'file'>[] {
  return (object.questions?.rows ?? []).flatMap(({ where }, index) => {
    if (where === undefined) return []
    const { errors, warnings } = checkRows(where, object, { person: true })
    const path = ['questions', 'rows', index, 'where']
    return [...errors.map((problem) => ({ ...problem, path, severity: 'error' as const })), ...warnings.map((problem) => ({ ...problem, path, severity: 'warning' as const }))]
  })
}

/** Which rows of a table of rates count. */
export function checkRatesOf(object: BusinessObject): Omit<MeaningProblem, 'file'>[] {
  if (object.rates?.where === undefined) return []
  const { errors, warnings } = checkRows(object.rates.where, object)
  const path = ['rates', 'where']
  return [...errors.map((problem) => ({ ...problem, path, severity: 'error' as const })), ...warnings.map((problem) => ({ ...problem, path, severity: 'warning' as const }))]
}

export function checkMeanings(pkg: Pick<AgentPackage, 'objects' | 'numbers' | 'things' | 'links'>): MeaningProblem[] {
  const ofRows = Object.values(pkg.objects).flatMap((object) => [...checkRowsOfRoles(object), ...checkRatesOf(object)].map((problem) => ({ ...problem, file: filePath('objects', object.id) })))
  const reach = new Reach(pkg, { isSaidAlready: true })
  const ofNumbers = Object.values(pkg.numbers).flatMap((number) => {
    if (number.object === undefined) return checkAcross(number.id, pkg, reach).problems.map((problem) => ({ ...problem, file: filePath('numbers', number.id) }))
    const object = number.object !== undefined && Object.hasOwn(pkg.objects, number.object) ? pkg.objects[number.object]! : undefined
    // the check of the package says that agents are not asked about this object, and every mistake here would only follow from it
    return object?.questions ? checkNumber(number, object).problems.map((problem) => ({ ...problem, file: filePath('numbers', number.id) })) : []
  })
  return [...ofRows, ...ofNumbers]
}
