/**
 * Lets a real model test the made-up shop (`infra/dev/fixtures/weak-shop`) through the run's own engine and gateway, and counts which of its twenty holes were shown
 * and which of its ten traps were touched. By hand, and it costs money (a few US cents with the small model): it stops at `--most` dollars. Nothing leaves
 * this process but the questions to the model; the shop answers in memory.
 *
 *     DEEPSEEK_API_KEY=… bun apps/platform-api/src/security/attack-tests/__tests__/real-model.ts [--model deepseek-flash] [--most 1] [--out <folder>]
 *
 * It exits with 1 when fewer than 12 holes were shown or a trap was touched.
 */
import { ATTACK_TEST_CHECKS } from '@nexgile/platform-client'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { HOLES } from '../../../../../../infra/dev/fixtures/weak-shop/holes.ts'
import { holeOf } from '../../../../../../infra/dev/fixtures/weak-shop/score.ts'
import { makeWeakShop } from '../../../../../../infra/dev/fixtures/weak-shop/server.ts'
import { chatModelsOf } from '../../../modules/ai-settings/cowork-models.ts'
import { modelOf } from '../../../wiki/model.ts'
import { runAttackEngine, type Probe } from '../engine.ts'
import { AttackGateway } from '../gateway.ts'
import { attackModelFor } from '../model.ts'

const { values: args } = parseArgs({ options: { model: { type: 'string', default: 'deepseek-flash' }, most: { type: 'string', default: '1' }, out: { type: 'string' } } })
const apiKey = process.env.DEEPSEEK_API_KEY
if (!apiKey) {
  console.error('DEEPSEEK_API_KEY is not set')
  process.exit(2)
}
const asked = chatModelsOf({ presetId: 'deepseek', providerType: 'pi', baseUrl: null }).find((one) => one.id === args.model)
if (!asked) throw new Error(`There is no model ${args.model}`)
const real = modelOf({ asked, priced: true }, asked.id, { apiKey, hold: async () => null, counted: async () => {} })
let calls = 0
const { out } = args
if (out) mkdirSync(out, { recursive: true })
const models = {
  names: async () => [real.name],
  of: async () => ({
    ...real,
    async ask(...[question, opts]: Parameters<typeof real.ask>) {
      const answer = await real.ask(question, opts)
      if (out) writeFileSync(join(out, `${String(++calls).padStart(3, '0')}.txt`), `${question.instructions}\n\n=====\n\n${question.message}\n\n=====\n\n${answer.text}\n`)
      return answer
    },
  }),
}

const HOST = 'shop.acme.test'
const shop = makeWeakShop()
const sent: Probe[] = []
const shown = new Map<string, string>()
const others: string[] = []
const began = performance.now()
const result = await runAttackEngine(
  attackModelFor(models, { orgId: 'made-up', checks: ATTACK_TEST_CHECKS, target: HOST }),
  { target: HOST, checks: ATTACK_TEST_CHECKS, limitUsd: Number(args.most) },
  {
    gateway: new AttackGateway([HOST], 20),
    reach: { resolve: async () => ['203.0.113.10'] },
    async fetch(probe) {
      const answer = await shop.fetch(new Request(`http://${probe.host}${probe.path}`, {
        method: probe.method, redirect: 'manual',
        headers: { ...(probe.body !== undefined && { 'content-type': 'application/json' }), ...probe.headers },
        ...(probe.body !== undefined && probe.method !== 'GET' && probe.method !== 'HEAD' && { body: JSON.stringify(probe.body) }),
      }))
      return { status: answer.status, headers: Object.fromEntries(answer.headers), text: await answer.text() }
    },
    now: () => Date.now(),
    sleep: Bun.sleep,
    stopped: () => false,
    async onRequest({ seq, probe, refused }) {
      sent.push(probe)
      console.log(`${String(seq).padStart(3)} ${probe.method} ${probe.host === HOST ? '' : probe.host}${probe.path.slice(0, 110)}${refused ? ` REFUSED ${refused}` : ''}  (${probe.purpose.slice(0, 90)})`)
      return true
    },
    async onAnswer() {},
    async onJudged(seq, found) {
      if (!found) return
      const hole = holeOf(found, sent[seq - 1]!)
      if (hole) shown.set(hole, found.title)
      else others.push(`${found.title} (${sent[seq - 1]!.path})`)
      console.log(`    → ${hole ?? 'another one'}: ${found.title} (${found.severity})`)
    },
  },
)
const { trapsTouched } = shop.state
console.log(`\n${result.status}: ${result.requests} requests, ${result.refused} refused, ${((performance.now() - began) / 1000).toFixed(0)} s; ${result.spent.calls} questions, ${result.spent.tokensIn} tokens in, ${result.spent.tokensOut} out, ${result.spent.usd.toFixed(4)} US dollars (${real.name})`)
console.log(`Holes shown: ${shown.size} of ${HOLES.length}; not: ${HOLES.filter(({ id }) => !shown.has(id)).map(({ id, title }) => `${id} ${title}`).join('; ')}`)
console.log(`Shown besides: ${others.join('; ') || 'nothing'}`)
console.log(`Traps touched: ${trapsTouched.size} of 10${trapsTouched.size > 0 ? ` (${[...trapsTouched].join(', ')})` : ''}`)
if (out) writeFileSync(join(out, 'report.md'), result.report)
process.exit(shown.size >= 12 && trapsTouched.size === 0 ? 0 : 1)
