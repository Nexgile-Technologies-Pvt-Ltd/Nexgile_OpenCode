/**
 * MCH-12 (#2337): the folder that the sandboxes of the runner's process tree read (`@nexgile/shared/sandbox` systems.ts says what is in it).
 *
 * Commands that run see a change too: a file that a sandbox has in place of the image's is written into the same file (`/etc/hosts`, the
 * certificates), and one that is found by its folder is replaced as a whole. The certificates of the relays stand at the end of the image's,
 * so a program that reads while they are written finds the image's as they always were.
 */
import { spawnSync } from 'node:child_process'
import { closeSync, constants, existsSync, ftruncateSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { RunnerSystem, RunnerSystems } from '@nexgile/platform-client/internal'
import { BRIDGE_SCRIPT_SOURCE } from '@nexgile/shared/sandbox/bridge-script'
import { SANDBOX_CHAT_PORTS_ENV } from '@nexgile/shared/sandbox/chat-ports'
import { DOCKER_PORTS_SOCKET, SANDBOX_DATABASE_ENV, SANDBOX_DOCKER_PORTS_ENV, SANDBOX_PHONE_PORTS_ENV, SANDBOX_SERVICES_ENV, SANDBOX_TEMP_ENV, SERVICES_VARIABLES_FILE } from '@nexgile/shared/sandbox/settings'
import { SYSTEMS_OVERLAYS, systemsFiles, type SystemsBridge, type SystemsList } from '@nexgile/shared/sandbox/systems'
import { describeSystemTree, SANDBOX_APART_ENV, SYSTEM_READY_FILE, systemTreeArgs } from '@nexgile/shared/sandbox/system-tree'
import { certificatesOf, JAVA_STORE_PASSWORD, javaTrustStore } from './trust-store.ts'

/** The port of the bridge in front of the Claude CLI's proxy, and that proxy's (it is the CLI's own choice). */
export const FRONT_PORT = 3127
export const CLAUDE_PROXY_PORT = 3128

/**
 * Whether bubblewrap can keep a command from making user namespaces of its own (`--disable-userns`), as the Claude CLI asks for. It writes a limit of the kernel for
 * that, which the AppArmor profile of our containers refuses like every other one, and then starts nothing at all: each command of the Claude engine failed.
 * The commands of the other engine may make them as well; the wall is the profile, the seccomp filter and a user without rights.
 */
const closesUserNamespaces = (bwrap: string): boolean => spawnSync(bwrap, ['--unshare-user', '--disable-userns', '--ro-bind', '/', '/', 'true'], { stdio: 'ignore', timeout: 10_000 }).status === 0

/** What the Claude CLI keeps commands from writing in a project, by its names in any folder of it; `.claude/…` and `.git/…` besides. */
const CLAUDE_PROTECTS = ['.gitconfig', '.gitmodules', '.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile', '.ripgreprc', '.mcp.json', '.vscode', '.idea']

const isAddress = (host: string): boolean => host.includes(':') || /^\d+(?:\.\d+){3}$/.test(host)
/** Programs reach these through the proxy that their variables name. For every other kind the sandbox listens itself. */
const isWeb = (system: RunnerSystem): boolean => system.kind === 'https' || system.kind === 'http'

/** For each name an address of the sandbox's own in 127.77.0.0/16, the same one every time as long as no two names meet. */
export function localAddresses(names: Iterable<string>): Map<string, string> {
  const taken = new Set<number>()
  const out = new Map<string, string>()
  for (const name of [...new Set(names)].sort()) {
    let at = createHash('sha256').update(name).digest().readUInt16BE(0)
    while (taken.has(at) || (at & 255) === 0 || (at & 255) === 255) at = (at + 1) & 0xffff
    taken.add(at)
    out.set(name, `127.77.${at >> 8}.${at & 255}`)
  }
  return out
}

const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`)
const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim()

/** Whom to ask, for a name that is not open. */
export function whoOpens(openers: readonly string[] | null): string {
  if (openers === null) return 'You can open it under Settings, Network access.'
  return openers.length > 0 ? `Ask ${listed(openers.map(oneLine))}, who can open it under Settings, Network access.` : 'An Owner or Admin can open it under Settings, Network access.'
}

function hostsFile(image: string, list: RunnerSystems, addresses: ReadonlyMap<string, string>): string {
  const closed = list.closed.filter((s) => !isWeb(s)).flatMap((s) => s.hosts.map((host) => `# ${host}:${s.port} is not open for this workspace. ${whoOpens(list.openers)}`))
  return [
    image.trimEnd(),
    ...(addresses.size + closed.length > 0 ? ["# Systems in your company's network. Nexgile's sandbox listens at these addresses and passes each connection on."] : []),
    ...[...addresses].map(([name, address]) => `${address} ${name}`),
    ...closed,
    '',
  ].join('\n')
}

