import { mail } from '../mail.ts'
import * as reports from '../reports/index.ts'
import { settings } from '../settings.ts'

/** Each morning the reports that the office chose: `daily` is made by `dailyReport`. */
export function startJobs(): void {
  setInterval(async () => {
    for (const name of await settings('reports')) {
      const make = (reports as Record<string, (() => string) | undefined>)[`${name}Report`]
      if (make) await mail('office@courier.example', `The ${name} report`, make())
    }
  }, 86_400_000)
}
