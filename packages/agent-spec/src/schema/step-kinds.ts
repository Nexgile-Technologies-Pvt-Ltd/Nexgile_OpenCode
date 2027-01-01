/** Alone in a file: a page that only shows steps needs these words, and not the schemas. */
export const STEP_KINDS = ['agent', 'read', 'rule', 'action', 'ask', 'choose', 'parallel', 'each', 'repeat', 'wait', 'data', 'script', 'write-file', 'code', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench', 'remember', 'keep-in-knowledge', 'protect', 'workflow', 'end'] as const
export type StepKind = (typeof STEP_KINDS)[number]

/** What an artificial intelligence did in the step. It can be wrong, so whoever reads about a decision hears of it. */
export const BY_MODEL: ReadonlySet<StepKind> = new Set(['agent', 'classify', 'rank', 'improve', 'plan', 'computer', 'workbench'])
