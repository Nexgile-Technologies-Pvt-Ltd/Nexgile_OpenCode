/** Sets the clock of this machine, for the tests that ask what a wrong one does. What the machine counts by itself, such as a timer, stays as it is. */
const TrueDate = Date

export function machineIsAhead(ms: number): void {
  if (ms === 0) {
    globalThis.Date = TrueDate
    return
  }
  const Wrong = class extends TrueDate {
    constructor(...given: unknown[]) {
      if (given.length === 0) super(TrueDate.now() + ms)
      else super(...(given as [number]))
    }
    static override now = (): number => TrueDate.now() + ms
    static override [Symbol.hasInstance](one: unknown): boolean {
      return one instanceof TrueDate
    }
  }
  globalThis.Date = Wrong as DateConstructor
}
export const trueNow = (): Date => new TrueDate(TrueDate.now())
