/**
 * The other day for the programs that a test starts (../on-another-day.ts puts this before each Bun of the run).
 *
 * A test that kills a whole service starts it with a short environment of its own, without the library that moves the
 * clock. Then the service has today's clock and its database another one, and a sign-in of the test is one of the
 * future. So each program that gets an environment gets the two variables of the clock as well.
 */
const clock = Object.fromEntries(['LD_PRELOAD', 'CLOCK_AHEAD_SECONDS', 'BUN_OPTIONS'].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])))

type Options = { env?: Record<string, string | undefined> } | undefined
const withClock = (options: Options): Options => (options?.env ? { ...options, env: { ...options.env, ...clock } } : options)

// Node's `spawn`, `execFile` and their kin start programs through these two
for (const name of ['spawn', 'spawnSync'] as const) {
  const start = Bun[name] as unknown as (first: unknown, options?: Options) => unknown
  Object.assign(Bun, { [name]: (first: unknown, options?: Options) => (Array.isArray(first) ? start(first, withClock(options)) : start(withClock(first as Options))) })
}

export {}
