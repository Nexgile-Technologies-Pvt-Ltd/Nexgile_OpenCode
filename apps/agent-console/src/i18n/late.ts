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
  'addresses',
  'agents.change',
  'agents.changes',
  'agents.cost',
  'agents.door',
  'agents.install',
  'agents.lift',
  'agents.limit',
  'agents.release',
  'agents.tool',
  'alerts',
  'answer',
  'areaFiles',
  'bases',
  'bases.facts',
  'bases.index',
  'bases.known',
  'bases.measured',
  'bases.sources',
  'bases.test',
  'box',
  'budgets',
  'caseTests',
  'changes',
  'channels',
  'chat',
  'computers',
  'connect',
  'connections',
  'connections.account',
  'connections.actions',
  'connections.ask',
  'content.change',
  'content.checks',
  'content.clouds',
  'content.harm',
  'content.kind',
  'content.limit',
  'content.notPossible',
  'content.organization',
  'content.packages',
  'content.readable',
  'database',
  'documents',
  'figures',
  'identities',
  'inbox.data',
  'inbox.list',
  'inbox.now',
  'inbox.outside',
  'inbox.question',
  'inbox.sentences',
  'inbox.sight',
  'inbox.together',
  'inbox.unknown',
  'inside',
  'keeps',
  'keys',
  'look',
  'made',
  'mcp',
  'memories',
  'memory',
  'memoryService',
  'models',
  'models.choose',
  'models.facts',
  'models.try',
  'outside.always',
  'outside.domain',
  'outside.domains',
  'outside.kinds',
  'paper',
  'part',
  'picture',
  'plans',
  'problems.about',
  'problems.together',
  'programs',
  'quality',
  'repeat',
  'restore',
  'rules',
  'runs.again',
  'runs.ask',
  'runs.find',
  'runs.proof',
  'runs.story',
  'runs.views',
  'schedules',
  'sending',
  'sentences',
  'setting',
  'sources',
  'starts.app',
  'starts.form',
  'starts.refused',
  'tools',
  'tour',
  'traces',
  'undo',
  'usage',
  'work',
  'written',
  'wrong',
] as const
export type LateTexts = (typeof LATE)[number]

const BEGINNINGS: ReadonlySet<string> = new Set(LATE)

/** `budgets.title`: the title of a page is in the navigation, which every start shows. */
const TITLE = /^\w+\.title$/

/** The beginning of a late text, else null. A key that is a beginning itself, such as `agents.change`, comes with the start. */
export function lateOf(key: string): LateTexts | null {
  if (TITLE.test(key)) return null
  // the longest one: thousands of keys are asked for, so none is compared with all beginnings
  for (let at = key.lastIndexOf('.'); at > 0; at = key.lastIndexOf('.', at - 1)) {
    const one = key.slice(0, at)
    if (BEGINNINGS.has(one)) return one as LateTexts
  }
  return null
}
