/** The tests that every worker has to pass, with the real Runtime in place of the played one: so the two have the same rules. */
import { PROBE, started, workerTests } from '@nexgile/adk/worker/__tests__'
import { RealRuntime } from './real-runtime.ts'

workerTests('TypeScript, with the real Runtime', (env) => started([process.execPath, PROBE], env), { runtime: (times) => RealRuntime.start(times) })
