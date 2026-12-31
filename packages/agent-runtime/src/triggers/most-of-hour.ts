/** The most of a number within the last hour, minute by minute. By the counter of the machine: it is about the load of a program, and not about the time of what it does. */
const MINUTES = 60
const MINUTE_MS = 60_000
const minuteNow = (): number => Math.floor(performance.now() / MINUTE_MS)

export class MostOfHour {
  private readonly minutes = new Map<number, number>()

  saw(n: number): void {
    const minute = minuteNow()
    this.minutes.set(minute, Math.max(this.minutes.get(minute) ?? 0, n))
    for (const old of this.minutes.keys()) if (old <= minute - MINUTES) this.minutes.delete(old)
  }

  get most(): number {
    const from = minuteNow() - MINUTES
    return Math.max(0, ...[...this.minutes].filter(([minute]) => minute > from).map(([, n]) => n))
  }
}
