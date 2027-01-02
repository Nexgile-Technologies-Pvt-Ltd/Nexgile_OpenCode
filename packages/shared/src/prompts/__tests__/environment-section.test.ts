import { describe, expect, it } from 'bun:test'
import os from 'node:os'
import { environmentPromptSection, type EnvironmentFacts } from '../environment-section.ts'
import { getSystemPrompt } from '../system.ts'
import { forChat, setRulesOfSessions } from '../../rule-sets/in-force.ts'
import { BUILD_HOSTS } from '../../sandbox/build-hosts.ts'
import { shellProfileNote, type TerminalProfile } from '../../terminal/profiles.ts'
import { ensureConfigDir } from '../../config/storage.ts'
import en from '../../i18n/locales/en.json'

// getSystemPrompt reads preferences (the browser tool), which need the test config folder set up,
// as system.test.ts does: without it this file fails whenever it runs before one that sets it up
ensureConfigDir()

const powershell: TerminalProfile = {
  id: 'powershell',
  label: 'Windows PowerShell',
  path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  family: 'powershell',
  terminalArgs: [],
}

const facts = (overrides: Partial<EnvironmentFacts>): EnvironmentFacts => ({
  platform: 'win32',
  release: '10.0.26100',
  arch: 'x64',
  profile: null,
  sandboxEnabled: false,
  ...overrides,
})

