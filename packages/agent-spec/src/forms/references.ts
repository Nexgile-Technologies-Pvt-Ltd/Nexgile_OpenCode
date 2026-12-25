/** What a person can choose for a value or an expression at one place: a field of the input, or what a step before gives. */
import type { PackageFiles } from '../files/read.ts'
import { Here, withText } from '../hints/here.ts'
import { around, fits, FUNCTIONS } from '../hints/references.ts'
import type { ExprType } from '../expr/index.ts'
import type { StepPath } from '../schema/workflows.ts'
import { hereIn } from './form.ts'

export interface Reference {
  /** `steps.look.output.amount` */
  name: string
  /** `${steps.look.output.amount}` */
  text: string
  type: ExprType
  /** It may be missing in a run. */
  isOptional: boolean
  /** The one who gets the value takes this type. True for everything when nobody says what is needed. */
  fits: boolean
  /** The step that gives it, for a page that groups them. */
  step?: string
}

/**
 * Those that fit stand first, and among them the ones with the name of the field. A whole group is seldom meant, so it comes after single
 * values. The rest keeps its order: the step right before first.
 */
export function referencesFor(files: PackageFiles, file: string, path: StepPath): Reference[] {
  const now = hereIn(files, file)
  if (!now) return []
  const found = around(new Here(files, now.part, now.id, withText(now.file, path)), path)
  if (!found) return []
  const { into, kinds, references } = found
  const own = `.${String(path.at(-1))}`
  const rank = (one: Reference) => Number(!one.fits) * 4 + Number(!one.name.endsWith(own)) * 2 + Number(one.type.kind === 'object')
  return references
    .map((one): Reference => {
      const step = /^steps\.([^.]+)\./.exec(one.name)?.[1]
      return { name: one.name, text: `\${${one.name}}`, type: one.type, isOptional: one.isOptional, fits: into === null ? kinds === null || one.type.kind === 'unknown' || kinds.includes(one.type.kind) : fits(one, into), ...(step !== undefined && { step }) }
    })
    .map((one, index) => ({ one, index }))
    .sort((a, b) => rank(a.one) - rank(b.one) || a.index - b.index)
    .map(({ one }) => one)
}

export { FUNCTIONS }
