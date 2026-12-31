/**
 * The door before PostgreSQL (`agents/faults/door.ts`) as a program of its own. Everything that platform-api asks its database goes
 * through it, some thousand questions a second: in the program that plays forty people each of them would wait until those people
 * are done, and the pages would look slow.
 */
import { Door } from '../agents/faults/door.ts'

export class OwnDoor {
  private constructor(
    private readonly program: Bun.Subprocess<'pipe', 'pipe', 'inherit'>,
    private readonly says: () => Promise<string>,
    readonly address: string,
  ) {}

  /** `command`: what stands before `bun`, such as `taskset -c 0`. */
  static async before(databaseUrl: string, command: readonly string[] = []): Promise<OwnDoor> {
    const program = Bun.spawn([...command, 'bun', '--no-env-file', import.meta.path], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', env: { PATH: process.env.PATH!, DOOR_TO: databaseUrl } })
    const lines = program.stdout.pipeThrough(new TextDecoderStream()).getReader()
    let left = ''
    const says = async (): Promise<string> => {
      while (!left.includes('\n')) {
        const { value, done } = await lines.read()
        if (done) throw new Error('The door before the database ended.')
        left += value
      }
      const [line, ...rest] = left.split('\n')
      left = rest.join('\n')
      return line!
    }
    return new OwnDoor(program, says, await says())
  }

  /** Cuts every connection, and lets nobody in for so long. */
  async shutFor(ms: number): Promise<void> {
    this.program.stdin.write(`${ms}\n`)
    await this.program.stdin.flush()
    await this.says()
  }

  async close(): Promise<void> {
    this.program.kill()
    await this.program.exited
  }
}

if (import.meta.main) {
  const door = await Door.before(process.env.DOOR_TO!)
  console.log(door.address)
  for await (const ms of console) {
    await door.shutFor(Number(ms))
    console.log('open')
  }
}
