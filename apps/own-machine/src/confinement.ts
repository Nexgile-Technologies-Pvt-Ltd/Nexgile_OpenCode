/**
 * MCH-9 (#2334): how a runner is confined on this machine: RUN-09's profile (`infra/runner/security`), as on our own, never less. Docker reads its files from the disk, so
 * the program writes those that it was built with to its folder. With `isolation: "microvm"` each container is a small virtual machine besides, by a runtime of
 * Docker such as Kata Containers.
 *
 * Whether it holds is not believed but tried: `tryOut` starts a container from the image with exactly these arguments, in which the sandbox of commands has to start,
 * and for a virtual machine the kernel has to be another one than this machine's. A machine where that fails gets no work.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import apparmorProfile from '../../../infra/runner/security/apparmor-runner' with { type: 'text' }
import loadApparmor from '../../../infra/runner/security/load-apparmor.sh' with { type: 'text' }
import profile from '../../../infra/runner/security/profile.json' with { type: 'json' }
import seccomp from '../../../infra/runner/security/seccomp-runner.json' with { type: 'json' }
import { loadDockerRunnerSecurity } from '../../platform-api/src/modules/runners/providers/docker-security.ts'
import type { DockerExec } from '../../platform-api/src/modules/runners/providers/docker.ts'
import type { DockerInfo } from './facts.ts'
import { Problem, type Settings } from './settings.ts'

export interface Confinement {
  /** For every runner, as `RunnerSpec.security.dockerArgs`. */
  dockerArgs: readonly string[]
  /** Beside them: the runtime of the virtual machines. */
  runtime: readonly string[]
}

export const securityFolder = (folder: string): string => join(folder, 'security')

export function confinementOf({ folder, isolation, runtime }: Pick<Settings, 'folder' | 'isolation' | 'runtime'>): Confinement {
  const to = securityFolder(folder)
  mkdirSync(to, { recursive: true, mode: 0o700 })
  for (const [name, text] of [['profile.json', JSON.stringify(profile)], [profile.seccomp.file, JSON.stringify(seccomp)], [profile.apparmor.file, apparmorProfile], ['load-apparmor.sh', loadApparmor]] as const) writeFileSync(join(to, name), text, { mode: 0o600 })
  return { dockerArgs: loadDockerRunnerSecurity(to).dockerArgs, runtime: isolation === 'microvm' ? ['--runtime', runtime] : [] }
}

/** Loads the profile of AppArmor where the machine has that. In a container the program cannot; then its administrator does it once after each start of the machine. */
export async function loadAppArmor({ folder }: Pick<Settings, 'folder'>, docker: Pick<DockerInfo, 'hasAppArmor'>): Promise<void> {
  if (!docker.hasAppArmor) return
  const made = Bun.spawn(['bash', join(securityFolder(folder), 'load-apparmor.sh')], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
  await made.exited
}

const SANDBOX = 'uname -r && exec bwrap --unshare-all --ro-bind / / --proc /proc --dev /dev true'

/** Throws what is wrong, for the administrator. */
export async function tryOut(exec: DockerExec, image: string, { dockerArgs, runtime }: Confinement, docker: DockerInfo, folder: string): Promise<void> {
  const r = await exec(['run', '--rm', '--pull', 'never', '--network', 'none', '--memory', '512m', '--pids-limit', '256', ...dockerArgs, ...runtime, '--entrypoint', 'sh', image, '-c', SANDBOX], { timeoutMs: 120_000 })
  const said = r.stderr.trim().split('\n').at(-1)?.slice(0, 300) ?? ''
  if (r.code !== 0) {
    if (/apparmor/i.test(r.stderr)) throw new Problem(`The runner's profile of AppArmor is not loaded. On this machine, and after each start of it: sudo bash ${securityFolder(folder)}/load-apparmor.sh`)
    if (runtime.length > 0 && /runtime/i.test(r.stderr)) throw new Problem(`Docker has no runtime "${runtime[1]}" for virtual machines, or it does not start: ${said}`)
    if (/bwrap/.test(r.stderr)) throw new Problem(`The sandbox for commands does not start in a container of this machine: ${said}`)
    throw new Problem(`A container of the runner image does not start: ${said || `exit ${r.code}`}`)
  }
  if (runtime.length > 0 && r.stdout.trim().split('\n')[0] === docker.kernel) throw new Problem(`"${runtime[1]}" starts containers with this machine's own kernel, so they are no virtual machines.`)
}