describe('## Environment', () => {
  it('names Windows, Git Bash for shell commands and PowerShell for dev_server on Automatic', () => {
    const section = environmentPromptSection(facts({}))
    expect(section).toStartWith('\n## Environment\n\n')
    expect(section).toContain('Operating system: Windows (10.0.26100, x64).')
    expect(section).toContain('run in Git Bash')
    expect(section).toContain('not PowerShell or Command Prompt ones')
    expect(section).toContain('`dev_server` commands run in Windows PowerShell')
    // The variable syntax PowerShell refused when an agent wrote it for dev_server
    expect(section).toContain('`$env:PORT=3100; npm start`, not `PORT=3100 npm start`')
    expect(section).not.toContain('## Shell')
  })

  it('names macOS with its BSD tools and a POSIX shell, and nothing of Windows', () => {
    const section = environmentPromptSection(facts({ platform: 'darwin', release: '24.1.0', arch: 'arm64' }))
    expect(section).toContain('Operating system: macOS (Darwin 24.1.0, arm64).')
    expect(section).toContain('POSIX shell (bash or zsh)')
    expect(section).toContain("`sed -i ''`")
    for (const windowsOnly of ['Git Bash', 'PowerShell', 'WSL2']) expect(section).not.toContain(windowsOnly)
  })

  it('names Linux with a POSIX shell, and nothing of Windows or macOS', () => {
    const section = environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', arch: 'x64' }))
    expect(section).toContain('Operating system: Linux (kernel 6.8.0, x64).')
    // Pi runs bash (sh without it); Claude's Bash tool runs the user's bash or zsh
    expect(section).toContain('POSIX shell (bash or zsh, or sh where bash is missing)')
    for (const other of ['Git Bash', 'PowerShell', 'BSD']) expect(section).not.toContain(other)
  })

  it('says from the start how long a shell command may take, and where a longer one goes', () => {
    const section = environmentPromptSection(facts({ commandSeconds: 120 }))
    expect(section).toContain('A shell command is stopped after 2 minutes, also when its `timeout` asks for more')
    expect(section).toContain('with `dev_server` from the beginning')
    expect(environmentPromptSection(facts({ commandSeconds: 90 }))).toContain('is stopped after 90 seconds')
    // no limit, by the user's choice
    expect(environmentPromptSection(facts({ commandSeconds: null }))).not.toContain('is stopped after')
    // what nobody changed is two minutes
    expect(getSystemPrompt()).toContain('A shell command is stopped after 2 minutes')
  })

  it('says what a cloud workspace has, which hosts it reaches and who adds one, and says none of it elsewhere', () => {
    const linux = { platform: 'linux', release: '6.8.0', sandboxEnabled: true } as const
    const section = environmentPromptSection(facts({ ...linux, cloudHosts: ['registry.npmjs.org', 'github.com'] }))
    // A loop started with dev_server wrote /tmp/tick.txt, and the agent looked for it in its own /tmp
    expect(section).toContain('Only commands see it: a picture or a script for your file tools goes into the working folder. What `dev_server` runs has a `/tmp` of its own too')
    expect(section).toContain('no `sudo` and no `apt-get`')
    expect(section).toContain('Commands reach only these hosts: registry.npmjs.org, github.com. Every other')
    expect(section).toContain('Settings > Network access')
    // Found with a new service whose plan named Testcontainers (#1111)
    expect(section).toContain('Testcontainers and Docker Compose do not start here')
    expect(section).toContain('`io.zonky.test:embedded-postgres`')
    // Found when the merged change ran for the first time (#1111): the tests knew only H2, and the service did not start on MySQL
    expect(section).toContain('Tests on another database than the one the product runs on')
    expect(section).toContain('`offline:mysql`')
    const many = environmentPromptSection(facts({ ...linux, cloudHosts: Array.from({ length: 63 }, (_, i) => `h${i}.example`) }))
    expect(many).toContain('h59.example and 3 more.')
    expect(environmentPromptSection(facts(linux))).not.toContain('cloud workspace')
  })

  describe('the machine of a cloud workspace (MCH-5, MCH-6)', () => {
    const on = (cloudMachine?: EnvironmentFacts['cloudMachine']) => environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', sandboxEnabled: true, cloudHosts: ['github.com'], ...(cloudMachine ? { cloudMachine } : {}) }))
    const POSTGRES = { name: 'PostgreSQL 16', kind: 'postgres', port: 5433, variables: ['DATABASE_URL', 'PGHOST'] } as const
    const REDIS = { name: 'Redis 7', kind: 'redis', port: 6379, variables: ['REDIS_URL'] } as const

    it('without any of it says what it always said', () => {
      expect(on({ docker: false, packages: false, databases: null })).toBe(on())
      expect(on()).toContain('Not installed: Docker, Java')
      expect(on()).not.toContain('Databases beside')
    })
    // The section told an agent that there is neither, in a workspace that had both
    it('with Docker and packages says so, and nothing that they are missing', () => {
      const section = on({ docker: true, packages: true, databases: null })
      expect(section).toContain('`sudo apt-get install <package>` adds Debian packages')
      expect(section).toContain('and Docker with Compose and Buildx. Not installed: Java')
      expect(section).toContain('Testcontainers need nothing set')
      expect(section).not.toContain('no `sudo`')
      expect(section).not.toContain('Without Docker')
    })
    it('with databases: which run, how a command reaches them, whose they are, and how one is emptied', () => {
      const section = on({ docker: false, packages: false, databases: [POSTGRES, REDIS] })
      expect(section).toContain('PostgreSQL 16 at `127.0.0.1:5433` (`DATABASE_URL`, `PGHOST`); Redis 7 at `127.0.0.1:6379` (`REDIS_URL`)')
      expect(section).toContain('`psql`, `redis-cli` connect without any')
      expect(section).toContain('Each thread has a database of its own')
      expect(section).toContain('PostgreSQL 16 `dropdb --force "$PGDATABASE" && createdb "$PGDATABASE"`, Redis 7 `redis-cli FLUSHALL`')
      expect(section).toContain('with the databases named above, or with one that starts as a normal program')
      expect(section).not.toContain('MYSQL_DATABASE')
    })
    it('when none is on, says who turns one on', () => {
      const section = on({ docker: false, packages: false, databases: [] })
      expect(section).toContain('"Databases beside the workspace"')
      expect(section).not.toContain('Each thread has a database')
    })
  })

  it('says how much memory all chats of a cloud workspace share, and what a killed command means (#1111)', () => {
    const cloud = { platform: 'linux' as const, release: '6.8.0', sandboxEnabled: true, cloudHosts: ['github.com'] }
    const section = environmentPromptSection(facts({ ...cloud, cloudMemoryMb: 4096 }))
    expect(section).toContain('All chats and threads of this workspace share its 4 GB of memory')
    expect(section).toContain('Do not run the same command again as it was')
    expect(environmentPromptSection(facts({ ...cloud, cloudMemoryMb: 7900 }))).toContain('share its 8 GB of memory')
    expect(environmentPromptSection(facts(cloud))).not.toContain('GB of memory')
    expect(environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', cloudMemoryMb: 4096 }))).not.toContain('GB of memory')
  })

  it('says where the app keeps its files in a cloud workspace, and that a source is not deleted by a command (#1116)', () => {
    const section = environmentPromptSection(facts({
      platform: 'linux', release: '6.8.0', sandboxEnabled: true, cloudHosts: ['github.com'], cloudFolders: { home: '/data/home', config: '/data/config' },
    }))
    expect(section).toContain('`~` is `/data/home`. `~/.nexgile-opencode` is `/data/config`')
    expect(section).toContain("You cannot delete a source or a skill: do not try, and tell the user that the workspace's owner deletes it under Toolkit")
  })

  it("names Windows by its product name, and Windows 11 as 11 though its registry name says 10", () => {
    const server = environmentPromptSection(facts({ version: 'Windows Server 2025 Standard Evaluation' }))
    expect(server).toContain('- Operating system: Windows Server 2025 Standard Evaluation (10.0.26100, x64).')
    expect(environmentPromptSection(facts({ release: '10.0.22631', version: 'Windows 10 Pro' }))).toContain('- Operating system: Windows 11 Pro (10.0.22631, x64).')
    expect(environmentPromptSection(facts({ release: '10.0.19045', version: 'Windows 10 Pro' }))).toContain('- Operating system: Windows 10 Pro (10.0.19045, x64).')
    // Without a usable name, plain Windows
    expect(environmentPromptSection(facts({ version: '' }))).toContain('- Operating system: Windows (10.0.26100, x64).')
    expect(environmentPromptSection(facts({ version: 'Darwin Kernel Version 24.1.0' }))).toContain('- Operating system: Windows (10.0.26100, x64).')
  })

  it('names the bash Windows commands really run in: Git Bash, another bash, WSL, or none', () => {
    const gitBash = environmentPromptSection(facts({ windowsBash: { kind: 'git-bash', path: 'C:\\Program Files\\Git\\bin\\bash.exe' } }))
    expect(gitBash).toContain('run in Git Bash, a bash for Windows')
    // Found in the app: `powershell.exe -Command "… $_ …"` from Git Bash lost its `$_` to bash
    expect(gitBash).toContain("To run PowerShell from it, single-quote the command (`powershell.exe -NoProfile -Command 'Get-Process | Sort-Object CPU'`): in double quotes bash replaces `$_` and `$env:…` first.")
    const msys = environmentPromptSection(facts({ windowsBash: { kind: 'other', path: 'C:\\msys64\\usr\\bin\\bash.exe' } }))
    expect(msys).toContain('run in a bash for Windows (`C:\\msys64\\usr\\bin\\bash.exe`): write POSIX commands')
    const wsl = environmentPromptSection(facts({ windowsBash: { kind: 'wsl', path: 'C:\\Windows\\System32\\bash.exe' } }))
    expect(wsl).toContain("run in WSL's Linux bash (`C:\\Windows\\System32\\bash.exe`): write Linux commands, and reach Windows drives as `/mnt/c/…`")
    expect(wsl).not.toContain('Git Bash, a bash for Windows')
    const none = environmentPromptSection(facts({ windowsBash: { kind: 'none' } }))
    expect(none).toContain('No bash is installed (Git for Windows is missing), so the Bash/bash tool fails')
    expect(none).toContain('https://git-scm.com/download/win')
    // dev_server keeps PowerShell whatever bash there is
    for (const section of [gitBash, msys, wsl, none]) expect(section).toContain('`dev_server` commands run in Windows PowerShell')
  })

  it('names another platform as Node does', () => {
    expect(environmentPromptSection(facts({ platform: 'freebsd', release: '14.1' }))).toContain('Operating system: freebsd (14.1, x64).')
  })

  it('leaves the shell to the chosen profile, with its ## Shell note word for word', () => {
    const section = environmentPromptSection(facts({ profile: powershell }))
    expect(section).toContain('Operating system: Windows')
    expect(section).toContain(shellProfileNote(powershell))
    expect(section).not.toContain('Git Bash')
    expect(section).not.toContain('`dev_server` commands run in')
  })

  it('keeps the BSD note on macOS with a chosen profile', () => {
    const zsh: TerminalProfile = { id: 'zsh', label: 'zsh', path: '/bin/zsh', family: 'posix', terminalArgs: [] }
    expect(environmentPromptSection(facts({ platform: 'darwin', release: '24.1.0', profile: zsh }))).toContain('BSD versions')
  })

  it('says that a command started with & ends with its call where the sandbox stops it, and what to use', () => {
    const line = /what `&`, `nohup` or `setsid` starts is stopped .* `dev_server`/
    expect(environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', sandboxEnabled: true }))).toMatch(line)
    expect(environmentPromptSection(facts({ sandboxEnabled: true }))).toMatch(line)
    expect(environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', sandboxEnabled: false }))).not.toMatch(line)
    expect(environmentPromptSection(facts({ platform: 'darwin', release: '24.1.0', sandboxEnabled: true }))).not.toMatch(line)
  })

  // An agent ran a script that wanted SUPPLIER_KEY, and looked for it with 25 commands: in `git fsck --unreachable`, in /data/home, in the app's files, at /user/repos
  it('says where the keys of a cloud workspace are, and that one that is not set is nowhere else', () => {
    const cloud = { platform: 'linux' as const, release: '6.8.0', sandboxEnabled: true, cloudHosts: ['github.com'] }
    for (const section of [environmentPromptSection(facts(cloud)), environmentPromptSection(facts({ ...cloud, ownSystem: 'windows' }))]) {
      expect(section).toContain('- Keys, passwords and tokens that people entered for this workspace are environment variables of your commands: `[ -n "$NAME" ]')
      expect(section).toContain('is nowhere else here: do not look for it, and make none up')
      // as the page calls it
      expect(section).toContain(`Settings > Secrets with "${en['web.settings.secrets.share']}"`)
    }
    const machine = { docker: false, packages: false, databases: null }
    expect(environmentPromptSection(facts({ ...cloud, cloudMachine: { ...machine, secrets: 'some' } }))).toBe(environmentPromptSection(facts({ ...cloud, cloudMachine: machine })))
    const empty = environmentPromptSection(facts({ ...cloud, cloudMachine: { ...machine, secrets: 'none' } }))
    expect(empty).toContain('- So far nobody has entered a key, password or token for this workspace. Those that people enter are environment variables of your commands: `[ -n "$NAME" ]')
    expect(empty).toContain('Settings > Secrets')
    const without = environmentPromptSection(facts({ ...cloud, cloudMachine: { ...machine, secrets: 'never' } }))
    expect(without).toContain('This workspace gets none of the keys')
    expect(without).not.toContain('Settings > Secrets')
    expect(environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', sandboxEnabled: true }))).not.toMatch(/secrets|none of the keys/i)
  })

  // The rules held SIGNING_KEY back. "Nobody has entered a key" sent the person to enter one that was there
  it('does not say that nobody entered a key where a set of rules holds some back, and names the rules for addresses too', () => {
    const cloud = { platform: 'linux' as const, release: '6.8.0', sandboxEnabled: true, cloudHosts: ['github.com'] }
    const ruledBy = { secrets: ' (set of rules: Careful)', network: ' (set of rules: Careful)' }
    for (const secrets of ['none', 'some', undefined] as const) {
      const section = environmentPromptSection(facts({ ...cloud, ruledBy, cloudMachine: { docker: false, packages: false, databases: null, secrets } }))
      expect(section).toContain('The rules hold some of them back here, and you cannot see which. So never say that nobody entered it')
      expect(section).not.toContain('nobody has entered a key')
      // as the page calls itself
      expect(section).toContain(`looks in Settings > ${en['web.settings.ruleSets.title']} whether the rules let it through (set of rules: Careful)`)
      expect(section).toContain('the rules name the hosts of this work, so an owner or admin of the organisation adds them in Settings > Rule sets to the rules that do so (set of rules: Careful)')
    }
    // a workspace that gets none on purpose has none that rules could hold back
    expect(environmentPromptSection(facts({ ...cloud, ruledBy, cloudMachine: { docker: false, packages: false, databases: null, secrets: 'never' } }))).not.toContain('hold some of them back')
    // the rules for the one say nothing about the other
    const network = environmentPromptSection(facts({ ...cloud, ruledBy: { network: '' } }))
    expect(network).toContain('the rules name the hosts of this work, so')
    expect(network).not.toContain('hold some of them back')
  })

  // A Java, a Go, a Rust repository (LST-3): the agent named single hosts, and after the restart the next one was missing
  it('names the languages whose hosts are missing by their buttons, and no button that is not needed or does not help', () => {
    const cloud = { platform: 'linux' as const, release: '6.8.0', sandboxEnabled: true }
    const line = (facts_: Partial<EnvironmentFacts>) => environmentPromptSection(facts({ ...cloud, ...facts_ })).split('\n').find(one => one.startsWith('- Not all hosts of these languages')) ?? null
    const start = ['github.com', '*.githubusercontent.com', 'proxy.golang.org', 'static.crates.io']
    expect(line({ cloudHosts: start })).toContain('are among them: Java and Kotlin, .NET, Go, Rust, PHP, Ruby. Settings > Network access has one button for each, under "To build code"')
    expect(line({ cloudHosts: start })).toContain('actions/go-versions')
    // one of its hosts is enough to be told, and the button adds the rest
    const java = BUILD_HOSTS.find(one => one.id === 'java')!.hosts
    expect(line({ cloudHosts: [...start, ...java.slice(1)] })).toContain('them: Java and Kotlin, .NET')
    const withJavaAndGo = line({ cloudHosts: [...start, ...java, '*.google.com', 'go.dev', 'storage.googleapis.com'] })
    expect(withJavaAndGo).toContain('them: .NET, Rust, PHP, Ruby.')
    expect(withJavaAndGo).not.toContain('go-versions')
    expect(line({ cloudHosts: BUILD_HOSTS.flatMap(one => [...one.hosts]) })).toBeNull()
    // the rules name the hosts: the button alone would change nothing
    expect(line({ cloudHosts: start, ruledBy: { network: '' } })).toBeNull()
    // a company's own computer, where its administrator installs a language; and no workspace at all
    expect(line({ cloudHosts: start, ownSystem: 'macos' })).toBeNull()
    expect(line({})).toBeNull()
    for (const { id, name } of BUILD_HOSTS) expect(Object.entries(en)).toContainEqual([`web.settings.network.preset${id[0]!.toUpperCase()}${id.slice(1)}`, name])
    expect(en['web.settings.network.presetsBuild']).toBe('To build code')
  })

  it('says that the next workspace could have it all, only where the organisation can have that and this one did not begin so', () => {
    const on = (couldBePrepared?: boolean, more: Partial<EnvironmentFacts> = {}) =>
      environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', sandboxEnabled: true, cloudHosts: ['github.com'], cloudMachine: { docker: false, packages: false, databases: null, couldBePrepared }, ...more }))
    expect(on(true)).toContain(`for every new workspace in the cloud, under Settings > ${en['web.settings.environments.title']}, where "${en['web.settings.environments.write.button']}" lets an agent`)
    expect(on(false)).toBe(on())
    expect(on()).not.toContain('Settings > Environments')
    expect(on(true, { ownSystem: 'windows' })).not.toContain('Settings > Environments')
  })

  it('names only the hosts that the rules of the chat leave, for whom it is built', () => {
    const before = process.env.NEXGILE_SANDBOX_REQUIRED
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    setRulesOfSessions(id => (id === 'strict' ? { rules: { network: ['registry.npmjs.org', 'example.com'], secrets: [] }, saidBy: { network: ['Careful'], secrets: ['Careful'] } } : null))
    try {
      const hostsOf = (session: string) => /Commands reach only these hosts: (.*?)\. Every other/.exec(forChat(session, () => getSystemPrompt(undefined, undefined, '/tmp/workspace', '/tmp/workspace')))?.[1]?.split(', ')
      expect(hostsOf('strict')).toEqual(['registry.npmjs.org'])
      expect(hostsOf('free')!.length).toBeGreaterThan(1)
      expect(forChat('strict', () => getSystemPrompt(undefined, undefined, '/tmp/workspace', '/tmp/workspace'))).toContain('let it through (set of rules: Careful)')
    } finally {
      setRulesOfSessions(null)
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = before
    }
  })

  describe('a workspace on a machine of the organisation without a container (MCH-11)', () => {
    const forced = { cloudHosts: ['github.com'], cloudFolders: { home: '/Users/nexgile', config: '/data/config' } }
    const windows = environmentPromptSection(facts({ ...forced, ownSystem: 'windows' }))
    const mac = (phones?: { reason: string | null; isIphone?: true }) => environmentPromptSection(facts({ ...forced, platform: 'darwin', release: '24.1.0', sandboxEnabled: true, ownSystem: 'macos', cloudMachine: { docker: false, packages: false, databases: null, ...(phones ? { phones } : {}) } }))

    it('says what the system is, and nothing of a Linux container', () => {
      for (const section of [windows, mac()]) {
        for (const wrong of ['Linux container', 'apt-get install', 'Python 3.12 with uv', 'without Docker, Testcontainers', 'WSL2']) expect(section).not.toContain(wrong)
        expect(section).toContain('without administrator rights and without a container')
        expect(section).toContain('never count them as passed')
        expect(section).toContain('github.com')
      }
      expect(windows).toContain('vswhere.exe')
      expect(windows).not.toContain('xcodebuild')
      expect(mac()).toContain('xcodebuild -scheme')
      expect(mac()).not.toContain('cmd.exe')
    })

    it('tells of the iPhone where there is one, and why there is none now', () => {
      expect(mac()).not.toContain('phone_tool')
      expect(mac({ reason: null, isIphone: true })).toContain('`phone_tool install` takes the folder `.app`')
      const without = mac({ reason: 'This Mac has no Xcode with a simulator.', isIphone: true })
      expect(without).toContain('No iPhone can be shown in this workspace now: This Mac has no Xcode with a simulator.')
      expect(without).not.toContain('starts one and uses it')
    })
  })

  it('says commands run in WSL2 only on Windows with the sandbox on', () => {
    expect(environmentPromptSection(facts({ sandboxEnabled: true }))).toContain('inside WSL2 instead, where `C:\\` is `/mnt/c/`')
    expect(environmentPromptSection(facts({ sandboxEnabled: false }))).not.toContain('WSL2')
    // macOS and Linux keep their own OS and shell in the sandbox
    expect(environmentPromptSection(facts({ platform: 'darwin', release: '24.1.0', sandboxEnabled: true }))).not.toContain('WSL2')
    expect(environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', sandboxEnabled: true }))).not.toContain('WSL2')
  })
})

describe('## Environment in the system prompt', () => {
  it('is in the default and the coding prompt, once', () => {
    for (const profile of ['default', 'coding'] as const) {
      const prompt = getSystemPrompt(undefined, undefined, '/tmp/workspace', '/tmp/workspace', undefined, undefined, undefined, undefined, profile)
      expect(prompt.split('\n## Environment\n').length).toBe(2)
    }
  })

  it('carries the chosen profile into ## Shell, as before', () => {
    const prompt = getSystemPrompt(
      undefined, undefined, '/tmp/workspace', '/tmp/workspace', undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, powershell,
    )
    expect(prompt).toContain(shellProfileNote(powershell))
    expect(prompt.indexOf('## Environment')).toBeLessThan(prompt.indexOf('## Shell'))
  })

  it('names this machine\'s OS', () => {
    const prompt = getSystemPrompt(undefined, undefined, '/tmp/workspace', '/tmp/workspace')
    const name = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS (' : process.platform === 'linux' ? 'Linux (' : `${process.platform} (`
    // On Windows with its product name: "Windows Server 2025 Standard Evaluation (10.0.26100, x64)"
    expect(prompt).toContain(`- Operating system: ${name}`)
    if (process.platform === 'win32') expect(prompt).toContain(`(${os.release()}, ${process.arch}).`)
  })

  it.if(process.platform === 'win32')("names the bash this Windows machine has (here Git Bash)", () => {
    const prompt = getSystemPrompt(undefined, undefined, '/tmp/workspace', '/tmp/workspace')
    expect(prompt).toContain('run in Git Bash, a bash for Windows')
  })
})
