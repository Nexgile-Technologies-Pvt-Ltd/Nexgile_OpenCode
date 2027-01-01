/**
 * MCH-11 (#2336): the agent's account reaches nothing outside of this machine by itself: the firewall of the system holds it back. What is left to it is the gateway of
 * its workspace, a port of this machine, which lets through what the organisation allows (../egress.ts says the rules).
 *
 * Names of other machines it can still ask for: on both systems a service of the system does that for every program. So a name that an agent makes up can carry some
 * letters out to whoever answers for that name. And a ping: the firewall of a Mac knows the account of a packet for TCP and UDP alone (`man pf.conf`, "user"). The guide
 * says so; a container has no such way.
 */
import { Problem } from '../settings.ts'
import { run, type Run } from './account.ts'
import type { WindowsHost } from './windows-host.ts'

/** Below the system's own name, whose rules `/etc/pf.conf` of every Mac reads: so that file stays as it is. */
const ANCHOR = 'com.apple/nexgile'

export const pfRules = (account: string): string => `block return out quick on ! lo0 inet proto { tcp udp } all user ${account}\nblock return out quick on ! lo0 inet6 proto { tcp udp } all user ${account}\n`

/** Holds the account back from now on. Again and again, as somebody may have read the system's own rules anew. */
export async function holdBackOnMac(account: string, ran: Run = run): Promise<void> {
  const load = await ran(['/sbin/pfctl', '-a', ANCHOR, '-f', '-'], { input: pfRules(account) })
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

export async function holdBackOnWindows(account: string, host: WindowsHost): Promise<void> {
  if ((await host.ask(['network', account, 'on'])) === 'off') throw new Problem('The firewall of this Windows is switched off. Without it a workspace could reach every address of your network: switch it on, and start the service again.')
}
