/** Alone in a file: a page that only shows steps needs these words, and not the schemas. */
export const STEP_KINDS = ['agent', 'read', 'rule', 'action', 'ask', 'choose', 'parallel', 'each', 'repeat', 'wait', 'data', 'script', 'write-file', 'code', 'remember', 'workflow', 'end'] as const
export type StepKind = (typeof STEP_KINDS)[number]
