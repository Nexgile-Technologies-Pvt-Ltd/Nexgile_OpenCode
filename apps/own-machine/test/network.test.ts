/** MCH-11: what the firewall of a Mac or a Windows is asked for. That they hold it is tested on such computers (`native.integration.ts`, "reaches the network through its gateway alone"). */
import { describe, expect, test } from 'bun:test'
import type { Run } from '../src/native/account.ts'
import { holdBackOnMac, holdBackOnWindows, letGoOnMac } from '../src/native/network.ts'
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
  test('holds back TCP and UDP of both kinds of addresses, of this account alone, and leaves the Mac itself open', async () => {
    const { asked, ran } = mac(isOn)
    await holdBackOnMac('nexgile', ran)
    const [[command, rules]] = asked as [[string, string]]
    expect(command).toBe('/sbin/pfctl -a com.apple/nexgile -f -')
    const lines = rules.trim().split('\n')
    expect(lines).toHaveLength(2)
    for (const [line, kind] of lines.map((l, i) => [l, ['inet', 'inet6'][i]!] as const)) {
      expect(line).toBe(`block return out quick on ! lo0 ${kind} proto { tcp udp } all user nexgile`)
    }
    expect(asked.map(([c]) => c)).not.toContain('/sbin/pfctl -E')
  })

  test('switches the firewall on when it is off, and says so when that or the rule is refused', async () => {
    const off = mac((argv) => (argv.includes('info') ? { out: 'Status: Disabled\n' } : {}))
    await holdBackOnMac('nexgile', off.ran)
    expect(off.asked.at(-1)).toEqual(['/sbin/pfctl -E'])
    await expect(holdBackOnMac('nexgile', mac((argv) => (argv.includes('-E') ? { code: 1, err: 'pfctl: /dev/pf: Permission denied' } : argv.includes('info') ? { out: 'Status: Disabled' } : {})).ran)).rejects.toThrow(/could not be switched on: pfctl: \/dev\/pf: Permission denied/)
    await expect(holdBackOnMac('nexgile', mac((argv) => (argv.includes('-f') ? { code: 1, err: 'No ALTQ support in kernel\nstdin:1: syntax error' } : {})).ran)).rejects.toThrow(/did not take the rule for "nexgile": stdin:1: syntax error/)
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
  expect(asked).toEqual([['network', 'nexgile-agent', 'on']])
  await expect(holdBackOnWindows('nexgile-agent', host('off'))).rejects.toThrow(/firewall of this Windows is switched off/)
})
