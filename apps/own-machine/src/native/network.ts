/**
 * MCH-11 (#2336): the agent's account reaches nothing outside of this machine by itself: the firewall of the system holds it back. What is left to it is the gateway of
 * its workspace, a port of this machine, which lets through what the organisation allows (../egress.ts says the rules).
 *
 * Names of other machines it can still ask for: on both systems a service of the system does that for every program. So a name that an agent makes up can carry some
 * letters out to whoever answers for that name. Services of the system that fetch something for whoever asks are like that, too: those that are known to bring a lot out
 * are closed here, for everybody on the machine, and ../../test/ways-out.test.ts tries them on a real Mac and Windows. The guide says what is left; a container has no such
 * way. The folders that other computers share are opened by the kernel of a Mac, as the system and at any port that somebody names: here go the ports that they have, and the
 * sandbox of a workspace's commands opens none at all (`ownMac` in packages/shared/src/sandbox/backends.ts).
 */
import { readMachineNetworks } from '../../../cloud-runner/src/egress-allow-list.ts'
import { Problem } from '../settings.ts'
import { run, type Run } from './account.ts'
import type { WindowsHost } from './windows-host.ts'

/** Below the system's own name, whose rules `/etc/pf.conf` of every Mac reads: so that file stays as it is. */
const ANCHOR = 'com.apple/nexgile'

/** Where the folders of other computers are asked for: NFS (111, 2049), SMB (139, 445) and AFP (548). */
const PORTS_OF_SHARES = [111, 139, 445, 548, 2049]

/**
 * Of TCP and UDP the firewall knows whose they are (`man pf.conf`, "user"). Of ICMP it does not, and macOS lets every program send the three kinds that are questions (`ping`), with room for
 * words in them: nobody on this Mac asks them. 128 and 139 are those of IPv6, for which `pfctl` has no common names. `reaches`: where the system itself still opens
 * folders that are shared (`network.macos` of the settings).
 */
export const pfRules = (account: string, reaches: readonly string[] = []): string =>
  [
    ...(reaches.length > 0 ? [`table <nexgile_shares> const { ${reaches.join(' ')} }`] : []),
    `block return out quick on ! lo0 inet proto { tcp udp } all user ${account}`,
    `block return out quick on ! lo0 inet6 proto { tcp udp } all user ${account}`,
    'block drop out quick on ! lo0 inet proto icmp all icmp-type { echoreq timereq maskreq }',
    'block drop out quick on ! lo0 inet6 proto icmp6 all icmp6-type { 128 139 }',
    ...['inet', 'inet6'].map((kind) => `block return out quick on ! lo0 ${kind} proto { tcp udp } from any to ${reaches.length > 0 ? '! <nexgile_shares>' : 'any'} port { ${PORTS_OF_SHARES.join(' ')} }`),
    '',
  ].join('\n')

/** Holds the account back from now on. Again and again, as somebody may have read the system's own rules anew. */
export async function holdBackOnMac(account: string, reaches: readonly string[] = [], ran: Run = run): Promise<void> {
  const load = await ran(['/sbin/pfctl', '-a', ANCHOR, '-f', '-'], { input: pfRules(account, reaches) })
  if (load.code !== 0) throw new Problem(`The firewall of this Mac did not take the rule for "${account}": ${load.err.split('\n').at(-1)?.slice(0, 300)}`)
  const is = await ran(['/sbin/pfctl', '-s', 'info'])
  if (/^Status: Enabled/m.test(is.out)) return
  // `-E` counts who wants it, so another program that is done with it does not switch it off for us
  const on = await ran(['/sbin/pfctl', '-E'])
  if (on.code !== 0) throw new Problem(`The firewall of this Mac could not be switched on: ${on.err.split('\n').at(-1)?.slice(0, 300)}`)
}

export async function letGoOnMac(ran: Run = run): Promise<void> {
  await ran(['/sbin/pfctl', '-a', ANCHOR, '-F', 'all'])
}

/** From the first address that somebody can have to the last one, of both kinds. */
const ALL = [
  { from: 1n << 24n, to: (1n << 32n) - 1n, text: (n: bigint) => [24n, 16n, 8n, 0n].map((by) => (n >> by) & 255n).join('.') },
  { from: 1n << 112n, to: (1n << 128n) - 1n, text: (n: bigint) => [7n, 6n, 5n, 4n, 3n, 2n, 1n, 0n].map((i) => ((n >> (i * 16n)) & 0xffffn).toString(16)).join(':') },
]

/** Every address but those of `networks`, as the firewall of Windows takes them: ranges, with commas between them. */
export function allBut(networks: readonly string[]): string {
  if (networks.length === 0) return '*'
  const left = readMachineNetworks(networks).networks.map(({ text, groups, bits }) => {
    const length = 1n << BigInt(128 - bits)
    const is4 = !text.includes(':')
    const number = groups.slice(is4 ? 6 : 0).reduce((n, group) => (n << 16n) | BigInt(group), 0n)
    const from = number - (number % length)
    return { is4, from, to: from + length - 1n }
  })
  return ALL.flatMap(({ from, to, text }, kind) => {
    const ranges: string[] = []
    let next = from
    for (const hole of left.filter((one) => one.is4 === (kind === 0)).sort((a, b) => (a.from < b.from ? -1 : 1))) {
      if (hole.from > next) ranges.push(`${text(next)}-${text(hole.from - 1n)}`)
      if (hole.to + 1n > next) next = hole.to + 1n
    }
    if (next <= to) ranges.push(`${text(next)}-${text(to)}`)
    return ranges
  }).join(',')
}

/** `reaches`: where Windows itself still goes, for what belongs to the machine: a network drive, a disk in the network, the domain (`network.windows` of the settings). */
export async function holdBackOnWindows(account: string, host: WindowsHost, reaches: readonly string[] = []): Promise<void> {
  if ((await host.ask(['network', account, 'on', allBut(reaches)])) === 'off') throw new Problem('The firewall of this Windows is switched off. Without it a workspace could reach every address of your network: switch it on, and start the service again.')
}
