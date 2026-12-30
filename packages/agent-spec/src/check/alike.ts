/** Tests that compare groups of people (docs/agents/fairness-tests.md): what would let one pass that has looked at nothing. */
import { type AlikeProblem, problemsOfAlike } from '../fairness/problems.ts'
import { filePath } from '../schema/index.ts'
import type { CheckCode } from './codes.ts'
import type { Add } from './finding.ts'
import type { Known } from './known.ts'

const CODE_OF: Readonly<Record<AlikeProblem['kind'], CheckCode>> = {
  no_case: 'UNKNOWN_NAME', other_case: 'ALIKE_OTHER_CASE', person: 'ALIKE_PERSON', nothing: 'ALIKE_SEES_NOTHING', says_sex: 'ALIKE_SAYS_SEX', too_many: 'ALIKE_TOO_MANY_RUNS', too_few: 'ALIKE_TOO_FEW_CASES',
}

export function checkAlike(known: Known, add: Add): void {
  for (const test of Object.values(known.pkg.tests)) {
    for (const { kind, path, message, fix, name } of problemsOfAlike(known.pkg, test)) {
      // a test that cannot be read is there, and has a finding of its own
      if (kind === 'no_case' && known.is('tests', name!) === 'broken') continue
      add({ code: CODE_OF[kind], file: filePath('tests', test.id), path, message, fix })
    }
  }
}
