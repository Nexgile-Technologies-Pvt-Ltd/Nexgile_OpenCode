import type { Stop } from './rounds.ts'

const ROADS = process.env.ROADS_URL ?? 'https://roads.example/v1'

/** How long a car needs, as the service for roads says it. It takes up to 100 pairs in one request. */
export async function minutesBetween(from: Stop, to: Stop): Promise<number> {
  const answer = await fetch(`${ROADS}/minutes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pairs: [[place(from), place(to)]] }) })
  const { minutes } = (await answer.json()) as { minutes: number[] }
  return minutes[0]!
}

const place = (stop: Stop): string => `${stop.street}, ${stop.town}`
