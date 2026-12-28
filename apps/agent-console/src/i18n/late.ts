/**
 * The texts that a start does not load. A start needs less than 200 KB (`scripts/size-budget.ts`), and the texts are a third of that, so those that only some
 * pages show come with these pages. The files of the languages stay whole: `scripts/late-texts.ts` cuts them when the Console is built, by the
 * beginning of the keys. `__tests__/late.test.ts` follows the imports and says which page lacks them, or which beginning can stand here too.
 */
export const LATE = ['bases', 'box', 'budgets', 'changes', 'channels', 'chat', 'connect', 'connections', 'keys', 'mcp', 'models', 'paper', 'programs', 'setting', 'traces'] as const

/** The title of a page is in the navigation, which every start shows. */
export function isLate(key: string): boolean {
  const [beginning, ...rest] = key.split('.')
  return (LATE as readonly string[]).includes(beginning!) && !(rest.length === 1 && rest[0] === 'title')
}
