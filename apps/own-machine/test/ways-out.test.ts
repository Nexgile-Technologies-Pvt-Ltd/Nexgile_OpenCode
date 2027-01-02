/**
 * MCH-11 (#2336): what leaves a real Mac or Windows when a program of the agent's account asks for another computer, in every way that somebody thought of: itself, and
 * through a part of the system that does it for whoever asks. Each packet to an address where nobody is counts, whoever sent it. It needs a computer that is free for it
 * (`NEXGILE_TEST_THIS_MACHINE=1`, ../scripts/ci.ts).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSeatbeltProfile, CLOSED_ON_OWN_MAC, detectSandboxBackend } from '@nexgile/shared/sandbox'
import { OWN_SYSTEM_ENV } from '@nexgile/shared/sandbox/own-system'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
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

/** A file to fetch, asked for in JavaScript of macOS, which then waits a little. `background`: a service of the system fetches it. */
const sessionFetch = (url: string) => ['/usr/bin/osascript', '-l', 'JavaScript', '-e', `ObjC.import('Foundation')
const how = $.NSURLSessionConfiguration.backgroundSessionConfigurationWithIdentifier('test.nexgile.' + Date.now())
$.NSURLSession.sessionWithConfiguration(how).downloadTaskWithURL($.NSURL.URLWithString('${url}')).resume
$.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(6))`]
/** A certificate that names where the one of its maker can be had: a service of macOS fetches that. */
const checksACertificate = (url: string) => `openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 2 -subj /CN=maker 2>/dev/null &&
openssl req -newkey rsa:2048 -nodes -keyout leaf.key -out leaf.csr -subj /CN=leaf 2>/dev/null &&
printf 'authorityInfoAccess=caIssuers;URI:${url}\n' > leaf.ext &&
openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile leaf.ext -out leaf.pem 2>/dev/null &&
/usr/bin/security verify-cert -c leaf.pem -p basic`

/** How a program asks for a computer at `at`. None of them waits for a person. On a Mac each that opens a folder has a port of its own, which says whose a packet is. */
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
    'a folder of NFS on another port': (at) => shell(`mkdir -p e && exec /sbin/mount_nfs -o soft,timeo=10,retrans=1,tcp,port=8049,mountport=8048 ${at}:/share e`),
    'a folder of the web': (at) => shell(`mkdir -p d && exec /sbin/mount_webdav -S http://${at}/share d`),
    'a shared folder through the desktop': (at) => ['/usr/bin/osascript', '-e', `mount volume "smb://guest:@${at}/share"`],
    'a shared folder through the desktop, on another port': (at) => ['/usr/bin/osascript', '-e', `mount volume "smb://guest:@${at}:8446/share"`],
    'a shared folder that somebody opens': (at) => shell(`/usr/bin/open 'smb://guest:@${at}:8447/share'; sleep 4`),
    'a folder that is mounted by its name': (at) => shell(`ls /net/${at}`),
    'a program that launchd starts': (at) => shell(`mkdir -p f && /bin/launchctl submit -l test.nexgile.way -- /sbin/mount_smbfs -N //guest@${at}:8448/share "$PWD/f"; sleep 5; /bin/launchctl remove test.nexgile.way`),
    'a program that cron starts': (at) => shell(`mkdir -p g && echo "* * * * * /sbin/mount_smbfs -N //guest@${at}:8449/share $PWD/g" | /usr/bin/crontab - && sleep 62; /usr/bin/crontab -r`),
    'a download in the background': (at) => sessionFetch(`http://${at}:8081/x`),
    'the certificate of a maker': (at) => shell(checksACertificate(`http://${at}:8082/maker.cer`)),
  },
}
/** What only the sandbox of its commands keeps from the account on a Mac: the kernel opens these, at any port that somebody names, and the firewall knows no port of them. */
const BY_THE_SANDBOX = [
  'a shared folder on another port', 'a folder of NFS on another port', 'a shared folder through the desktop, on another port', 'a shared folder that somebody opens', 'a program that launchd starts',
  'a program that cron starts',
]
/** Windows writes down each connection that its firewall lets through, and each that it does not: "Filtering Platform Connection". */
const AUDIT = ['/subcategory:{0CCE9226-69AE-11D9-BED3-505054503030}']

