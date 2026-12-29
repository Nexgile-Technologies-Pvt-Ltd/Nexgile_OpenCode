/**
 * A whole trial with nothing made up but its place (HST-1): from the press to the first page, a night, and the end, with the time that each takes.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { StudioTrialLook } from '@nexgile/platform-client'
import { MADE_UP_USAGE } from '../../../../../../infra/dev/made-up-messages.ts'
import { stepTrial, watchTrials } from '../jobs.ts'
import { openKeys } from '../keys.ts'
import { TRIAL_MODELS_PATH } from '../models.ts'
import { type Browser, type RealWorld, realWorld } from './real-world.ts'

let all: RealWorld
beforeAll(async () => {
  all = await realWorld()
}, 60_000)
afterAll(() => all?.close())

test('from the press to the first page, over a night, to the end', async () => {
  const { w, c, app, env, folder, look } = all
  const path = `${all.studio}/trial`
  const until = (id: string, state: string) => all.until(id, ({ trial }) => trial?.state === state)
  const { owner, editor } = c.members.A
  const asked = await app.call(owner, 'POST', path, {})
  expect(asked.status).toBe(201)
  const { id } = (asked.body as StudioTrialLook).trial!
  const times: Record<string, number> = { ready: await until(id, 'ready') }

  const { trial } = await look()
  expect(trial).toMatchObject({ state: 'ready', problem: null })
  const [runtime] = await w.t.admin`select r.name, r.version, r.last_seen_at is not null as seen from studio_runtimes r join studio_trials t on t.runtime_id = r.id where t.id = ${id}`
  expect(runtime).toMatchObject({ seen: true })

  let began = performance.now()
  const mine = all.browser(owner)
  const page = await mine.open('/areas/trial')
  times.enter = Math.round(performance.now() - began)
  expect([page.status, new URL(page.address).pathname]).toEqual([200, '/areas/trial'])
  expect(page.text).toContain('<div id="root"')
  const at = new URL(page.address).origin
  const meOf = async (browser: Browser) => JSON.parse((await browser.go(`${at}/api/v1/me`, { headers: { accept: 'application/json' } })).text)
  const me = await meOf(mine)
  expect(me.areas).toMatchObject([{ id: 'trial', roles: ['approver', 'auditor', 'builder', 'operator'] }])
  // somebody else of the organisation is somebody else in the trial, too, and looks after nothing there
  const theirs = all.browser(editor)
  await theirs.open('/')
  const them = await meOf(theirs)
  expect(them.areas).toMatchObject([{ roles: ['approver', 'auditor', 'builder'] }])
  expect(them.id).not.toBe(me.id)
  // who is not in through Studio does not come in, also with an address that works for others
  expect((await all.browser(editor).go(`${at}/areas/trial`)).status).toBe(404)

  // the key of the machine opens a model, and the maker's own key is nowhere on the volume or in the database
  const { models } = await w.t.db.withOrg(c.orgA.id, async (tx) => {
    const [row] = await tx.named('test.trial_keys')<{ machineId: string; keys: Uint8Array }>`select machine_id as "machineId", keys_encrypted as keys from studio_trials where id = ${id}`
    return openKeys(app.deps.keys, tx, row!.machineId, row!.keys)
  }, { name: 'test' })
  const said = await fetch(`${env.studioAddress}${TRIAL_MODELS_PATH}/v1/messages`, { method: 'POST', headers: { 'x-api-key': models }, body: JSON.stringify({ model: 'claude-sonnet-5-6', max_tokens: 10, stream: true, messages: [{ role: 'user', content: 'x' }] }) })
  expect([said.status, (await said.text()).includes('message_stop')]).toEqual([200, true])
  expect(Number((await look()).trial!.spentUsd)).toBeCloseTo((MADE_UP_USAGE.input_tokens * 2 + MADE_UP_USAGE.output_tokens * 10) / 1e6, 9)
  // its file with the keys is gone since it answers
  expect((await readdir(join(folder, id))).filter((name) => name.endsWith('.json') && name !== 'keys.json')).toEqual([])

  // nobody comes for a while: the machine is gone, and the next person wakes it
  await w.t.admin`update studio_trials set last_used_at = now() - interval '1 hour', next_at = now() where id = ${id}`
  await until(id, 'sleeping')
  await watchTrials(env)
  expect(await env.machines.list()).toEqual([])
  const waits = await mine.go(`${at}/areas/trial`)
  expect([waits.status, waits.text.includes('wakes up')]).toEqual([503, true])
  // the page asks again by itself every two seconds
  began = performance.now()
  while ((await mine.go(`${at}/areas/trial`)).status !== 200 && performance.now() - began < 40_000) await Promise.all([Bun.sleep(2_000), stepTrial(env, id)])
  times.woken = Math.round(performance.now() - began)
  expect((await look()).trial!.state).toBe('ready')
  expect(await meOf(mine)).toEqual(me)

  expect((await app.call(owner, 'POST', `${path}/end`, { trialId: id })).status).toBe(200)
  times.ended = await until(id, 'ended')
  expect(await env.machines.list()).toEqual([])
  expect(existsSync(join(folder, id))).toBe(false)
  const name = `trial_${id.replaceAll('-', '')}`
  expect([...(await w.t.admin`select datname as name from pg_database where datname = ${name} union all select rolname from pg_roles where rolname like ${`${name}%`}`)]).toEqual([])
  // what the door knows of somebody, it knows for five seconds
  await Bun.sleep(5_100)
  expect((await mine.go(`${at}/areas/trial`)).status).toBe(404)
  console.log(`ready ${times.ready} ms, first page ${times.enter} ms, woken ${times.woken} ms, ended ${times.ended} ms`)
  expect(times.ready).toBeLessThan(60_000)
}, 180_000)
