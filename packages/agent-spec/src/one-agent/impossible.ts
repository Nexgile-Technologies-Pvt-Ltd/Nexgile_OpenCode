/** Why nobody can make one agent of a workflow. */
export const WHY_NOT = ['too_many_tools', 'too_long', 'waits', 'own_code', 'scores', 'plans', 'computer', 'keeps', 'budgets_differ', 'other_package'] as const
export type WhyNot = (typeof WHY_NOT)[number]

export interface NotPossible {
  workflow: string
  code: WhyNot
  message: string
}

/** Thrown inside this folder only. */
export class Impossible extends Error {
  readonly code: WhyNot

  constructor(code: WhyNot, message: string) {
    super(message)
    this.code = code
  }
}
