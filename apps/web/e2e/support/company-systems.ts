/**
 * MCH-12 (#2337): the made-up company's network (`infra/dev/company-network.ts`) beside the browser, and the real relay in it, so that a test opens
 * its systems for workspaces and a workspace reaches them. The parts of the file that name the systems come from the network itself.
 */
import type { ChildProcess } from 'node:child_process'
import { resolve } from 'node:path'
import { setFlag } from './admin.ts'
import { expect } from './fixtures.ts'
import { Plant, turnRelaysOn, type Started } from '../specs/support/company-plant.ts'
import { clientOf, type SpecsTeam } from '../specs/support/specs-fixtures.ts'

const NETWORK = resolve(import.meta.dirname, '../../../../infra/dev/company-network.ts')
export const SWITCH = 'cloud.private_network'

interface Company extends Started {
  addresses: { packages: string; links: string; api: string; wiki: string; secret: string; database: string | null }
  relay: { hosts: string[]; systems: object[] }
}
interface Asked {
  asked: { system: 'packages' | 'api' | 'wiki' | 'secret'; method: string; path: string; isKnown: boolean }[]
  added: string[]
}

export class CompanySystems extends Plant<Company, { do: 'asked' }> {
  /** Other parts than the company's, such as a second name for the same system, or a thousand of them. */
  more: object[] = []
  /** The addresses of those that the relay may call. */
  hosts: string[] = []
  private ended: Promise<number | null> = Promise.resolve(null)

  constructor(options: { database?: boolean; mirror?: boolean; tools?: boolean } = {}) {
    super({ system: NETWORK, args: [...(options.database ? [] : ['--no-database']), ...(options.mirror ? ['--mirror'] : []), ...(options.tools ? ['--tools'] : [])], tokens: [], named: ({ at }) => ({ ...at.relay, hosts: [...at.relay.hosts, ...this.hosts], systems: [...at.relay.systems, ...this.more] }) })
  }
  /** Its database is a program of its own, which a killed network leaves running: so the network hears that the test is over, and ends both. */
  protected override end(system: ChildProcess): void {
    system.disconnect()
  }
  asked(): Promise<Asked> {
    return this.ask<Asked>({ do: 'asked' })
  }
  /** Paired as `name`, and running. */
  async connect(team: SpecsTeam, name: string): Promise<void> {
    this.write(true)
    await this.pair(team, name)
    this.ended = this.run('run')
  }
  /** With the file as it is by now: the relay reads it when it starts. */
  async startAgain(): Promise<void> {
    this.stopRelay()
    await this.ended
    this.write(true)
    this.ended = this.run('run')
  }
}

/** The switch of the systems, and those of the relays, for one organisation. */
export async function turnSystemsOn(team: SpecsTeam, isOn = true): Promise<void> {
  if (isOn) await turnRelaysOn(team)
  await setFlag(SWITCH, isOn ? '--allow-org' : '--remove-allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags[SWITCH], { timeout: 30_000 }).toBe(isOn)
}
