/**
 * The texts that a start does not load. A start needs less than 200 KB (`scripts/size-budget.ts`), and the texts are a third of that, so those that only some
 * pages show come with these pages: each beginning of the keys is a file of its own (`late-files.ts`), and a page names the ones that it shows. The files of the
 * languages stay whole: `scripts/late-texts.ts` cuts them when the Console is built. `__tests__/late.test.ts` follows the imports and says which page names too
 * few or too many, or which beginning can stand here too.
 */
export const LATE = ['bases', 'box', 'budgets', 'changes', 'channels', 'connect', 'connections', 'keeps', 'keys', 'mcp', 'models', 'paper', 'programs', 'quality', 'setting', 'traces'] as const
export type LateTexts = (typeof LATE)[number]

/** The beginning of a late text, else null. The title of a page is in the navigation, which every start shows. */
export function lateOf(key: string): LateTexts | null {
  const [beginning, ...rest] = key.split('.')
  return rest.length === 1 && rest[0] === 'title' ? null : (LATE.find((one) => one === beginning) ?? null)
}
