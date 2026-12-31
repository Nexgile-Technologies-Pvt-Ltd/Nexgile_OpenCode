/**
 * MCH-9 (#2334): the certificates of the runners' ports. This program and the runners on its machine speak TLS to each other, as the platform and its runners do: a
 * runner in production starts with nothing less. The authority is this machine's own, made here and known nowhere else.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRunnerCa, issueLeaf, loadRunnerCa, type LoadedRunnerCa } from '../../platform-api/src/modules/runners/providers/runner-ca.ts'
import { writeWhole } from './identity.ts'

/** A runner lives far shorter: it is made anew at each start of its workspace. */
const VALID_HOURS = 24 * 90
/** A new authority is made while every certificate of the one before is still good. */
const RENEW_BEFORE_MS = 180 * 86_400_000

export class RunnerCertificates {
  private constructor(
    private readonly authority: LoadedRunnerCa,
    private readonly now: () => number,
  ) {}

  static in(folder: string, now: () => number = Date.now): RunnerCertificates {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const [certFile, keyFile] = [join(folder, 'runners-ca.pem'), join(folder, 'runners-ca.key')]
    let before = ''
    try {
      before = readFileSync(certFile, 'utf8')
      const known = loadRunnerCa(before, readFileSync(keyFile, 'utf8'), now())
      if (known.certificate.notAfter.getTime() - now() > RENEW_BEFORE_MS) return new RunnerCertificates(known, now)
      before = known.certificatePem
    } catch {
      // there is none yet, or it ended while this program was away: no runner from then is reached again, and each gets a new one when it starts
      before = ''
    }
    const made = createRunnerCa({ commonName: 'Nexgile machine', notBefore: new Date(now() - 5 * 60_000), notAfter: new Date(now() + 5 * 365 * 86_400_000) })
    // the key first: with the old certificate beside it, the next start makes both anew
    writeWhole(keyFile, made.keyPem)
    writeWhole(certFile, made.certPem + before)
    return new RunnerCertificates(loadRunnerCa(made.certPem + before, made.keyPem, now()), now)
  }

  /** What to trust when a runner of this machine is called, PEM. */
  get trusted(): string {
    return this.authority.bundlePem
  }

  issue(runnerInstanceId: string): { certificate: string; key: string } {
    const { certPem, keyPem } = issueLeaf(this.authority, { dnsName: `${runnerInstanceId}.runner.machine.internal`, ipv4: '127.0.0.1', validHours: VALID_HOURS }, this.now())
    return { certificate: certPem, key: keyPem }
  }
}
