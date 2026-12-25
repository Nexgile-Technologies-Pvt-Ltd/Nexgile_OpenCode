/** `bun packages/adk/src/worker/__tests__/play.ts [port]`: plays the Runtime for the tests of a worker in any language, until it is ended. */
import { PlayedRuntime } from './played-runtime.ts'

const played = await PlayedRuntime.start({ port: Number(process.argv[2] ?? 0) })
console.log(JSON.stringify({ address: played.address, key: played.key }))
