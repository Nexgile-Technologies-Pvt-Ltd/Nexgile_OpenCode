/**
 * Whether an agent works in the workspace that the page shows. The page of a cloud workspace lets its connection rest once nobody has touched it for a while, so that the
 * machine behind it can sleep. It stays connected while an agent works: somebody may watch without a hand on the mouse. One that waits for an answer does not work.
 */
let look = (): boolean => false

export const isWorkUnderWay = (): boolean => look()

/** The app that the page shows says it. Gives what ends that. */
export function sayWorkUnderWay(source: () => boolean): () => void {
  look = source
  return () => {
    if (look === source) look = () => false
  }
}
