/** The program with the made-up systems of all ready projects around it: for the tests that run the tests of these projects. */
import { type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { COMMENT_KEYS, withComments } from './comment-connections.ts'
import { withDesk } from './desk-connection.ts'
import { PROJECT_KEYS, withProjects } from './project-connections.ts'
import { VISIT_KEYS, withVisits } from './visit-connections.ts'

export interface ReadyBench {
  world: BenchWorld
  bench: ProgramBench
  stop(): Promise<void>
}

/** `change`: of the settings as text. */
export async function startReadyBench(change: (text: string) => string = (text) => text): Promise<ReadyBench> {
  const [world, apps]: [BenchWorld, FakeApps] = await Promise.all([startBenchWorld(), startFakeApps({ port: 0 })])
  Object.assign(world.installation.env, { DESK_PASSWORD: DEV_SERVICELY.users['svc.agents'].password, ...VISIT_KEYS, ...COMMENT_KEYS, ...PROJECT_KEYS })
  const bench = world.bench({ rooms: 60 }, world.settings((text) => change(withProjects(apps)(withComments(apps)(withVisits(apps)(withDesk(world)(text)))))))
  return {
    world, bench,
    async stop() {
      await bench.close()
      await Promise.all([world.stop(), apps.stop()])
    },
  }
}
