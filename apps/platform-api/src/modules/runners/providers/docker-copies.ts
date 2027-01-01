/**
 * Copies of a workspace's volume for its threads on the local Docker daemon (MCH-1, `volume-copies.ts`).
 *
 * A copy is a plain volume, `nexgile-copy-<20 hex digits>`, whose folder `files` holds what a thread may have of the
 * workspace (`thread-copy.ts`): the rest is not in it at all. A thread's volume is an overlay like a workspace's
 * (`ensureWorkspaceVolume`) that lies on this folder instead of an empty one. So it is there at once, however large the
 * workspace is, several threads share one copy, and each writes into its own layer. The kernel reads the copy as long as
 * the overlay exists, so a copy goes after the last volume that names it (`COPIED_FROM_LABEL`).
 *
 * `docker-copy-program.ts` copies. It runs in a throwaway container of the runner image: `--network none`, a read-only
 * root, every capability dropped but the ones it needs to read and write any owner's files, the workspace's volume
 * read-only and the copy's. The container starts before the workspace is held and waits for one word, so the hold lasts as
 * long as its last pass: 0.7 s for 300,000 files.
 */
import { readFileSync } from 'node:fs'
import { ENVIRONMENT_COPY_KEEPS, THREAD_COPY_DATABASES, THREAD_COPY_KEEPS, THREAD_COPY_LEAVES } from '@nexgile/platform-client/internal'
import { checkCopyRef, COPY_PREFIX, isCopyRef, VolumeCopyError, type CopyRef, type CopySource, type StartedCopy, type VolumeCopies } from '../volume-copies.ts'
import { COPIED_FROM_LABEL, COPY_FILES_FOLDER, dockerCall, talkToDocker, volumeName, type DockerExec, type DockerTalk, type DockerTalker } from './docker.ts'

const PROGRAM = new URL('./docker-copy-program.ts', import.meta.url)
/** Reading and writing files of any owner, with their owners, modes and times. */
const CAPS = ['DAC_READ_SEARCH', 'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID']
export const COPY_LABEL = 'nexgile.volume-copy'
/** A copy of a few gigabytes takes seconds. After this long nobody waits for it any more. */
const BEGIN_WITHIN_MS = 15 * 60_000

type Said = { event: 'ready' } | { event: 'cut' } | { event: 'error'; code: 'no_space' | 'failed'; message: string }

export class DockerVolumeCopies implements VolumeCopies {
  /** The last pass, with room for a slow disk. The runner lets go by itself after this. */
  readonly holdMaxMs = 8_000
  readonly neededUntil = 'volume_deleted'
  readonly copiesBlocks = false

  constructor(private readonly o: { exec: DockerExec; image: string; talk?: DockerTalker }) {}

  async begin(copyRef: string, source: CopySource): Promise<StartedCopy> {
    checkCopyRef(copyRef)
    const from = volumeName(source.workspaceId)
    if ((await dockerCall(this.o.exec, ['volume', 'inspect', '--format', '{{.Name}}', from], { ok: ['not_found'] })).kind === 'not_found') throw new VolumeCopyError('no_source', 'docker: the workspace has no volume')
    await this.deleteCopy(copyRef)
    await dockerCall(this.o.exec, ['volume', 'create', '--label', 'nexgile.managed=1', '--label', `${COPY_LABEL}=1`, '--label', `nexgile.org=${source.orgId}`, '--label', `nexgile.workspace=${source.workspaceId}`, copyRef])
    const keeps = source.isEnvironment ? ENVIRONMENT_COPY_KEEPS : source.withoutDatabases ? THREAD_COPY_KEEPS.filter((keep) => keep !== THREAD_COPY_DATABASES) : THREAD_COPY_KEEPS
    const order = { source: '/from', target: `/to/${COPY_FILES_FOLDER}`, keeps, leaves: THREAD_COPY_LEAVES }
    const talk = (this.o.talk ?? talkToDocker)([
      'run', '--rm', '-i', '--pull', 'never', '--name', helperName(copyRef), '--label', `${COPY_LABEL}=1`, '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=512m', '--user', '0:0',
      '--cap-drop', 'ALL', ...CAPS.flatMap((cap) => ['--cap-add', cap]), '--security-opt', 'no-new-privileges',
      '--mount', `type=volume,source=${from},target=/from,readonly`, '--mount', `type=volume,source=${copyRef},target=/to`,
      '--env', `NEXGILE_COPY=${JSON.stringify(order)}`, '--entrypoint', 'bun', this.o.image, '-e', readFileSync(PROGRAM, 'utf8'),
    ])
    const giveUp = setTimeout(() => talk.kill(), BEGIN_WITHIN_MS)
    try {
      await hearThat(talk, 'ready')
    } finally {
      clearTimeout(giveUp)
    }
    return {
      cut: async () => {
        talk.say('cut')
        const tooLong = setTimeout(() => talk.kill(), this.holdMaxMs * 2)
        try {
          await hearThat(talk, 'cut')
        } finally {
          clearTimeout(tooLong)
        }
      },
      settled: async () => { await talk.ended() },
      abandon: async () => {
        talk.kill()
        await talk.ended()
      },
    }
  }

  async deleteCopy(copyRef: string): Promise<void> {
    checkCopyRef(copyRef)
    const needed = (await dockerCall(this.o.exec, ['volume', 'ls', '--quiet', '--filter', `label=${COPIED_FROM_LABEL}=${copyRef}`])).stdout.trim()
    if (needed) throw new VolumeCopyError('in_use', 'docker: a volume lies on the copy')
    // The container of a platform-api that ended in the middle
    await dockerCall(this.o.exec, ['container', 'rm', '--force', helperName(copyRef)], { ok: ['not_found', 'in_progress'] })
    await dockerCall(this.o.exec, ['volume', 'rm', copyRef], { ok: ['not_found'] })
  }

  async listCopies(): Promise<CopyRef[]> {
    const { stdout } = await dockerCall(this.o.exec, ['volume', 'ls', '--quiet', '--filter', `label=${COPY_LABEL}=1`])
    const refs = stdout.split('\n').map((line) => line.trim()).filter(isCopyRef)
    if (refs.length === 0) return []
    const seen = await dockerCall(this.o.exec, ['volume', 'inspect', '--format', '{{.Name}}\t{{.CreatedAt}}', ...refs], { ok: ['not_found'] })
    return seen.stdout.split('\n').flatMap((line) => {
      const [copyRef, createdAt] = line.trim().split('\t')
      return copyRef && createdAt && isCopyRef(copyRef) ? [{ copyRef, createdAt: new Date(createdAt).toISOString() }] : []
    })
  }
}

const helperName = (copyRef: string): string => `nexgile-copying-${copyRef.slice(COPY_PREFIX.length)}`

async function hearThat(talk: DockerTalk, event: 'ready' | 'cut'): Promise<void> {
  const line = await talk.hear()
  let said: Said | null = null
  try {
    said = line === null ? null : (JSON.parse(line) as Said)
  } catch {
    // Something else than the program answered: below
  }
  if (said?.event === event) return
  if (said?.event === 'error') throw new VolumeCopyError(said.code === 'no_space' ? 'no_space' : 'failed', `docker: ${said.message}`)
  talk.kill()
  const { code, stderr } = await talk.ended()
  if (/no space left on device/i.test(stderr)) throw new VolumeCopyError('no_space', 'docker: no space left for the copy')
  throw new VolumeCopyError('failed', `docker: the copy ended (exit ${code}): ${(stderr.trim().split('\n')[0] ?? '').slice(0, 300)}`)
}
