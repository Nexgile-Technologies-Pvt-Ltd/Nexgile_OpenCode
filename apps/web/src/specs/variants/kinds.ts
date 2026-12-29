/** Documents whose rules can have marks of a variant (SCP-10): not an API contract's source, a skill or a knowledge note. */
const KINDS: ReadonlySet<string> = new Set(['requirements', 'bugfix', 'design', 'tasks', 'product', 'steering', 'feature', 'system_design'])
export const hasVariantTexts = (kind: string): boolean => KINDS.has(kind)
