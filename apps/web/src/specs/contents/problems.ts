/** DOC-7: the sentence for a change of the folders that the server refused; what is no matter of folders has the sentence of Specs. */
import { SPEC_CONTENTS_LIMITS } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

const REASONS: Readonly<Record<string, string>> = {
  cycle: 'specs.contents.refused.cycle',
  too_deep: 'specs.contents.refused.tooDeep',
  not_sibling: 'specs.contents.refused.gone',
}

export function contentsProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'name_taken') return { key: 'specs.contents.refused.nameTaken', field: 'name' }
  if (code === 'tree_invalid') return { key: REASONS[reasonOf(error) ?? ''] ?? 'specs.contents.refused.gone', values: { max: SPEC_CONTENTS_LIMITS.depth } }
  if (code === 'limit_reached' && detailString(error, 'limit') === 'folders_per_project') return { key: 'specs.contents.refused.tooMany', values: { max: detailNumber(error, 'max') ?? SPEC_CONTENTS_LIMITS.folders } }
  if (code === 'not_found') return { key: 'specs.contents.refused.gone' }
  return specsProblem(error)
}
