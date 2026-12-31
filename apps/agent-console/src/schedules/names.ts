/** The names of what a page makes itself: a schedule and an address for events. By itself, so that a page needs no more of the schedules. */
const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789'
/** Of one that calls an address, in place of a package and its workflow. */
export const CALL = 'call'
/** For a new one: `refunds_refund__k3f9a2xy`, or `call__k3f9a2xy`. Nobody reads it, and no other one has it. */
export function newName(workflow: string, random: Uint8Array = crypto.getRandomValues(new Uint8Array(8))): string {
  return `${workflow.replace('/', '_')}__${[...random].map((byte) => LETTERS[byte % LETTERS.length]).join('')}`
}
/** `refunds.refund._k3f9a2xy`, as the lists have it. */
export const idOf = (name: string): string => {
  if (name.startsWith(`${CALL}__`)) return name.replace('__', '._')
  const [pkg, workflow, ...rest] = name.split('_')
  return `${pkg}.${workflow}.${rest.join('_')}`
}
