import { test } from 'bun:test'

/** One test of a shared set. It fails by throwing, so that a test can also show that a broken part does not pass it. */
export interface Case<Make> {
  name: string
  run(make: Make): Promise<void>
}

/** How long a test may take with a real part behind it. */
const TIMEOUT_MS = 60_000

export function runCases<Make>(cases: ReadonlyArray<Case<Make>>, make: Make): void {
  for (const { name, run } of cases) test(name, () => run(make), TIMEOUT_MS)
}

/** The names of the cases that a part does not pass. */
export async function failedCases<Make>(cases: ReadonlyArray<Case<Make>>, make: Make): Promise<string[]> {
  const failed: string[] = []
  for (const { name, run } of cases) await run(make).catch(() => failed.push(name))
  return failed
}

/** Looks again and again until something holds. It never waits for a fixed time. */
export async function until(what: string, holds: () => boolean | Promise<boolean>, patienceMs = 20_000): Promise<void> {
  const end = Date.now() + patienceMs
  while (!(await holds())) {
    if (Date.now() > end) throw new Error(`Waited ${patienceMs} ms, and it did not happen: ${what}`)
    await new Promise(resolve => setTimeout(resolve, 1))
  }
}

/** A promise that the test resolves. */
export function gate(): { open(): void; opened: Promise<void> } {
  let open!: () => void
  const opened = new Promise<void>(resolve => (open = resolve))
  return { open, opened }
}

/** What a promise was rejected with. Throws when it was not. */
export async function rejection(promise: Promise<unknown>): Promise<Error> {
  let value: unknown
  try {
    value = await promise
  } catch (error) {
    return error as Error
  }
  throw new Error(`It did not reject; it gave ${JSON.stringify(value)}`)
}
