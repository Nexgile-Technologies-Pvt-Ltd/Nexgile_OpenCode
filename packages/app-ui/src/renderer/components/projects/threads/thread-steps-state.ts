/** What the list of steps shows: a read that failed is never shown as a thread without steps, and steps once read stay. */
export function stepsState(steps: readonly unknown[] | null, failed: boolean): 'failed' | 'loading' | 'empty' | 'list' {
  if (steps === null) return failed ? 'failed' : 'loading'
  return steps.length === 0 ? 'empty' : 'list'
}
