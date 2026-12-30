/**
 * What a judge looks at in the real work of an agent (EVA-3, docs/agents/quality.md). Each answer can be good, and the person still has no parcel after twelve messages: only who looks at the
 * whole talk sees it. And when one tool gets wrong values in 8 percent of its calls, no average of answers shows it.
 *
 * It needs nothing else of the format, so the pages of the Console work with it too.
 */
/** `run`: a run of a workflow. `answer`: one answer in a conversation. `talk`: a whole conversation that is over. `call`: one call of a tool. The words are stored with the scores, so they never change. */
export const WORK_KINDS = ['run', 'answer', 'talk', 'call'] as const
export type WorkKind = (typeof WORK_KINDS)[number]
