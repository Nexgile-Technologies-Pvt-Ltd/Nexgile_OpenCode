/** CLOCK_AHEAD_MS moves the clock of this process, as if the machine's clock were wrong. */
export function shiftClock(): void {
  const ahead = Number(process.env.CLOCK_AHEAD_MS ?? 0)
  if (!ahead) return
  const Real = Date
  const now = Real.now.bind(Real)
  class Shifted extends Real {
    constructor(...args: any[]) { if (args.length === 0) super(now() + ahead); else super(...(args as [any])) }
    static override now() { return now() + ahead }
  }
  globalThis.Date = Shifted as DateConstructor
}
