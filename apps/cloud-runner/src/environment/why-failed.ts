/**
 * Why a step failed, in a sentence for a person who is no developer (MCH-3). It reads the end of what the step printed. The
 * order counts: what a person can do something about comes before "it ended with 1".
 */
import type { EnvironmentBuildErrorCode } from '@nexgile/shared/protocol'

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
  /npm (?:error|ERR!) (?:code )?(?:ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED)()/i,
  /(?:502 Bad Gateway|503 Service Unavailable|504 Gateway Time-?out)()/i,
]
/** The proxy of the workspace refused an address (sandbox/egress-proxy.ts), as each tool writes it. */
const REFUSED = [
  /Blocked by the Nexgile (?:sandbox )?network policy(?:: ([\w.-]+) resolves)?/,
  /host='([\w.-]+)'[^\n]*Tunnel connection failed: 403/,
  /E403[\s\S]{0,400}?https?:\/\/([\w.-]+)/,
  /unable to access '?https?:\/\/([\w.-]+)[^\n]*response 403/,
  /(?:CONNECT tunnel failed, response 403|Tunnel connection failed: 403)()/,
]
const NO_SPACE = /No space left on device|ENOSPC|disk quota exceeded/i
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
}

export function whyFailed(s: FailedStep): { code: EnvironmentBuildErrorCode; message: string } {
  const what = s.kind === 'check' ? 'The check command' : `The step "${s.label}"`
  const question = QUESTION.test(s.last.trimEnd()) ? ` Its last line looks like a question ("${s.last.trim().slice(-120)}"), and nobody can answer one during a build: use an option such as --yes.` : ''
  if (s.timedOut) return { code: s.kind === 'check' ? 'check_timeout' : 'step_timeout', message: `${what} did not end within ${s.minutes} ${s.minutes === 1 ? 'minute' : 'minutes'} and was stopped.${question || ' "minutes:" in the description gives it more time.'}` }
  if (NO_SPACE.test(s.output)) return { code: 'disk_full', message: `${what} filled the disk of the build. Choose a larger machine for this environment, or let the step write less.` }
  if (ADMIN_OUTPUT.test(s.output) || (ADMIN_COMMAND.test(s.command) && (s.exitCode === 127 || s.exitCode === 100))) {
    return { code: 'needs_admin', message: `${what} needs the rights of an administrator, which a build does not have yet. Install the program into the home folder instead, or leave the step out.` }
  }
  for (const pattern of REFUSED) {
    const found = pattern.exec(s.output)
    if (found) return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} asked for ${found[1] || 'an address'}, which the network rules of your organisation do not allow. An administrator can add it to the allowed addresses.` }
  }
  for (const pattern of NETWORK) {
    const found = pattern.exec(s.output)
    if (found) return { code: 'network', message: `${what} got no answer from ${found[1] || 'an address on the internet'}. The build tries again later.` }
  }
  if (s.exitCode === 127) return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} names a program that is not there (exit code 127).` }
  return { code: s.kind === 'check' ? 'check_failed' : 'step_failed', message: `${what} ended with ${s.exitCode === null ? 'an error' : `exit code ${s.exitCode}`}.${question}` }
}
