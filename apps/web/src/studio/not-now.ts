/**
 * A button that its own press can lock: "Take it back" when nothing is left to take back, "Larger" at the largest size, "Up" in the first
 * row. A browser takes the focus from what is `disabled`, so whoever works with the keyboard or a screen reader would start at the top of the
 * page again. This one says that it does nothing now, keeps the focus, and stays in the order of Tab. Its class needs `aria-disabled:`.
 *
 * What is locked only while its press is answered stays `disabled`: it gets the focus back (`installFocusAfterLock`). An answer to a try is
 * not of this kind: it waits until the Runtime has taken it, which can be minutes. The form of such a button has to look by itself whether it
 * may be sent.
 */
export const notNow = (isOff: boolean, act: () => void) => ({
  'aria-disabled': isOff || undefined,
  onClick: () => { if (!isOff) act() },
})
/** How a button of the shared kinds looks while it does nothing (`PrimaryButton`, `SecondaryButton`). */
export const OFF = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'
