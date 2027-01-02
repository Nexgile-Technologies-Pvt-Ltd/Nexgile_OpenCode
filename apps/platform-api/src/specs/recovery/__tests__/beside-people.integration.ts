/**
 * A long run beside people (WLK, #2231): a scripted agent writes, and at the same time three people take its pages over, take that back, write in them,
 * rename, move and delete them, decide what it suggests, change the map, and pause and go on with the run, chosen by chance. Once with the run of areas,
 * pages and designs of a small shop, once with a tree whose branches write at the same time. Nobody may get an error of ours, no work may stay without an
 * end, and no word of a person may go.
 * It says nothing for sure in a few seconds, so it runs only when it is asked for:
 *   CHANCE_MS=60000 TEST_DATABASE_URL=… bun test ./apps/platform-api/src/specs/recovery/__tests__/beside-people.integration.ts
 */
import { afterEach, describe, setDefaultTimeout, test } from 'bun:test'
import { WebSocketRouteRegistry } from '../../../server.ts'
import type { OrgsWorld, Person } from '../../../../test/helpers/two-orgs.ts'
import { branchWorld, writesAll } from '../../../../test/helpers/branch-world.ts'
import { families } from '../../../../test/helpers/tree-run.ts'
import { startCollab } from '../../collab/index.ts'
import type { Project } from '../../connections/__tests__/world.ts'
import { SMALL_SHOP } from '../../design-map/__tests__/small-shop.ts'
import { startDocumentFacts } from '../../document-facts.ts'
import { startFeatureRules } from '../../feature-rules.ts'
import { startRuleNumbers } from '../../rule-numbers.ts'
import { startSearchIndex } from '../../search/index.ts'
import { putMember, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import { busyPeople, clockGoesOn, datesOfTheDatabase, documentsOf, pagesToOpen, pause, Seen } from './busy-people.ts'
import { writeDesigns } from './design-agent.ts'
import { writePage } from './page-agent.ts'
import { fence, NOTHING_MORE, runWorld, type Turn } from './run-world.ts'

setDefaultTimeout(3_600_000)
const CHANCE_MS = Number(process.env.CHANCE_MS ?? 0)

/** What ends what a test began, the last first. */
const stops: Array<() => unknown> = []
/** What the service does beside its requests. */
function listens(w: OrgsWorld): void {
  const { db, logger } = w.deps
  const now = () => w.clock.now
  stops.push(startRuleNumbers({ db, logger, now, enabled: () => true }), startSearchIndex({ db, logger, now }), startFeatureRules({ db, logger, now, enabled: () => true }), startDocumentFacts({ db, logger }))
  clockGoesOn(w)
}
afterEach(async () => {
  while (stops.length > 0) await stops.pop()!()
}, 60_000)

const CODE = 'services/ordering-api/src/index.ts'

describe.skipIf(!CHANCE_MS)('three people work in a project while an agent writes in it, chosen by chance: nothing of theirs goes, and everything comes to its end', () => {
  test('a run of areas, pages and designs', async () => {
    const w = await runWorld('beside', { shop: SMALL_SHOP })
    stops.push(() => w.stop())
    const { x, P, agent } = w
    listens(x.w)
    const pages = pagesToOpen(x.w, x.webSockets)
    stops.push(() => pages.close())
    const seen = new Seen()
    const { problems } = seen
    const count = seen.count.bind(seen)
    let rounds = 0

    for (const until = Date.now() + CHANCE_MS; Date.now() < until && problems.length <= 20; rounds++) {
      await w.fresh()
      await datesOfTheDatabase(x.w)
      const p: Project = await x.project()
      await x.w.t.db.withOrg(x.A, (tx) => putMember(tx, { audit: x.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => x.w.clock.now }, { userId: P.owner.userId, source: 'person' }, p.id, P.stranger.userId, 'editor'), { userId: P.owner.userId })
      await x.connect(p, 'shop')

      // ---- the agent ----
      let features = 0
      /** It suggests something in pages that are there by now. */
      const suggests = async (t: Turn) => {
        for (const d of (await documentsOf(x.w, p.id)).filter((one) => one.kind === 'feature' && /What feature \d+ is for\./.test(one.markdown) && Math.random() < 0.4).slice(0, 2)) {
          await pause(50)
          if (t.kind !== 'area') return
          const said = await t.callWithRules('suggest_spec_change', { document: d.id, kind: 'insert', quote: { exact: /What feature \d+ is for\./.exec(d.markdown)![0] }, text: ' The code says it too.', note: 'Found beside it.' })
          count('agent suggests', said.isError ? `${said.code} ${said.text.slice(0, 80)}` : 'ok')
        }
      }
      agent.answers = async (t: Turn) => {
        await pause(150)
        if (t.kind === 'map') return NOTHING_MORE
        if (t.kind === 'merge') return fence({ merges: [] })
        for (let i = 0; i < 4; i++) {
          const n = ++features
          const ref = `REQ-F${String.fromCharCode(65 + Math.floor(n / 26), 65 + (n % 26))}-001`
          const made = await t.callWithRules('propose_document', {
            type: 'feature',
            title: `Feature ${n}`,
            summary: 'From the code',
            markdown: `## Overview\n\nWhat feature ${n} is for.\n\n## Requirements\n\n### ${ref}: Keep ${n}\n\n#### Acceptance Criteria\n\n1. WHEN somebody saves ${n} THE SYSTEM SHALL keep it for 30 days.\n2. IF nothing is there THEN THE SYSTEM SHALL say so.\n`,
            evidence: [1, 2].map((c) => ({ rule: `${ref.replace('REQ-', 'AC-')}.${c}`, path: CODE, lineFrom: 1, lineTo: 1, quote: SMALL_SHOP[CODE]!.split('\n')[0] })),
          })
          count('agent proposes', made.isError ? `${made.code}` : 'ok')
          if (made.isError) console.log('agent', made.text.slice(0, 200))
          await pause(80)
        }
        await suggests(t)
        return 'The features are proposed.'
      }
      const late = (write: (t: Turn) => Promise<string>) => async (t: Turn) => {
        await pause(200)
        await suggests(t)
        return write(t)
      }
      agent.pages = late(writePage)
      agent.designs = late(writeDesigns)

      const id = await w.started(p, 20)

      const busy = busyPeople({ w: x.w, orgId: x.A, people: [P.owner, P.editor, P.stranger], projectId: p.id, runId: id, seen, pages })
      const state = async () => (await w.runOf(p, id)).state
      const goOn = (o: { minutes: number }) => w.work(p, id, o).catch((err: Error) => problems.push(`the run threw: ${err.message.slice(0, 400)}`))
      // somebody pauses it again and again, and goes on with it
      for (const late = Date.now() + 20_000; Date.now() < late && !['done', 'stopped'].includes(await state()); await Bun.sleep(20)) await goOn({ minutes: 1 })
      await busy.stop()
      for (let i = 0; i < 5 && !['done', 'stopped'].includes(await state()); i++) {
        if ((await state()) === 'paused') await busy.goOn()
        await goOn({ minutes: 60 })
      }
      await busy.taken()
      await w.idle()
      await busy.check()
      for (const one of agent.problems) count('agent problem', one)
    }
    seen.end(rounds)
  })

  test('a tree whose branches write at the same time', async () => {
    const b = await branchWorld('beside-tree')
    const { deps, t } = b.w
    const { logger, authenticator, flags, auditSink: audit } = deps
    const config = { ...deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100 }
    const webSockets = new WebSocketRouteRegistry()
    const collab = await startCollab({ db: t.db, config, logger, authenticator, audit, flags, now: () => b.w.clock.now, webSockets })
    stops.push(() => collab.close().then(b.close))
    listens(b.w)
    const pages = pagesToOpen(b.w, webSockets)
    stops.push(() => pages.close())
    const seen = new Seen()
    let rounds = 0

    for (const until = Date.now() + CHANCE_MS; Date.now() < until && seen.problems.length <= 20; rounds++) {
      await b.fresh()
      await datesOfTheDatabase(b.w)
      const ids = await b.withTree(families(6, 2))
      const write = writesAll()
      b.agent.script = async (t) => {
        // a model needs time, and people do something meanwhile
        const propose = t.propose
        t.propose = async (page) => {
          await pause(400)
          return propose(page)
        }
        await write(t)
      }
      const approved = await b.approve(ids)
      if (approved.status !== 200) throw new Error(approved.text)
      const busy = busyPeople({ w: b.w, orgId: b.A, people: [b.people.owner, b.people.editor, b.people.second], ...ids, seen, pages })
      const ended = async () => ['done', 'stopped'].includes((await b.run(ids)).state)
      const goOn = (o: { minutes: number }) => b.go(ids, o).catch((err: Error) => seen.problems.push(`the run threw: ${err.message.slice(0, 400)}`))
      for (const late = Date.now() + 20_000; Date.now() < late && !(await ended()); await Bun.sleep(20)) await goOn({ minutes: 1 })
      await busy.stop()
      for (let i = 0; i < 5 && !(await ended()); i++) {
        if ((await b.run(ids)).state === 'paused') await busy.goOn()
        await goOn({ minutes: 600 })
      }
      await busy.taken()
      await busy.check()
      for (const one of b.problems) seen.count('agent problem', one)
    }
    seen.end(rounds)
  })
})