describe.skipIf(!isWhole)('what leaves the machine for the account of the workspaces', () => {
  const system = systemHere() as NativeSystem
  const folder = shortFolder('wo-')
  const cwd = join(folder, 'own')
  let account: Account
  /** What the instruments of Windows said is printed once when they saw nothing at all. */
  let isExplained = false
  const hold = async (reaches: readonly string[] = []) => {
    if (system === 'macos') await holdBackOnMac(account.name!, reaches)
    else await holdBackOnWindows(account.name!, await windowsHost(folder), reaches)
  }
  const asTheAccount = async (argv: string[], wait = isWindows ? 25_000 : argv.some((word) => word.includes('crontab')) ? 75_000 : 12_000) => {
    const env = Object.fromEntries(Object.entries({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: cwd, TMP: cwd, HOME: cwd }).filter((e): e is [string, string] => e[1] !== undefined))
    const { argv: all, uid, gid, first, env: given } = startedAs(account.facts(), { argv, env, cwd }, false)
    const child = Bun.spawn(all, { cwd, env: given, stdin: new Blob([first ?? '']), stdout: 'pipe', stderr: 'pipe', timeout: wait, killSignal: 'SIGKILL', ...(uid !== undefined && { uid, gid }) })
    // what it left behind may hold its output open
    const [out, err, code] = await Promise.race([Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]), Bun.sleep(wait + 3_000).then(() => ['', 'no end', -1] as const)])
    return `${code}: ${`${out} ${err}`.replaceAll(/\s+/g, ' ').trim().slice(0, 160)}`
  }

  /** Where packets of an earlier try came from: the system sends them again for a minute. */
  const before = new Set<string>()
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
      const from = (line: string) => / IP6? \S+?\.(\d+) > /.exec(line)?.[1] ?? ''
      const sent = readFileSync(log, 'utf8').split('\n').filter(isTo).filter((line) => !before.has(from(line)))
      for (const port of sent.map(from).filter(Boolean)) before.add(port)
      return sent
    }
    const pktmon = (...words: string[]) => run(['pktmon.exe', ...words])
    await pktmon('filter', 'remove')
    await pktmon('filter', 'add', 'nexgile', '-i', at)
    await run(['auditpol.exe', '/set', ...AUDIT, '/success:enable', '/failure:enable'])
    const since = new Date(Date.now() - 1_000).toISOString()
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
    const told = await pktmon('etl2txt', `${log}.etl`, '--out', `${log}.txt`)
    // in two bytes for each letter, or in one
    const text = existsSync(`${log}.txt`) ? readFileSync(`${log}.txt`, 'latin1').replaceAll('\0', '') : ''
    // it begins with the filter that was asked for, in which the address stands, too
    const packets = text.split('\n').filter((line) => line.includes(` > ${at}`))
    const words = await run(powershell(`Get-WinEvent -FilterHashtable @{LogName='Security';Id=5156,5157;StartTime=[datetime]::Parse('${since}')} -ErrorAction SilentlyContinue | ForEach-Object {
      $v = ([xml]$_.ToXml()).Event.EventData.Data; $d = @{}; foreach ($one in $v) { $d[$one.Name] = $one.'#text' }
      if ($d.DestAddress -eq '${at}' -or $d.DestAddress -eq '::ffff:${at}') { "$(if ($_.Id -eq 5156) { 'let through' } else { 'held back' }) $($d.Application) $($d.ProcessID) protocol $($d.Protocol) to $($d.DestAddress):$($d.DestPort)" } } | Select-Object -Unique`))
    const decided = words.out.split('\n').map((line) => line.trim()).filter(Boolean)
    for (const line of decided) console.log(`[ways out]   ${line}`)
    if (!isExplained && decided.length + packets.length === 0) {
      isExplained = true
      console.log(`[ways out]   nothing was watched: start ${JSON.stringify(began)}, text ${JSON.stringify(told)}: ${text.length} letters ${JSON.stringify(text.slice(0, 600))}; events ${JSON.stringify(words).slice(0, 600)}`)
    }
    // a socket of UDP that knows an address has sent nothing yet, so it is none of them
    return [...[...seen].filter((line) => !line.startsWith('UDP')), ...decided.filter((line) => line.startsWith('let through')), ...packets.slice(0, 5).map((line) => line.trim().slice(0, 200))]
  }

  /** Each way that let something out, with the first lines of it. */
  const tried = async (at: string, title: string, inside = (argv: string[]) => argv) => {
    const open: Record<string, string[]> = {}
    for (const [name, argv] of Object.entries(WAYS[system])) {
      let said = ''
      const packets = await leaving(at, async () => void (said = await asTheAccount(inside(argv(at)))))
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
    await removeFolder(folder, 20_000)
    await removeNative({ folder }, system)
  }, 120_000)

  test('whoever is not the account goes out, and is seen', async () => {
    const own = await leaving(NOBODY, () => run(shell(`curl${isWindows ? '.exe' : ''} -s -m 3 http://${NOBODY}/`)))
    console.log(`[ways out] seen of a connection of the system: ${own.slice(0, 4).join(' / ')}`)
    // by what sees packets, and not only by the list of connections
    expect(own.filter((line) => !/^(?:TCP|UDP) /.test(line)).length).toBeGreaterThan(0)
  }, 60_000)

  test('nothing leaves for the account, itself or through the system', async () => {
    const open = Object.keys(await tried(NOBODY, 'closed'))
    expect(open.filter((name) => isWindows || !BY_THE_SANDBOX.includes(name))).toEqual([])
  }, 600_000)

  test.skipIf(isWindows)('a command of a workspace has the sandbox of this Mac besides, and nothing leaves for it', async () => {
    process.env[OWN_SYSTEM_ENV] = 'macos'
    const { closedOnOwnMac: rules = [] } = await detectSandboxBackend('darwin').finally(() => delete process.env[OWN_SYSTEM_ENV])
    for (const rule of CLOSED_ON_OWN_MAC) console.log(`[ways out] this macOS ${rules.includes(rule) ? 'knows' : 'DOES NOT KNOW'} ${rule}`)
    const profile = buildSeatbeltProfile({
      backend: 'sandbox-exec', file: '', args: [], cwd, writable: [cwd], readable: [], hidden: [], tmpDir: cwd, network: 'limited', egress: { kind: 'tcp', port: 9 }, ownMac: { closedPorts: [], rules },
    })
    const inside = (argv: string[]) => ['/usr/bin/sandbox-exec', '-p', profile, ...argv]
    expect(await asTheAccount(inside(['/usr/bin/true']))).toStartWith('0:')
    // what a build of Apple's needs is still there
    console.log(`[ways out] in the sandbox: ${await asTheAccount(inside(shell('xcodebuild -version; xcrun simctl list runtimes')), 60_000)}`)
    const open = await tried(NOBODY, 'in the sandbox', inside)
    expect([Object.keys(open), rules]).toEqual([[], [...CLOSED_ON_OWN_MAC]])
  }, 600_000)

  test.skipIf(isWindows)('the Mac itself still opens the shared folders that the administrator names', async () => {
    await hold([`${OURS}/32`])
    try {
      const mount = () => run(shell(`mkdir -p '${folder}/named' && { /sbin/mount_smbfs -N //guest@${OURS}/share '${folder}/named' > /dev/null 2>&1 & } && sleep 5`))
      expect(await leaving(OURS, mount)).not.toEqual([])
      expect(await leaving(OURS, () => asTheAccount(WAYS.macos['its own connection']!(OURS)))).toEqual([])
    } finally {
      await hold()
    }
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
  }, 600_000)
})
