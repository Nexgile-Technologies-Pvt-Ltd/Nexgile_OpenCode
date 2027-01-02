/**
 * Nexgile has another address now (docs/cloud/single-customer.md, "Another address"): a machine of the company goes on with the new one in its settings, as the machine that it was, and one whose settings name
 * another Nexgile ends and touches nothing. The program itself, with the Docker of this computer and no workspace on it.
 *
 * Skipped with a printed reason without Docker.
 */
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newKey } from '../../../../../own-machine/src/identity.ts'
import { machinesWorld, until, type MachinesWorld } from './machines-world.ts'
import { docker, heard, Program } from './real-program.ts'

setDefaultTimeout(120_000)

const isHere = (await docker('info', '--format', '{{.ServerVersion}}').catch(() => ({ code: 1 }))).code === 0
if (!isHere) console.warn('[moved] skipped: Docker does not answer')
let m: MachinesWorld | null = null
let program: Program | null = null

afterAll(async () => {
  await program?.stop()
  if (program) rmSync(program.folder, { recursive: true, force: true })
  await m?.close()
})

test.skipIf(!isHere)('the new address in the settings is enough, and at another Nexgile the program ends', async () => {
  m = await machinesWorld('moved')
  const here = (program = new Program(m.network.url, { image: 'nexgile/not-here:none' }))
  await here.join(m)
  await here.stop()
  const file = join(here.folder, 'machine.json')
  const identity = () => JSON.parse(readFileSync(file, 'utf8'))
  const good = identity()
  expect(good.server).toBe(m.network.url)

  // another Nexgile: it knows no such certificate, and neither this key
  for (const certificate of [{ ...good.certificate, id: crypto.randomUUID() }, { ...good.certificate, privateKey: newKey().privateKey }]) {
    writeFileSync(file, JSON.stringify({ ...good, server: 'https://before.nexgile.test', certificate }))
    const { code, text } = await here.run('run')
    expect(code).not.toBe(0)
    expect(text).toContain(`This machine was paired at https://before.nexgile.test, and its settings name ${m.network.url}, where nobody knows it.`)
    expect(identity()).toMatchObject({ server: 'https://before.nexgile.test', certificate })
  }

  // the same one, which has moved
  writeFileSync(file, JSON.stringify({ ...good, server: 'https://before.nexgile.test' }))
  const before = here.lines.length
  here.start()
  await heard(here, until(() => here.lines.slice(before).some(({ event }) => event === 'line.connected'), 40_000, 'the program is connected at the new address'))
  await heard(here, until(() => identity().server === m!.network.url, 10_000, 'the new address is written down'))
  expect(identity()).toMatchObject({ machineId: good.machineId, certificate: { id: good.certificate.id } })
  expect((await m.shown(here.machineId)).state).toBe('works')
})
