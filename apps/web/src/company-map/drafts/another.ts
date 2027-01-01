/** Whoever presses "Bring in a model" begins with a new one when the last one is done (BringModel.tsx). Of its own, because the code of that page is loaded only when somebody opens it. */
let isWanted = false
export const wantAnother = (): void => { isWanted = true }
/** Once for each press. */
export function takeWanted(): boolean {
  const was = isWanted
  isWanted = false
  return was
}
