/** The events of the runs that are being told of, with as much of what was before as somebody asks for. */
import type { RunEventRow, RunOfEvent, UnsentEvent } from '../store/index.ts'
import type { Past } from './spans.ts'

/** The events of runs, each run for itself. Those of areas and those that are gone are left out. */
export function byRun(events: readonly UnsentEvent[]): Array<{ run: RunOfEvent; events: RunEventRow[] }> {
  const runs = new Map<string, { run: RunOfEvent; events: RunEventRow[] }>()
  for (const { about } of events) {
    if (about.kind !== 'run') continue
    const known = runs.get(about.runId)
    if (known) known.events.push(about.event)
    else runs.set(about.runId, { run: about, events: [about.event] })
  }
  return [...runs.values()]
}

/** The events of a run in the order in which they happened: those that are being sent, and as much of those before as somebody asks for. */
export class StoredPast implements Past {
  /** The oldest first. */
  private known: RunEventRow[]
  constructor(
    events: RunEventRow[],
    private readonly before: (number: number) => Promise<RunEventRow[]>,
  ) {
    this.known = [...events].sort((a, b) => a.number - b.number)
  }

  async last(number: number, holds: (event: RunEventRow) => boolean): Promise<RunEventRow | null> {
    let from = this.known.findLastIndex((event) => event.number < number)
    for (;;) {
      for (; from >= 0; from--) if (holds(this.known[from]!)) return this.known[from]!
      const page = await this.earlier()
      if (page === 0) return null
      from = page - 1
    }
  }

  async first(): Promise<RunEventRow | null> {
    if (this.known[0]?.number === 1) return this.known[0]
    return (await this.before(2))[0] ?? null
  }

  /** How many came to those that are known. */
  private async earlier(): Promise<number> {
    const oldest = this.known[0]?.number ?? 1
    if (oldest <= 1) return 0
    const page = await this.before(oldest)
    this.known = [...page.reverse(), ...this.known]
    return page.length
  }
}
