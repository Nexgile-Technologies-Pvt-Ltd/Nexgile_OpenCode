/** What a run needs of this machine (run.ts): the local stack, the recorder with the real model, a test person, the product. */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { setFlag } from '../../../apps/web/e2e/support/admin.ts'
import { signedInRequestContext } from '../../../apps/web/e2e/support/fixtures.ts'
import { platformClient } from '../../../apps/web/e2e/support/platform.ts'
import { stackPaths } from '../../cloud-dev/paths.ts'
import { isAlive, readMeter } from '../../oss-harness/meter.ts'
import { MODELS } from '../../oss-harness/recorder.ts'
import { connectModels } from '../../oss-harness/start.ts'
import { hostsAreThere, loadProduct } from '../material/load.ts'
import { ROOT } from '../material/places.ts'
import type { RunPart } from '../shape.ts'
import type { Host } from './run.ts'
import { CannotRun, PRODUCT_OF, runsDirOf } from './state.ts'
import { recorderMoney } from './world.ts'

export const RUN_MODELS = { quick: MODELS[0].upstream, strong: MODELS[1].upstream } as const
const OWNER = 'owner@acme.test'
/** `page` gets a project of its own, so that nothing in it was written before. */
const PROJECT: Partial<Record<RunPart, { project: string; name: string }>> = { page: { project: 'PAGE', name: 'Invoice approval, one page' } }

export function thisMachine(o: { say: (line: string) => void; isInterrupted: () => boolean; owner?: string; env?: Readonly<Record<string, string | undefined>> }): Host {
  const { dataDir } = stackPaths()
  const { owner = OWNER } = o
  return {
    runsDir: runsDirOf(),
    async check(parts) {
      if (!(o.env ?? process.env).DEEPSEEK_API_KEY) throw new CannotRun('DEEPSEEK_API_KEY is missing in the environment: a real model writes here, and that is its key')
      for (const product of new Set(parts.map((p) => PRODUCT_OF[p]))) await hostsAreThere(product, undefined)
      if (!isAlive(readMeter(dataDir)?.pid)) throw new CannotRun('the recorder does not run, which brings the real model and counts its cost: start the stack with `bun run oss:harness up`')
    },
    commit: () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
    defaultModel: RUN_MODELS.quick,
    async signIn() {
      const { request } = await signedInRequestContext(owner)
      const api = platformClient(request)
      return { api, userId: (await api.call('me.get', {})).user.id, dispose: () => request.dispose() }
    },
    async makeOrg(api, model, switches) {
      const slug = `depth-${randomBytes(4).toString('hex')}`
      const { org } = await api.call('orgs.create', { body: { name: 'Specs in full depth', slug } })
      await connectModels(api, org.id, MODELS.find((m) => m.upstream === model)!.id)
      for (const key of switches) await setFlag(key, '--enabled', 'true', '--allow-org', slug)
      return { id: org.id, slug }
    },
    async load(part, org, without) {
      const loaded = await loadProduct({ product: PRODUCT_OF[part], org: org.slug, as: owner, without, say: (line) => o.say(`  + ${line}`), ...PROJECT[part] })
      return { id: loaded.projectId, key: loaded.projectKey, url: loaded.url }
    },
    money: (budgetUsd, spentBefore) => recorderMoney({ dataDir, budgetUsd, spentBefore }),
    meterUsd: () => readMeter(dataDir)?.spentUsd ?? 0,
    isInterrupted: o.isInterrupted,
    say: o.say,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  }
}