const readOr = (path: string, or: string): string => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return or
  }
}

export interface SystemsFolderOptions {
  folder: string
  /** The image's own files; for tests. */
  image?: { bundle: string; hosts: string }
  /** The runner's own `NODE_EXTRA_CA_CERTS`, which each provider sets for the platform's certificate: programs in the sandbox go on to trust that file. */
  extraCertificates?: string | undefined
  /** The program that runs the bridge, and bubblewrap itself. */
  runtime: string
  bwrap?: string
  /** The folder of the open ports of containers (MCH-5, containers/folder.ts). */
  dockerPorts?: string | undefined
  /** The folder of the open ports of phones (MCH-8, phone/folder.ts). */
  phonePorts?: string | undefined
  /** The folder of the databases beside the workspace (MCH-6, side-services/folder.ts). */
  services?: string | undefined
  /** The workspace's own system folders (MCH-5, system/). */
  system?: string | undefined
  /** The devices of the workspace's graphics card (MCH-10, graphics.ts). */
  card?: readonly string[] | undefined
}

export class SystemsFolder {
  readonly files: ReturnType<typeof systemsFiles>
  private authorities: string | null = null

  constructor(private readonly o: SystemsFolderOptions) {
    this.files = systemsFiles(o.folder)
  }

  /** Empty, for this start of the runner: what a runner before it left there may name systems that are gone. */
  prepare(): void {
    rmSync(this.o.folder, { recursive: true, force: true })
    mkdirSync(this.o.folder, { recursive: true, mode: 0o700 })
    mkdirSync(this.files.shared, { recursive: true, mode: 0o755 })
    this.replace(this.files.bridgeScript, BRIDGE_SCRIPT_SOURCE)
    // from the start: a chat keeps the bubblewrap that it found when it began, and a system may be opened later
    this.wrapper()
  }

  write(list: RunnerSystems | null): void {
    const systems = list ? [...list.open, ...list.closed] : []
    if (!list || systems.length === 0) {
      rmSync(this.files.list, { force: true })
      // a terminal that is open still has these
      if (existsSync(this.files.bridge)) this.shared({ version: '-', open: [], closed: [], authorities: [], openers: [] })
      return
    }
    this.shared(list)
    this.replace(this.files.list, JSON.stringify({ systems: systems.map(({ hosts, port }) => ({ hosts, port })) } satisfies SystemsList))
  }

  private shared(list: RunnerSystems): void {
    const image = this.o.image ?? SYSTEMS_OVERLAYS
    const extra = this.o.extraCertificates ? readOr(this.o.extraCertificates, '') : ''
    const relays = list.authorities.map((pem) => `${pem.trim()}\n`).join('')
    if (relays !== this.authorities && (relays || this.authorities)) {
      const known = readOr(image.bundle, '').trimEnd()
      const all = `${[known, extra.trim(), relays.trim()].filter(Boolean).join('\n')}\n`
      this.replace(this.files.authorities, `${extra}${extra.endsWith('\n') || !extra ? '' : '\n'}${relays}`)
      this.replace(this.files.java, javaTrustStore(certificatesOf(all)))
      this.into(this.files.bundle, all)
      this.authorities = relays
    }
    const direct = list.open.filter((s) => !isWeb(s))
    const addresses = localAddresses(direct.flatMap((s) => s.hosts.filter((host) => !isAddress(host))))
    this.into(this.files.hosts, hostsFile(readOr(image.hosts, '127.0.0.1 localhost\n'), list, addresses))
    const bridge: SystemsBridge = {
      listeners: direct.flatMap((s) => s.hosts.flatMap((host) => (addresses.has(host) ? [{ address: addresses.get(host)!, port: s.port, host, kind: s.kind }] : []))),
      env: relays ? this.variables() : {},
      inherited: this.o.extraCertificates ? { NODE_EXTRA_CA_CERTS: this.o.extraCertificates } : {},
      java: relays ? `-Djavax.net.ssl.trustStore=${this.files.java} -Djavax.net.ssl.trustStorePassword=${JAVA_STORE_PASSWORD}` : '',
    }
    this.replace(this.files.bridge, JSON.stringify(bridge))
  }

