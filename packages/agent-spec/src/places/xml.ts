/** The references of a text in XML, each where it stands: as the value of an element, of an attribute, or in the middle of a text. */
import { checkTemplate } from '../expr/index.ts'
import type { ExprProblem, ExprReference, ExprType, ExprTypes } from '../expr/index.ts'
import { piecesWithReferences, readTemplate } from '../xml/template.ts'

/** Why a value has no form in XML, or null. */
function problemOf(type: ExprType, isAttribute: boolean): string | null {
  if (type.kind === 'list') return isAttribute ? 'An attribute has room for one value, and this is a list.' : type.of.kind === 'list' ? 'A list inside of a list has no form in XML. Send its items one by one, or as objects.' : null
  return type.kind === 'object' && isAttribute ? 'An attribute has room for one value, and this is an object. Use one of its fields.' : null
}

export function checkXml(source: string, types: ExprTypes): { errors: ExprProblem[]; warnings: ExprProblem[]; references: ExprReference[] } {
  const found = { errors: [] as ExprProblem[], warnings: [] as ExprProblem[], references: [] as ExprReference[] }
  const read = readTemplate(source)
  // the form of the text is a part of the format, which has said it
  if (!read.ok) return found
  for (const { text, from, isAlone, isAttribute } of piecesWithReferences(read.elements)) {
    const { errors, warnings, references, template, type, mayBeMissing } = checkTemplate(text, types)
    const problem = template && type && isAlone ? problemOf(type, isAttribute) : null
    if (problem !== null) errors.push({ code: 'wrong_type', message: problem, from: 0, to: text.length })
    const there = (problems: readonly ExprProblem[]) => problems.map((one) => ({ ...one, from: one.from + from, to: one.to + from }))
    found.errors.push(...there(errors))
    // what is only a reference is left out while it has no value
    found.warnings.push(...there(isAlone ? warnings.filter((warning) => warning !== mayBeMissing) : warnings))
    found.references.push(...references)
  }
  return found
}
