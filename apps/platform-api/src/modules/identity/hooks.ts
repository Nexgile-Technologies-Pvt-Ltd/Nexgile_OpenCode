/**
 * What other issues plug into a person being disabled (PLT-03's `disableUser`, used by OPS-13 and OPS-07):
 * `registerOnUserDisabled(name, hook)` runs the hook inside the transaction that disables the person and ends their
 * sessions (`withUser`, outside any organisation), so what it changes commits or rolls back with them; PLT-14 revokes
 * the person's personal API tokens there. A hook may return a function to run after the commit (rows that belong to
 * other organisations, such as their audit rows). A hook that throws fails the disabling.
 */
import type { Tx } from '@nexgile/db'

export type UserDisabledHook = (tx: Tx, event: { userId: string; at: Date }) => Promise<void | (() => Promise<void>)>

const HOOKS = new Map<string, UserDisabledHook>()

/** Register a hook under a unique name. Returns a function that removes it (tests). */
export function registerOnUserDisabled(name: string, hook: UserDisabledHook): () => void {
  if (HOOKS.has(name)) throw new Error(`an onUserDisabled hook named "${name}" is already registered`)
  HOOKS.set(name, hook)
  return () => {
    if (HOOKS.get(name) === hook) HOOKS.delete(name)
  }
}

/** Runs every hook in registration order in `tx`; returns what to run after the commit. */
export async function runUserDisabledHooks(tx: Tx, event: { userId: string; at: Date }): Promise<Array<() => Promise<void>>> {
  const after: Array<() => Promise<void>> = []
  for (const [name, hook] of HOOKS) {
    try {
      const then = await hook(tx, event)
      if (then) after.push(then)
    } catch (err) {
      throw new Error(`onUserDisabled hook "${name}" failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
  return after
}
