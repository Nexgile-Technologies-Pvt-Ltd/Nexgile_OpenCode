/** What a time of a clock is in UTC, counted in another way than the program that reads does it: this one is held against that. */

const shownIn = (zone: string): ((at: number) => number) => {
  const format = new Intl.DateTimeFormat('en-CA-u-ca-iso8601-nu-latn', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return (at) => {
    const parts = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, Number(value)]))
    const shown = new Date(0)
    shown.setUTCFullYear(parts.year!, parts.month! - 1, parts.day!)
    shown.setUTCHours(parts.hour!, parts.minute!, parts.second!)
    return shown.getTime()
  }
}

/** `clock`: `2027-10-31T02:30:00`, with a part of a second when there is one. An hour that comes twice is the first one, and one that never comes begins before the change. */
export function utcOf(clock: string, zone: string): string {
  const [whole, part] = clock.split('.')
  const wanted = Date.parse(`${whole}Z`)
  const shown = shownIn(zone)
  const near = [-1, 1].map((days) => { const at = wanted + days * 86_400_000; return shown(at) - at })
  const at = near.map((ahead) => wanted - ahead).find((one) => shown(one) === wanted) ?? wanted - near[0]!
  return `${new Date(at).toISOString().slice(0, 19)}${part && /[1-9]/.test(part) ? `.${part}` : ''}Z`
}
