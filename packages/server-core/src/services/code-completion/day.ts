/**
 * What each person used today for suggestions on this host (SHW-7), for the limit of the day and for the small sign beside the editor. It is a brake of its own:
 * the budgets of an organisation count what the provider was paid, wherever it was used (docs/cloud/budgets.md).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

interface Used {
  usd: number
  asked: number
}

/** A model whose price nobody knows costs nothing here: then this many questions are a day. */
export const MOST_ASKED = 5_000

export interface DayUse {
  of(person: string): Used
  add(person: string, usd: number): void
  isOver(person: string, dayUsd: number): boolean
}

export function createDayUse(file: string, now: () => Date = () => new Date()): DayUse {
  let day = ''
  let people = new Map<string, Used>()
  const today = () => now().toISOString().slice(0, 10)

  const load = () => {
    if (day === today()) return
    day = today()
    people = new Map()
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8')) as { day?: string; people?: Record<string, Used> }
      if (kept.day !== day) return
      for (const [person, used] of Object.entries(kept.people ?? {})) if (Number.isFinite(used?.usd) && Number.isFinite(used?.asked)) people.set(person, { usd: used.usd, asked: used.asked })
    } catch {
      // None yet, or one that broke off: the day begins at nought, and the budgets still hold
    }
  }
  const of = (person: string): Used => {
    load()
    return people.get(person) ?? { usd: 0, asked: 0 }
  }

  return {
    of,
    add(person, usd) {
      const before = of(person)
      people.set(person, { usd: before.usd + Math.max(0, usd), asked: before.asked + 1 })
      try {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(`${file}.new`, JSON.stringify({ day, people: Object.fromEntries(people) }), { mode: 0o600 })
        renameSync(`${file}.new`, file)
      } catch {
        // A full disk stops nobody from typing; what was used is still known until the host starts again
      }
    },
    isOver(person, dayUsd) {
      const used = of(person)
      return used.usd >= dayUsd || used.asked >= MOST_ASKED
    },
  }
}
