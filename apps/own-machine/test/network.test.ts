/** MCH-11: what the firewall of a Mac or a Windows is asked for. That they hold it is tested on such computers (`ways-out.test.ts`). */
import { describe, expect, test } from 'bun:test'
import type { Run } from '../src/native/account.ts'
import { allBut, holdBackOnMac, holdBackOnWindows, letGoOnMac } from '../src/native/network.ts'
import type { WindowsHost } from '../src/native/windows-host.ts'

/** A `pfctl` that is made up. */
function mac(answers: (argv: string[]) => { code?: number; out?: string; err?: string }) {
  const asked: Array<[string, string?]> = []
  const ran: Run = (argv, options) => {
    asked.push(options?.input === undefined ? [argv.join(' ')] : [argv.join(' '), String(options.input)])
    return Promise.resolve({ code: 0, out: '', err: '', ...answers([...argv]) })
  }
  return { asked, ran }
}
const isOn = (argv: string[]) => (argv.includes('info') ? { out: 'Status: Enabled for 3 days 01:02:03           Debug: Urgent\n' } : {})

describe('a Mac', () => {
  test('holds back TCP and UDP of both kinds of addresses, of this account alone, and leaves the Mac itself open but for pings and the folders that other computers share', async () => {
    const { asked, ran } = mac(isOn)
    await holdBackOnMac('nexgile', [], ran)
    const [[command, rules]] = asked as [[string, string]]
    expect(command).toBe('/sbin/pfctl -a com.apple/nexgile -f -')
    const lines = rules.trim().split('\n')
    expect(lines).toHaveLength(6)
    for (const [line, kind] of lines.slice(0, 2).map((l, i) => [l, ['inet', 'inet6'][i]!] as const)) {
      expect(line).toBe(`block return out quick on ! lo0 ${kind} proto { tcp udp } all user nexgile`)
    }
    // whose a ping is the firewall does not know: nobody on this Mac sends one
    expect(lines.slice(2, 4)).toEqual([
      'block drop out quick on ! lo0 inet proto icmp all icmp-type { echoreq timereq maskreq }',
      'block drop out quick on ! lo0 inet6 proto icmp6 all icmp6-type { 128 139 }',
    ])
    // these the kernel opens, for whoever asks
    expect(lines.slice(4)).toEqual(['inet', 'inet6'].map((kind) => `block return out quick on ! lo0 ${kind} proto { tcp udp } from any to any port { 111 139 445 548 2049 }`))
    expect(asked.map(([c]) => c)).not.toContain('/sbin/pfctl -E')
  })

  test('still reaches the shared folders that an administrator names, and the account alone does not', async () => {
    const { asked, ran } = mac(isOn)
    await holdBackOnMac('nexgile', ['10.20.0.5/32', 'fd00:20::/64'], ran)
    const lines = asked[0]![1]!.trim().split('\n')
    expect(lines[0]).toBe('table <nexgile_shares> const { 10.20.0.5/32 fd00:20::/64 }')
    expect(lines.slice(1, 3).every((line) => line.endsWith('all user nexgile'))).toBe(true)
    expect(lines.slice(5)).toEqual(['inet', 'inet6'].map((kind) => `block return out quick on ! lo0 ${kind} proto { tcp udp } from any to ! <nexgile_shares> port { 111 139 445 548 2049 }`))
  })

  test('switches the firewall on when it is off, and says so when that or the rule is refused', async () => {
    const off = mac((argv) => (argv.includes('info') ? { out: 'Status: Disabled\n' } : {}))
    await holdBackOnMac('nexgile', [], off.ran)
    expect(off.asked.at(-1)).toEqual(['/sbin/pfctl -E'])
    await expect(holdBackOnMac('nexgile', [], mac((argv) => (argv.includes('-E') ? { code: 1, err: 'pfctl: /dev/pf: Permission denied' } : argv.includes('info') ? { out: 'Status: Disabled' } : {})).ran)).rejects.toThrow(/could not be switched on: pfctl: \/dev\/pf: Permission denied/)
    await expect(holdBackOnMac('nexgile', [], mac((argv) => (argv.includes('-f') ? { code: 1, err: 'No ALTQ support in kernel\nstdin:1: syntax error' } : {})).ran)).rejects.toThrow(/did not take the rule for "nexgile": stdin:1: syntax error/)
  })

  test('takes away its own rules and no others', async () => {
    const { asked, ran } = mac(isOn)
    await letGoOnMac(ran)
    expect(asked).toEqual([['/sbin/pfctl -a com.apple/nexgile -F all']])
  })
})

test('a Windows whose firewall is off holds nothing back, so no workspace starts there', async () => {
  const asked: string[][] = []
  const host = (answer: string) => ({ ask: (argv: string[]) => (asked.push(argv), Promise.resolve(answer)) }) as unknown as WindowsHost
  await holdBackOnWindows('nexgile-agent', host(''))
  await holdBackOnWindows('nexgile-agent', host('on'), ['10.20.0.5/32'])
  expect(asked).toEqual([['network', 'nexgile-agent', 'on', '*'], ['network', 'nexgile-agent', 'on', allBut(['10.20.0.5/32'])]])
  await expect(holdBackOnWindows('nexgile-agent', host('off'))).rejects.toThrow(/firewall of this Windows is switched off/)
})

test.each([
  [[], '*'],
  [['10.20.0.5/32'], '1.0.0.0-10.20.0.4,10.20.0.6-255.255.255.255,1:0:0:0:0:0:0:0-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
  // one in another, in the wrong order, and one that does not begin where its network does
  [['192.168.1.7/24', '10.20.0.0/16', '10.0.0.0/8'], '1.0.0.0-9.255.255.255,11.0.0.0-192.168.0.255,192.168.2.0-255.255.255.255,1:0:0:0:0:0:0:0-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
  // beside each other
  [['10.0.0.0/9', '10.128.0.0/9'], '1.0.0.0-9.255.255.255,11.0.0.0-255.255.255.255,1:0:0:0:0:0:0:0-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
  [['fd00:1::/32'], '1.0.0.0-255.255.255.255,1:0:0:0:0:0:0:0-fd00:0:ffff:ffff:ffff:ffff:ffff:ffff,fd00:2:0:0:0:0:0:0-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
])('every address but %p', (networks, ranges) => expect(allBut(networks)).toBe(ranges))
