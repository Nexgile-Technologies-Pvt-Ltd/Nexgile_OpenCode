/**
 * Why a step failed, in a sentence for a person who is no developer (MCH-3). It reads the end of what the step printed. The
 * order counts: what a person can do something about comes before "it ended with 1".
 */
import type { EnvironmentBuildErrorCode } from '@nexgile/shared/protocol'
import { hostAllowedByRules, rulesInForce, saidBySets } from '@nexgile/shared/rule-sets/in-force'

const ADMIN_OUTPUT = /sudo: (?:command )?not found|sudo: not found|are you root\?|superuser privileges|Could not open lock file \/var\/lib\/(?:dpkg|apt)|List directory \/var\/lib\/apt\/lists\/partial is missing|must be (?:run as )?root|(?:apt|apt-get|dpkg|apk|yum|dnf): (?:command )?not found/i
const ADMIN_COMMAND = /(?:^|[\s;&|(])(?:sudo|apt|apt-get|dpkg|apk|yum|dnf)\s/

const NETWORK = [
  // npm, yarn, pnpm
  /(?:getaddrinfo (?:ENOTFOUND|EAI_AGAIN)|connect (?:ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH)|network request to|request to) (?:https?:\/\/)?([\w.-]+\.[a-z]{2,}|\d+\.\d+\.\d+\.\d+)/i,
  // curl, wget, git
  /Could not resolve (?:host|proxy): ([\w.-]+)/i,
  /unable to access '?https?:\/\/([\w.-]+)/i,
  /Failed to connect to ([\w.-]+) port/i,
  /unable to resolve host address [‘'"]?([\w.-]+)/i,
  // pip, uv, go, cargo
  /(?:HTTPS?ConnectionPool\(host='|HTTPSConnection\(host=')([\w.-]+)'/i,
  /dial tcp:? (?:lookup )?([\w.-]+)/i,
  /error sending request for url \(https?:\/\/([\w.-]+)/i,
  /CONNECT tunnel failed, response (?:502|503|504)()/i,
  // apt: anything but "it is not there"
  /Failed to fetch https?:\/\/([\w.-]+)\S*\s+(?!\s|404)/,
  /(?:Could not connect to|Temporary failure resolving|Could not resolve) '?([\w.-]+)/,
  // The package server answered, but only that it cannot now: Bun and pnpm, npm, yarn, pip
  /(?:GET|ERR_PNPM_FETCH_50[0234]\s+GET) https?:\/\/([\w.-]+)\S*(?:: [\w -]+)? - 50[0234]\b/,
  /\b50[0234]\b[^\n]{0,80} - GET https?:\/\/([\w.-]+)/,
  /https?:\/\/([\w.-]+)[^\s"']*: Request failed "50[0234]\b/,
  /HTTP error 50[0234] while getting https?:\/\/([\w.-]+)/,
  // Bun, which fetches npm in our image, names no address for these
  /error: (?:ConnectionRefused|ConnectionClosed|ConnectionReset|FailedToOpenSocket|Timeout|DNSResolveFailed|UnableToConnect)\b[^\n]*()/,
  /npm (?:error|ERR!) (?:code )?(?:ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED)()/i,
  /(?:502 Bad Gateway|503 Service Unavailable|504 Gateway Time-?out)()/i,
]
/** The proxy of the workspace refused an address (sandbox/egress-proxy.ts), as each tool writes it. */
const REFUSED = [
  // infra/runner/system/system.sh
  /This workspace does not reach ([\w.-]+), where/,
  /Blocked by the Nexgile (?:sandbox )?network policy(?:: ([\w.-]+) resolves)?/,
  /The rules that hold here do not let it reach ([\w.-]+?)(?::\d+)?(?: \([^)\n]*\))?\.(?:\s|$)/,
  /host='([\w.-]+)'[^\n]*Tunnel connection failed: 403/,
  /unable to access '?https?:\/\/([\w.-]+)[^\n]*response 403/,
  /(?:CONNECT tunnel failed, response 403|Tunnel connection failed: 403)()/,
]
/** MCH-12: a system in the company's network, in the words that the platform gives to a command (relay/systems/rules.ts). */
const NOT_OPEN = /([\w.-]+) is not open for this workspace\./
const SYSTEM_AWAY = /(\S+ cannot be reached(?: now)?: (?:the relay "[^"\n]*" in your network|the way into your)[^\n]*)/
/** "No" from an address, which can be the network rules or the address itself. */
const FORBIDDEN = [/E403[\s\S]{0,400}?https?:\/\/([\w.-]+)/, /GET https?:\/\/([\w.-]+)\S*(?:: [\w -]+)? - 40[13]\b/, /E401[\s\S]{0,400}?https?:\/\/([\w.-]+)/, /HTTP error 40[13] while getting https?:\/\/([\w.-]+)/, /https?:\/\/([\w.-]+)[^\s"']*: Request failed "40[13]\b/]
const NO_SPACE = /No space left on device|ENOSPC|disk quota exceeded/i
/** A path that a command may not change, as the shell, coreutils, Node and Python write it (sandbox/build-args.ts: the home folder's own files, and the system). */
const READ_ONLY = [
  /EROFS: read-only file system, \w+ '([^'\n]+)'/,
  /Read-only file system: '([^'\n]+)'/,
  /['‘"]?((?:\/|~\/)[^\s:'’"]+)['’"]?: Read-only file system/,
  /Read-only file system()/,
]
/** What `apt-get` says of a package itself; where the network was, it names an address. */
const PACKAGE = /^E: ((?:Unable to locate package|Package|Version|Unable to correct problems|Couldn't find any package|Conflicting values|dpkg was interrupted|Sub-process)[^\n]*)$/m
const SYSTEM_PATH = /^\/(?:usr|etc|opt|var|bin|sbin|lib|srv|root)(?:\/|$)/
const QUESTION = /(?:\?|\[y\/n\]|\(y\/n\)|\[yes\/no\]|\(yes\/no\)|password[^:]*:|passphrase[^:]*:|username[^:]*:|\(END\))\s*[:>]?\s*$/i

export interface FailedStep {
  label: string
  command: string
  kind: 'step' | 'check'
  exitCode: number | null
  timedOut: boolean
  minutes: number
  /** The end of its output, with the secrets taken out. */
  output: string
  /** Its last line that was not empty, or the one without an end. */
  last: string
  /** `sudo` and `apt-get` work (MCH-5). */
  hasPackages?: boolean
}

/** CTL-6: with a set of rules in the way, an administrator looked in Network access, where the address already stood. */
function whoRefuses(host: string | undefined): string {
  const { network } = rulesInForce(null).rules
  if (!network || (host && hostAllowedByRules({ network }, host, 443))) return 'the network rules of your organisation do not allow. An administrator can add it to the allowed addresses.'
  const sets = `the rules of this workspace do not allow${saidBySets(null, 'network')}. An administrator can add it to them in Settings > Rule sets`
  return host ? `${sets}.` : `${sets}, or to the allowed addresses where the rules have it.`
}

export function whyFailed(s: FailedStep): { code: EnvironmentBuildErrorCode; message: string } {
  const what = s.kind === 'check' ? 'The check command' : `The step "${s.label}"`
  const question = QUESTION.test(s.last.trimEnd()) ? ` Its last line looks like a question ("${s.last.trim().slice(-120)}"), and nobody can answer one during a build: use an option such as --yes.` : ''
  if (s.timedOut) return { code: s.kind === 'check' ? 'check_timeout' : 'step_timeout', message: `${what} did not end within ${s.minutes} ${s.minutes === 1 ? 'minute' : 'minutes'} and was stopped.${question || ' "minutes:" in the description gives it more time.'}` }
  if (NO_SPACE.test(s.output)) return { code: 'disk_full', message: `${what} filled the disk of the build. Choose a larger machine for this environment, or let the step write less.` }
  if (!s.hasPackages && (ADMIN_OUTPUT.test(s.output) || (ADMIN_COMMAND.test(s.command) && (s.exitCode === 127 || s.exitCode === 100)))) {
    return { code: 'needs_admin', message: `${what} needs the rights of an administrator, which a build has only once your organisation turns on system packages for its workspaces. Install the program into the home folder instead, or leave the step out.` }
  }
  const closed = NOT_OPEN.exec(s.output)
  if (closed) return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} asked for ${closed[1]}, a system in your network that is not open for this repository. An Owner or Admin opens it under Settings, Network access. Then build again.` }
  const away = SYSTEM_AWAY.exec(s.output)
  if (away) return { code: 'network', message: `${what} did not get through. ${away[1]!.trim()}` }
  for (const pattern of REFUSED) {
    const found = pattern.exec(s.output)
    if (found) return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} asked for ${found[1] || 'an address'}, which ${whoRefuses(found[1])}` }
  }
  for (const pattern of FORBIDDEN) {
    const found = pattern.exec(s.output)
    if (found) return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} got a "no" from ${found[1]}. Either it wants to know who asks: name the token under "secrets:" and mark it "Also for builds". Or the network rules of your organisation do not allow the address.` }
  }
  for (const pattern of NETWORK) {
    const found = pattern.exec(s.output)
    if (found) return { code: 'network', message: `${what} got no answer from ${found[1] || 'an address on the internet'}. The build tries again later.` }
  }
  for (const pattern of READ_ONLY) {
    const found = pattern.exec(s.output)
    if (!found) continue
    if (s.hasPackages && SYSTEM_PATH.test(found[1]!)) return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} wanted to change ${found[1]}, which needs "sudo" in front of the command.` }
    if (SYSTEM_PATH.test(found[1]!)) return { code: 'needs_admin', message: `${what} wanted to change ${found[1]}, which needs the rights of an administrator. A build has them only once your organisation turns on system packages for its workspaces. Install the program into the home folder instead, or leave the step out.` }
    return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} wanted to change ${found[1] || 'a file'}, which no command may change. A step can write into the folder of the project, into /tmp and into the folders of the tools, such as ~/.cache. A settings file such as .npmrc belongs in the folder of the project.` }
  }
  const ofPackage = s.hasPackages ? PACKAGE.exec(s.output)?.[1] : undefined
  if (ofPackage) return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} could not install what it asked for: ${ofPackage}.` }
  if (s.hasPackages && ADMIN_OUTPUT.test(s.output)) return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} needs the rights of an administrator: write "sudo" in front of the command.` }
  if (s.exitCode === 127) return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} names a program that is not there (exit code 127).` }
  return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} ended with ${s.exitCode === null ? 'an error' : `exit code ${s.exitCode}`}.${question}` }
}
