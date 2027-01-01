/** What a long walk writes down, step after step, and what of it is not as it should be. */
export interface WalkStep {
  what: string
  /** The task that it comes from, such as `MCH-1`. */
  task: string
  /** Null: it was left out. */
  ms: number | null
  goalMs?: number
  /** What the models were asked meanwhile, in US dollars with the made-up prices. */
  usd?: number
  /** Why it was left out. */
  leftOut?: string
}

/** What is counted at the end: machines, volumes and so on. Each one has to be 0. */
export type Left = Record<string, string[]>

/** Something more that was tried beside the story, such as a host that is away. */
export interface WalkTry {
  what: string
  task: string
  ms: number
  /** Why it did not end right. */
  wrong?: string
}

export interface WalkRound {
  /** What is different in it. Without one it is a plain round. */
  name?: string
  steps: WalkStep[]
  facts: Array<{ what: string; number: string }>
  left: Left | null
}

export const isLate = ({ ms, goalMs }: WalkStep): boolean => ms !== null && goalMs !== undefined && ms > goalMs

/** What is not as it should be in a walk, in words. */
export function wrongIn(rounds: readonly WalkRound[], tried: readonly WalkTry[] = []): string[] {
  const seconds = (ms: number) => `${Math.round(ms / 100) / 10} s`
  return [...rounds.flatMap(({ steps, left }, i) => [
    ...steps.filter(isLate).map(step => `round ${i + 1}: "${step.what}" took ${seconds(step.ms!)}, and its goal is ${seconds(step.goalMs!)}`),
    ...Object.entries(left ?? { 'nobody counted what is left': ['?'] }).filter(([, names]) => names.length > 0).map(([what, names]) => `round ${i + 1}: left behind: ${names.length} ${what}: ${names.slice(0, 5).join(', ')}`),
  ]), ...tried.flatMap(({ what, wrong }) => (wrong === undefined ? [] : [`"${what}" did not end right: ${wrong}`]))]
}
