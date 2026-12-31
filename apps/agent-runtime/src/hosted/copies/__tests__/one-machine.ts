/** The program of one machine for the tests of this folder: as infra/hosted/index.ts, with shorter times for its copies, and with its whole log on the way out. One process has one Runtime. */
import { askThisMachineDirectly } from '../../../inside.ts'
import type { Log } from '../../../log.ts'
import { readMachine, startMachine } from '../../machine.ts'

const say = (level: string) => (event: string, more?: object): void => void process.stdout.write(`${JSON.stringify({ level, event, ...more })}\n`)
askThisMachineDirectly()
const machine = await startMachine({ ...(await readMachine(process.env)), copies: { times: JSON.parse(process.env.TEST_COPY_TIMES ?? '{}') as object } }, { info: say('info'), warn: say('warn'), error: say('error') } as Log)
say('info')('listens', { port: machine.port })
const told = Promise.withResolvers<null>()
process.on('SIGTERM', () => told.resolve(null))
// whoever started it is gone
if (process.env.NEXGILE_HOSTED_ENDS_WITH_INPUT === '1') process.stdin.on('end', () => told.resolve(null)).resume()
const why = await Promise.race([machine.broken, told.promise])
if (why !== null) say('error')('broken', { why })
await machine.stop()
process.exit(why === null ? 0 : 1)
