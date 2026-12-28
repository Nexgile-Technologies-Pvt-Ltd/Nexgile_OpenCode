/**
 * The texts that a start does not load. A start needs less than 200 KB (`scripts/size-budget.ts`), and the texts are a third of that, so those that only some
 * pages show come with these pages: each beginning of the keys here is a file of its own in each language, and a page names the ones that it shows. The files of the
 * languages stay whole: `scripts/late-texts.ts` cuts them when the Console is built, and says in the texts of a start where the others are. `__tests__/late.test.ts` follows the imports and says which page names too
 * few or too many, or which beginning can stand here too.
 */
// each on a line of its own, so that two people can add one at the same time, and in order: of `bases` and `bases.test` the later one is asked first
export const LATE = [
  'a2a',
  'access',
  'agents.change',
  'agents.changes',
  'agents.cost',
  'agents.door',
  'agents.limit',
  'agents.release',
  'agents.tool',
  'answer',
  'bases',
  'bases.known',
  'bases.measured',
  'bases.test',
  'box',
  'budgets',
  'caseTests',
  'changes',
  'channels',
  'chat',
  'connect',
  'connections',
  'connections.account',
  'connections.actions',
  'connections.ask',
  'content.change',
  'content.checks',
  'content.clouds',
  'content.limit',
  'content.organization',
  'content.packages',
  'database',
  'documents',
  'identities',
  'inbox.data',
  'inbox.list',
  'inbox.now',
  'inbox.unknown',
  'inside',
  'keeps',
  'keys',
  'look',
  'made',
  'mcp',
  'memories',
  'memory',
  'models',
  'outside.always',
  'outside.domain',
  'outside.domains',
  'outside.kinds',
  'paper',
  'part',
  'picture',
  'problems.about',
  'problems.together',
  'programs',
  'quality',
  'repeat',
  'restore',
  'rules',
  'runs.find',
  'runs.views',
  'sending',
  'setting',
  'sources',
  'starts.app',
  'starts.form',
  'starts.refused',
  'tools',
  'traces',
  'undo',
  'usage',
  'work',
  'written',
] as const
export type LateTexts = (typeof LATE)[number]

/** `budgets.title`: the title of a page is in the navigation, which every start shows. */
const TITLE = /^\w+\.title$/

/** The beginning of a late text, else null. A key that is a beginning itself, such as `agents.change`, comes with the start. */
export function lateOf(key: string): LateTexts | null {
  return TITLE.test(key) ? null : (LATE.findLast((one) => key.startsWith(`${one}.`)) ?? null)
}
