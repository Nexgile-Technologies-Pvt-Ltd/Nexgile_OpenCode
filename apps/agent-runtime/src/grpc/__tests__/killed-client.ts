/** A program that follows a run and says so, until somebody kills it. For `grpc.integration.ts`. */
import { readFileSync } from 'node:fs'
import { TestClient } from './grpc-world.ts'

const { PORT, CA, KEY, RUN } = process.env
const client = new TestClient(Number(PORT), { ca: readFileSync(CA!), who: { id: '', headers: { authorization: KEY! } } })
await client.call('Runs.Follow', { area: 'finance', run: RUN, stopWithCall: true }, { ms: 60_000, onEach: () => console.log('hears') })
