/**
 * CHECK_ASKS_NOTHING: the read that looks afterwards whether an action has happened needs a field, and nobody gives it one. Nothing is wrong as long
 * as each answer arrives. When one gets lost, the read cannot be asked, and a person has to look after every such action.
 */
import { filePath } from '../schema/index.ts'
import { type Add, listed } from './finding.ts'
import type { Known } from './known.ts'

export function checkLookBack(known: Known, add: Add): void {
  for (const { id, input, check } of Object.values(known.pkg.actions)) {
    // with "with", a field that is missing in it is said there
    const read = check.with === undefined ? known.read(check.read) : undefined
    const missing = (read?.input.required ?? []).filter((name) => !Object.hasOwn(input.properties, name))
    if (missing.length === 0) continue
    add({
      code: 'CHECK_ASKS_NOTHING', file: filePath('actions', id), path: ['check'],
      message: `The read "${check.read}" needs ${listed(missing)}, and the action has no field of this name. So nobody can look whether it has happened.`,
      fix: `Write "with" into "check" of ${filePath('actions', id)}, such as ${missing[0]}: "\${input.${Object.keys(input.properties)[0] ?? missing[0]}}".`,
    })
  }
}