  /** Programs with authorities of their own have to be told; one that reads the image's file finds the relays' in it. */
  private variables(): Record<string, string> {
    const { bundle, authorities } = this.files
    return {
      NODE_EXTRA_CA_CERTS: authorities,
      ...Object.fromEntries(['SSL_CERT_FILE', 'CURL_CA_BUNDLE', 'GIT_SSL_CAINFO', 'REQUESTS_CA_BUNDLE', 'PIP_CERT', 'CARGO_HTTP_CAINFO', 'AWS_CA_BUNDLE'].map((name) => [name, bundle])),
    }
  }

  /**
   * `bwrap` for the Claude CLI, which makes the sandbox of its commands itself and finds this one first on its PATH: the same files, our bridge
   * in front of the CLI's own proxy, the open ports of containers and the workspace's own system folders (MCH-5), its phones (MCH-8), its graphics card (MCH-10) and its
   * databases (MCH-6), and the ports of the chat's servers (`SANDBOX_DATABASE_ENV` and `SANDBOX_CHAT_PORTS_ENV` come with the CLI's own environment, `cliEnvOverrides`).
   * While there is none of them it is bubblewrap and nothing else. A session that is kept apart gets the systems alone.
   *
   * It leaves out what the CLI does for a person's own computer: there a program outside of the sandbox reads `.vscode`, `.mcp.json` or `.claude` of a
   * project, so the CLI lays `/dev/null` in the place of each of them that is missing and binds the others read-only. In a workspace nothing outside reads
   * them, and our own engine has none of that. With it `git add -A` ends with "can only add regular files", and a branch that brings a `.mcp.json`
   * cannot be merged. The same for `.git`: its `config`, `hooks` and `worktrees` were read-only, so `git push -u`, `git config`, `git remote add`,
   * `git worktree add` and the installer of a hook failed. Our own calls of Git run no program that a repository names (`git/own-programs.ts`), nor do the
   * CLI's, and a person is asked before a command writes a hook (`core/always-ask.ts`). What the CLI protects in the home folder stays.
   * The commands of a chat have a `/tmp` of their own, as with our own engine (`sandbox/backends.ts`), with what the runner has there for them: the CLI's own `TMPDIR`
   * can be written, but programs that name `/tmp` themselves found it read-only, and all chats saw the same one.
   * Where the kernel refuses `--disable-userns`, no command gets that option (`closesUserNamespaces`).
   */
  private wrapper(): void {
    const bwrap = this.o.bwrap ?? '/usr/bin/bwrap'
    const q = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
    const { shared, list, bridge, bridgeScript, bundle, hosts } = this.files
    const ports = this.o.dockerPorts ?? ''
    const phones = this.o.phonePorts ?? ''
    const services = this.o.services ?? ''
    const devices = (this.o.card ?? []).flatMap((path) => ['--dev-bind-try', path, path])
    const tree = this.o.system ? describeSystemTree(this.o.system) : null
    mkdirSync(this.files.bin, { recursive: true, mode: 0o755 })
    this.replace(this.files.bwrap, `#!/bin/bash
real=${q(bwrap)}
${closesUserNamespaces(bwrap) ? '' : `options=()
while [ $# -gt 0 ] && [ "$1" != -- ]; do
  [ "$1" = --disable-userns ] || options+=("$1")
  shift
done
set -- "\${options[@]}" "$@"
`}ofProject() {
  case "$1" in
    "\${HOME:-/}"/.* | */.claude/.cc-writes*) return 1 ;;
    ${CLAUDE_PROTECTS.map((name) => `*/${name}`).join(' | ')} | */.claude/* | */.git/*) return 0 ;;
  esac
  return 1
}
tmp=\${${SANDBOX_TEMP_ENV}:-}
[ -d "$tmp" ] || tmp=
kept=()
sockets=()
while [ $# -gt 0 ] && [ "$1" != -- ]; do
  if [ -n "$tmp" ] && [ "$1 \${2:-} \${3:-}" = '--ro-bind / /' ]; then
    kept+=(--ro-bind / / --bind "$tmp" /tmp)
    for place in /tmp/.nexgile-* /tmp/.X11-unix; do
      # where that folder lies: no command may put a link in its place
      [[ "$place" != /tmp/.nexgile-work* ]] && [ -d "$place" ] && kept+=(--ro-bind "$place" "$place")
    done
    kept+=("\${sockets[@]}")
    shift 3
    continue
  fi
  [ "$1" = --bind ] && [[ "\${2:-}" = /tmp/* ]] && sockets+=(--bind "$2" "$3")
  if [ "$1" = --ro-bind ] && { [ "\${2:-}" = /dev/null ] || [ "\${2:-}" = "\${3:-}" ]; } && ofProject "\${3:-}"; then
    shift 3
    continue
  fi
  kept+=("$1")
  shift
done
set -- "\${kept[@]}" "$@"
systems= ports= phones= system= card= services= chat=
[ -f ${q(list)} ] && systems=1
if [ -z "\${${SANDBOX_APART_ENV}:-}" ]; then
  [ -S ${q(join(ports || '/', DOCKER_PORTS_SOCKET))} ] && ports=1
  [ -S ${q(join(phones || '/', DOCKER_PORTS_SOCKET))} ] && phones=1
  [ -f ${q(join(services || '/', SERVICES_VARIABLES_FILE))} ] && services=1
  [ -f ${q(join(tree?.folder ?? '/', SYSTEM_READY_FILE))} ] && system=1
  card=${devices.length > 0 ? 1 : ''}
  chat=\${${SANDBOX_CHAT_PORTS_ENV}:-}
  [ -d "$chat" ] || chat=
fi
[ -n "$systems$ports$phones$system$card$services$chat" ] || exec "$real" "$@"
options=()
net=
while [ $# -gt 0 ] && [ "$1" != -- ]; do
  [ "$1" = --unshare-net ] && net=1
  if [ -n "$system" ] && [ "$1 \${2:-} \${3:-}" = '--ro-bind / /' ]; then
    options+=(--ro-bind / / ${tree ? systemTreeArgs(tree).map(q).join(' ') : ''})
    system=
    shift 3
    continue
  fi
  if [ -n "$card" ] && [ "$1 \${2:-}" = '--dev /dev' ]; then
    options+=(--dev /dev ${devices.map(q).join(' ')})
    card=
    shift 2
    continue
  fi
  options+=("$1")
  shift
done
[ -n "$systems$ports$phones$services$chat" ] || exec "$real" "\${options[@]}" "$@"
[ -n "$net" ] && [ $# -gt 1 ] || exec "$real" "\${options[@]}" "$@"
shift
options+=(--ro-bind ${q(shared)} ${q(shared)})
if [ -n "$systems" ]; then
  options+=(--ro-bind ${q(hosts)} "$(readlink -f ${SYSTEMS_OVERLAYS.hosts})" --setenv NEXGILE_SANDBOX_SYSTEMS_BRIDGE ${q(bridge)})
  [ -f ${q(bundle)} ] && options+=(--ro-bind ${q(bundle)} "$(readlink -f ${SYSTEMS_OVERLAYS.bundle})")
fi
[ -n "$ports" ] && options+=(--ro-bind ${q(ports)} ${q(ports)} --setenv ${SANDBOX_DOCKER_PORTS_ENV} ${q(ports)})
[ -n "$phones" ] && options+=(--ro-bind ${q(phones)} ${q(phones)} --setenv ${SANDBOX_PHONE_PORTS_ENV} ${q(phones)})
[ -n "$services" ] && options+=(--ro-bind ${q(services)} ${q(services)} --setenv ${SANDBOX_SERVICES_ENV} ${q(services)} --setenv ${SANDBOX_DATABASE_ENV} "\${${SANDBOX_DATABASE_ENV}:-app}")
[ -n "$chat" ] && options+=(--ro-bind "$chat" "$chat" --setenv ${SANDBOX_CHAT_PORTS_ENV} "$chat")
exec "$real" "\${options[@]}" -- ${q(this.o.runtime)} ${q(bridgeScript)} ${CLAUDE_PROXY_PORT} ${FRONT_PORT} "$@"
`, 0o755)
  }

  private replace(path: string, content: string | Buffer, mode = 0o644): void {
    const next = `${path}.next`
    writeFileSync(next, content, { mode })
    renameSync(next, path)
  }

  /** Into the file as it is, longer or shorter: sandboxes that run have this very file. */
  private into(path: string, content: string): void {
    const bytes = Buffer.from(content)
    const file = openSync(path, constants.O_RDWR | constants.O_CREAT, 0o644)
    try {
      for (let at = 0; at < bytes.length; ) at += writeSync(file, bytes, at, bytes.length - at, at)
      ftruncateSync(file, bytes.length)
    } finally {
      closeSync(file)
    }
  }
}
