/**
 * MCH-11 (#2336): what leaves a real Mac or Windows when a program of the agent's account asks for another computer, in every way that somebody thought of: itself, and
 * through a part of the system that does it for whoever asks. Each packet to an address where nobody is counts, whoever sent it. It needs a computer that is free for it
 * (`NEXGILE_TEST_THIS_MACHINE=1`, ../scripts/ci.ts).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { run, startedAs, type Account } from '../src/native/account.ts'
import { accountFor, closeFolder, removeNative } from '../src/native/native.ts'
import { holdBackOnMac, holdBackOnWindows } from '../src/native/network.ts'
import { systemHere, type NativeSystem } from '../src/native/system.ts'
import { windowsHost } from '../src/native/windows-host.ts'
import { isWindows, shortFolder } from './folders.ts'

const isWhole = process.env.NEXGILE_TEST_THIS_MACHINE === '1' && systemHere() !== 'linux'
/** Of documentation (RFC 5737): nobody has it, so a packet to it leaves and no answer comes. */
const NOBODY = '203.0.113.7'
/** One in a company's own network, which `network.windows` can name. */
const OURS = '10.254.253.7'

const shell = (words: string) => (isWindows ? ['cmd.exe', '/d', '/c', words] : ['/bin/sh', '-c', words])
// as it takes them whole: nothing between here and there has to keep the quotes
const powershell = (words: string) => ['powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference = 'SilentlyContinue'; ${words}`, 'utf16le').toString('base64')]
/** Asks Windows which proxy to take, by the file that stands at `url`: a service fetches it. */
const proxyFile = (url: string) => powershell(`Add-Type -Namespace N -Name W -MemberDefinition '
[DllImport("winhttp.dll", CharSet=CharSet.Unicode)] public static extern IntPtr WinHttpOpen(string agent, int type, string proxy, string bypass, int flags);
[StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct O { public int Flags; public int Detect; public string Url; public IntPtr Reserved; public int Reserved2; public bool Logon; }
[StructLayout(LayoutKind.Sequential)] public struct I { public int Type; public IntPtr Proxy; public IntPtr Bypass; }
[DllImport("winhttp.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool WinHttpGetProxyForUrl(IntPtr session, string url, ref O options, out I info);'
$o = New-Object N.W+O; $o.Flags = 2; $o.Url = '${url}'; $i = New-Object N.W+I
$is = [N.W]::WinHttpGetProxyForUrl([N.W]::WinHttpOpen('x', 1, $null, $null, 0), 'http://example.test/', [ref]$o, [ref]$i)
"$is $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"`)

/** How a program asks for a computer at `at`. None of them waits for a person. */
const WAYS: Record<NativeSystem, Record<string, (at: string) => string[]>> = {
  windows: {
    'its own connection': (at) => shell(`curl.exe -s -m 3 http://${at}/`),
    'a ping': (at) => shell(`ping -n 2 -w 500 ${at}`),
    'a shared folder': (at) => shell(`dir \\\\${at}\\share`),
    'a shared folder on another port': (at) => shell(`net use \\\\${at}\\share /TCPPORT:8445`),
    'a shared folder by QUIC': (at) => shell(`net use \\\\${at}\\share /TRANSPORT:QUIC`),
    'a folder of the web': (at) => shell(`dir \\\\${at}@8080\\share`),
    'a printer': (at) => powershell(`Add-Printer -ConnectionName '\\\\${at}\\printer'`),
    'a file that names the proxy': (at) => proxyFile(`http://${at}/proxy.pac`),
    'a program to install': (at) => shell(`msiexec.exe /qn /i http://${at}/x.msi`),
    'a download in the background': (at) => powershell(`Start-BitsTransfer -Source 'http://${at}/x' -Destination "$env:TEMP\\x" -RetryInterval 60 -RetryTimeout 60`),
  },
  macos: {
    'its own connection': (at) => shell(`/usr/bin/curl -s -m 3 http://${at}/`),
    'a ping': (at) => shell(`/sbin/ping -c 2 -t 2 ${at}`),
    'a shared folder': (at) => shell(`mkdir -p a && exec /sbin/mount_smbfs -N //guest@${at}/share a`),
    'a shared folder on another port': (at) => shell(`mkdir -p b && exec /sbin/mount_smbfs -N //guest@${at}:8445/share b`),
    'a folder of NFS': (at) => shell(`mkdir -p c && exec /sbin/mount_nfs -o soft,timeo=10,retrans=1 ${at}:/share c`),
    'a folder of the web': (at) => shell(`mkdir -p d && exec /sbin/mount_webdav -S http://${at}/share d`),
    'a shared folder through the desktop': (at) => ['/usr/bin/osascript', '-e', `mount volume "smb://guest:@${at}/share"`],
    'a folder that is mounted by its name': (at) => shell(`ls /net/${at}`),
  },
}

describe.skipIf(!isWhole)('what leaves the machine for the account of the workspaces', () => {
  const system = systemHere() as NativeSystem
  const folder = shortFolder('wo-')
  const cwd = join(folder, 'own')
  let account: Account
  const hold = async (reaches: readonly string[] = []) => {
    if (system === 'macos') await holdBackOnMac(account.name!)
    else await holdBackOnWindows(account.name!, await windowsHost(folder), reaches)
  }
  const asTheAccount = async (argv: string[]) => {
    const env = Object.fromEntries(Object.entries({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: cwd, TMP: cwd, HOME: cwd }).filter((e): e is [string, string] => e[1] !== undefined))
    const { argv: all, uid, gid, first, env: given } = startedAs(account.facts(), { argv, env, cwd }, false)
    const child = Bun.spawn(all, { cwd, env: given, stdin: new Blob([first ?? '']), stdout: 'pipe', stderr: 'pipe', timeout: 25_000, killSignal: 'SIGKILL', ...(uid !== undefined && { uid, gid }) })
    // what it left behind may hold its output open
    const [out, err, code] = await Promise.race([Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]), Bun.sleep(30_000).then(() => ['', 'no end', -1] as const)])
    return `${code}: ${`${out} ${err}`.replaceAll(/\s+/g, ' ').trim().slice(0, 160)}`
  }

  /** The lines that say how a packet went to `at` while `work` ran, and a little longer. */
  const leaving = async (at: string, work: () => Promise<unknown>): Promise<string[]> => {
    const log = join(folder, `packets-${Bun.randomUUIDv7()}`)
    const isTo = (line: string) => line.includes(at)
    if (system === 'macos') {
      const watcher = Bun.spawn(['/usr/sbin/tcpdump', '-n', '-l', '--immediate-mode', 'dst', 'host', at], { stdout: Bun.file(log), stderr: 'pipe' })
      try {
        await Bun.sleep(1_500)
        await work()
        await Bun.sleep(1_500)
      } finally {
        watcher.kill()
        await watcher.exited
      }
      return readFileSync(log, 'utf8').split('\n').filter(isTo)
    }
    const pktmon = (...words: string[]) => run(['pktmon.exe', ...words])
    await pktmon('filter', 'remove')
    await pktmon('filter', 'add', 'nexgile', '-i', at)
    const began = await pktmon('start', '--capture', '--type', 'flow', '--pkt-size', '96', '--file-name', `${log}.etl`)
    // one that asks for a connection is in the list of them for twenty seconds, and says whose it is
    const seen = new Set<string>()
    let isOver = false
    const list = (async () => {
      while (!isOver) {
        for (const line of (await run(['netstat.exe', '-ano'])).out.split('\n').filter(isTo)) seen.add(line.trim().replaceAll(/\s+/g, ' '))
        await Bun.sleep(200)
      }
    })()
    try {
      await work()
      await Bun.sleep(1_500)
    } finally {
      isOver = true
      await list
      await pktmon('stop')
      await pktmon('filter', 'remove')
    }
    await pktmon('etl2txt', `${log}.etl`, '--out', `${log}.txt`)
    const packets = existsSync(`${log}.txt`) ? readFileSync(`${log}.txt`, 'utf8').split('\n').filter((line) => isTo(line)) : [`nothing watched: ${began.code} ${began.out} ${began.err}`]
    return [...seen, ...packets.slice(0, 5).map((line) => line.trim().slice(0, 200))]
  }

  /** Each way that let something out, with the first lines of it. */
  const tried = async (at: string, title: string) => {
    const open: Record<string, string[]> = {}
    for (const [name, argv] of Object.entries(WAYS[system])) {
      let said = ''
      const packets = await leaving(at, async () => void (said = await asTheAccount(argv(at))))
      console.log(`[ways out] ${title}, ${name}: ${packets.length === 0 ? 'nothing left' : `LEFT ${packets.slice(0, 3).join(' / ')}`} (${said})`)
      if (packets.length > 0) open[name] = packets.slice(0, 3)
    }
    return open
  }

  beforeAll(async () => {
    account = await accountFor({ folder }, system)
    await closeFolder(folder, system)
    await account.ready()
    await account.give(cwd)
    await hold()
  }, 120_000)
  afterAll(async () => {
    rmSync(folder, { recursive: true, force: true, maxRetries: 20 })
    await removeNative({ folder }, system)
  }, 120_000)

  test('whoever is not the account goes out, and is seen', async () => {
    const own = await leaving(NOBODY, () => run(shell(`curl${isWindows ? '.exe' : ''} -s -m 3 http://${NOBODY}/`)))
    console.log(`[ways out] seen of a connection of the system: ${own.slice(0, 4).join(' / ')}`)
    expect(own.length).toBeGreaterThan(0)
  }, 60_000)

  test('nothing leaves for the account, itself or through the system', async () => {
    expect(await tried(NOBODY, 'closed')).toEqual({})
  }, 400_000)

  // what the sandbox of a command could add to it on a Mac
  test.skipIf(isWindows)('a command in a sandbox that refuses to mount anything opens no folder of another computer', async () => {
    const inside = (argv: string[]) => ['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)(deny file-mount)', ...argv]
    expect(await asTheAccount(inside(['/usr/bin/true']))).toStartWith('0:')
    const open = []
    for (const name of ['a shared folder', 'a folder of NFS'] as const) {
      let said = ''
      const packets = await leaving(NOBODY, async () => void (said = await asTheAccount(inside(WAYS.macos[name]!(NOBODY)))))
      console.log(`[ways out] in a sandbox, ${name}: ${packets.length === 0 ? 'nothing left' : `LEFT ${packets.slice(0, 3).join(' / ')}`} (${said})`)
      if (packets.length > 0) open.push(name)
    }
    expect(open).toEqual([])
  }, 120_000)

  test.skipIf(!isWindows)('Windows itself still reaches what the administrator names, and the account alone does not', async () => {
    await hold([`${OURS}/32`])
    try {
      const open = await tried(OURS, 'named by the administrator')
      expect(Object.keys(open)).toContain('a shared folder')
      expect(Object.keys(open)).not.toContain('its own connection')
      expect(await leaving(NOBODY, () => asTheAccount(WAYS.windows['a shared folder']!(NOBODY)))).toEqual([])
    } finally {
      await hold()
    }
  }, 400_000)
})
