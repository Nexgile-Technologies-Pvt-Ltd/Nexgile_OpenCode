/** Ready connections for "Check everything" (RDY-3) in the browser tests: each stands for something that can happen to a check, and none is used by anybody else. */
import { copyOf, type PersonDoes } from '@nexgile/agent-connectors/proof'
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import type { CheckerParts } from '@nexgile/agent-runtime/connection-checks'
import { DEV_TODOIST, type FakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import { between } from '../../../../infra/dev/connection-copies/between.ts'
import { COPIES } from '../../../../infra/dev/connection-copies/accounts.ts'
import { marksIn } from '../../../../infra/dev/connection-copies/marks.ts'

/** The first one is there for tests, the other one for real work. */
export const CHECK_AREAS = ['assay', 'hallmark'] as const
/** The name of a connection in `assay`, and what stands behind it. */
const CONNECTIONS = {
  tasks: 'todoist',
  /** Our copy of it says something else than the system (`copy`). */
  projects: 'clickup',
  /** A person has to do something over there. */
  bookings: 'calendly',
  /** Its sign-in ends in the middle (`signIn`), so something is left. */
  tickets: 'zendesk',
  /** It takes its time (`slow`). */
  issues: 'linear',
  office: 'microsoft-365-program',
} as const

export class ChecksDesk {
  readonly env: Record<string, string> = {}
  readonly given: Record<string, Record<string, string>> = {}

  private constructor(private readonly world: World, private readonly way: ReturnType<typeof between>) {}

  static async open(apps: FakeApps): Promise<ChecksDesk> {
    const world = apps.openWorld()
    world.limits(false)
    const desk = new ChecksDesk(world, between(world.url))
    for (const [name, copy] of Object.entries(CONNECTIONS)) {
      const { before, token, finds, secret, given = {} } = COPIES[copy]!
      await before?.(world)
      desk.env[envOf(name)] = (await token?.(world)) ?? secret
      desk.given[name] = { ...given, ...(await finds?.(world)) }
    }
    return desk
  }

  connections(area: string): string {
    if (!(CHECK_AREAS as readonly string[]).includes(area)) return ''
    const line = (name: string, settings: object, secret: string, about: object = { test: true }): string => `      ${name}: ${JSON.stringify({ kind: 'app', settings: { ...settings, made_up: this.way.url, per_second: 1_000 }, secret: { env: secret }, ...about })}\n`
    const lines = Object.entries(CONNECTIONS).map(([name, copy]) => {
      const { system = copy, sign_in = 'key', fields } = COPIES[copy]!
      return line(name, { app: system, sign_in, ...(fields && { fields }) }, envOf(name))
    })
    return area === 'hallmark' ? lines[0]! : [...lines, line('of-each', { app: 'todoist', sign_in: { person: { client_id: DEV_TODOIST.clientId } } }, 'TODOIST_CLIENT')].join('')
  }

  /** What the Runtime thinks that ClickUp answers. */
  copy: CheckerParts['copyOf'] = async (app) => {
    const { lines, ends } = await COPY_RECORDS[app]!()
    return copyOf({ ends, lines: app === 'clickup' ? JSON.parse(JSON.stringify(lines).replaceAll('"date_created":', '"created_at":')) : lines })
  }
  /** How long an answer takes from now on, of all of them. */
  slow = (ms: number): void => this.way.slow(ms)
  /** Of `tickets`. */
  signIn(isOver: boolean): void {
    if (isOver) this.world.fault({ service: 'zendesk', fault: 'token_ended', times: 100_000 })
    else this.world.clearFaults()
  }
  /** What somebody does over there whom the check has asked. */
  async does(name: keyof typeof CONNECTIONS, question: PersonDoes): Promise<void> {
    await COPIES[CONNECTIONS[name]]!.person!(this.world, question)
  }
  /** What stands over there with the name of a check. */
  marks = (name: keyof typeof CONNECTIONS): string[] => marksIn(this.world, CONNECTIONS[name])
  stop = (): void => void this.way.stop()
}
const envOf = (name: string): string => `CHECK_${name.toUpperCase()}`
