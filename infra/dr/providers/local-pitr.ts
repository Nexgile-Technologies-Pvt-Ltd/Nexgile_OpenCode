/**
 * Point-in-time recovery on OPS-01's local stack (OPS-06 step 3, as the cloud databases have it), for
 * `providers/local.ts`:
 *
 * - The stack's PostgreSQL archives every WAL segment, gzipped, to its `pgbackup` volume (`wal/`), at the latest five
 *   minutes after it was written (`archive_mode`, `archive_command` and `archive_timeout` in infra/compose.yaml), from
 *   the first base backup on.
 * - `takeBaseBackup` runs `pg_basebackup` inside the stack's container into `base/<id>/` of the same volume (a gzipped
 *   tar with the WAL it needs) and writes `info.json` with the times it started and finished and its first WAL file.
 * - `restoreToTime` starts a throwaway PostgreSQL container (the stack's image, no network, the volume read-only, its own
 *   anonymous data volume) from the newest base backup that finished before the chosen time, replays the archive up to
 *   that time and promotes it. `providers/local.ts` then dumps its platform database into a new database of the stack.
 *   The throwaway container is always removed, and it never archives: `archive_mode` is set only on the stack's command
 *   line, and the volume is mounted read-only.
 * - `prune` keeps the base backups of the last `keepDays` days plus the newest older one, so every time in the window
 *   stays restorable, and the WAL files from the oldest kept base backup on (`pg_archivecleanup`).
 *
 * Ids, times and names are checked before they reach a command; times reach PostgreSQL in its own format.
 */
import { DrError, scrubUrls } from '../provider.ts'

/** Where the stack's container mounts the `pgbackup` volume (infra/compose.yaml). */
export const BACKUP_MOUNT = '/var/lib/postgresql/backup'
const RESTORE_DATA = '/var/lib/postgresql/restore'
export const BASE_ID = /^\d{8}T\d{6}Z$/
const WAL_FILE = /^[0-9A-F]{24}$/

export interface BaseBackup {
  id: string
  startedAt: Date
  finishedAt: Date
  /** The first WAL file this base backup needs from the archive. */
  startWal: string
}

export interface ArchiveStatus {
  archiveMode: string
  lastArchivedWal: string | null
  lastArchivedAt: Date | null
  lastFailedWal: string | null
  lastFailedAt: Date | null
}

export interface PitrRun {
  code: number
  stdout: string
  stderr: string
}

export interface PitrDeps {
  /** `docker compose ... exec -T -u postgres postgres <args>`, stdout captured. */
  execInStack(args: string[]): Promise<PitrRun>
  /** A plain `docker <args>`, stdout captured. */
  docker(args: string[]): Promise<PitrRun>
  /** A query on the stack's server as its superuser; rows as objects. */
  query(text: string): Promise<Array<Record<string, unknown>>>
  /** The stack's postgres container id (`docker compose ps -q postgres`); empty when it is not running. */
  stackContainer(): Promise<string>
  /** The stack's superuser name. */
  user: string
  now(): Date
  sleep(ms: number): Promise<void>
}

/** `2026-12-01T10:00:00.123Z` as PostgreSQL reads a timestamptz: `2026-12-01 10:00:00.123+00`. */
export function pgTime(at: Date): string {
  return at.toISOString().replace('T', ' ').replace(/Z$/, '+00')
}

export function baseIdFor(at: Date): string {
  return at.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
}

const toDate = (v: unknown): Date | null => {
  if (v === null || v === undefined || v === '') return null
  const d = v instanceof Date ? v : new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d
}

function fail(what: string, r: PitrRun): never {
  throw new DrError(`${what} failed (exit ${r.code}): ${scrubUrls(r.stderr || r.stdout).trim().split('\n').slice(-4).join(' | ').slice(0, 400)}`)
}

export class LocalPitr {
  constructor(private readonly d: PitrDeps) {}

  async archiveStatus(): Promise<ArchiveStatus> {
    const mode = (await this.d.query('show archive_mode'))[0]?.archive_mode
    const s = (await this.d.query('select last_archived_wal, last_archived_time, last_failed_wal, last_failed_time from pg_stat_archiver'))[0] ?? {}
    return {
      archiveMode: String(mode ?? 'off'),
      lastArchivedWal: (s.last_archived_wal as string | null) ?? null,
      lastArchivedAt: toDate(s.last_archived_time),
      lastFailedWal: (s.last_failed_wal as string | null) ?? null,
      lastFailedAt: toDate(s.last_failed_time),
    }
  }

  private async requireArchiving(): Promise<ArchiveStatus> {
    const s = await this.archiveStatus()
    if (s.archiveMode !== 'on') throw new DrError('the local PostgreSQL does not archive its WAL (archive_mode is off): restart the stack with this checkout\'s infra/compose.yaml (bun run cloud:down, then bun run cloud:dev)')
    return s
  }

  /** The base backups in the volume, oldest first; a folder without a readable `info.json` (one being taken) is left out. */
  async listBaseBackups(): Promise<BaseBackup[]> {
    const r = await this.d.execInStack(['sh', '-c', `for f in ${BACKUP_MOUNT}/base/*/info.json; do [ -f "$f" ] && cat "$f" && echo; done; true`])
    if (r.code !== 0) fail('listing the base backups', r)
    const out: BaseBackup[] = []
    for (const line of r.stdout.split('\n')) {
      if (!line.trim()) continue
      try {
        const j = JSON.parse(line) as { id?: string; started_at?: string; finished_at?: string; start_wal?: string }
        const startedAt = toDate(j.started_at)
        const finishedAt = toDate(j.finished_at)
        if (j.id && BASE_ID.test(j.id) && startedAt && finishedAt && j.start_wal && WAL_FILE.test(j.start_wal)) out.push({ id: j.id, startedAt, finishedAt, startWal: j.start_wal })
      } catch {
        // a half-written info.json: that base backup is not finished
      }
    }
    return out.sort((a, b) => a.finishedAt.getTime() - b.finishedAt.getTime())
  }

  /** Takes a base backup into `base/<id>/`; a failed one leaves nothing. */
  async takeBaseBackup(): Promise<BaseBackup> {
    await this.requireArchiving()
    const startedAt = this.d.now()
    const id = baseIdFor(startedAt)
    if ((await this.listBaseBackups()).some((b) => b.id === id)) throw new DrError(`a base backup ${id} already exists; take the next one a second later`)
    const startWal = String((await this.d.query('select pg_walfile_name(pg_current_wal_lsn()) as wal'))[0]?.wal ?? '')
    if (!WAL_FILE.test(startWal)) throw new DrError('could not read the current WAL file of the local PostgreSQL')
    const dir = `${BACKUP_MOUNT}/base/${id}`
    const script = [
      'set -e',
      `rm -rf "${dir}.part"`,
      `mkdir -p "${dir}.part"`,
      `pg_basebackup -U "$NEXGILE_DR_USER" -D "${dir}.part" -Ft -z -X fetch --checkpoint=fast`,
      `printf '{"id":"%s","started_at":"%s","finished_at":"%s","start_wal":"%s"}\\n' "${id}" "${startedAt.toISOString()}" "$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)" "${startWal}" > "${dir}.part/info.json"`,
      `mv "${dir}.part" "${dir}"`,
    ].join('; ')
    const r = await this.d.execInStack(['env', `NEXGILE_DR_USER=${this.d.user}`, 'sh', '-c', script])
    if (r.code !== 0) {
      await this.d.execInStack(['rm', '-rf', `${dir}.part`]).catch(() => {})
      fail('pg_basebackup', r)
    }
    const taken = (await this.listBaseBackups()).find((b) => b.id === id)
    if (!taken) throw new DrError(`the base backup ${id} has no info.json`)
    return taken
  }

  /**
   * The window a restore to a time can reach: from the oldest base backup's end to the last WAL file archived (the
   * newest time the archive holds; a restore to a later time first archives the current WAL).
   */
  async window(): Promise<{ earliest: Date | null; lastArchivedAt: Date | null; bases: BaseBackup[]; archive: ArchiveStatus }> {
    const archive = await this.archiveStatus()
    const bases = await this.listBaseBackups()
    return { earliest: bases[0]?.finishedAt ?? null, lastArchivedAt: archive.lastArchivedAt, bases, archive }
  }

  /**
   * Makes sure the archive holds every transaction up to now: one transaction commits after `at` (so replay can tell
   * where `at` ends, also on an idle database), the current WAL file is closed, and its archiving is awaited.
   */
  async archiveUpToNow(timeoutMs = 60_000): Promise<string> {
    await this.d.query('select pg_current_xact_id()')
    const wal = String((await this.d.query('select pg_walfile_name(pg_switch_wal()) as wal'))[0]?.wal ?? '')
    if (!WAL_FILE.test(wal)) throw new DrError('could not close the current WAL file of the local PostgreSQL')
    const deadline = this.d.now().getTime() + timeoutMs
    for (;;) {
      const s = await this.archiveStatus()
      if (s.lastArchivedWal && s.lastArchivedWal.slice(0, 24) >= wal) return wal
      if (this.d.now().getTime() > deadline) {
        const failed = s.lastFailedWal ? `; the last failure was ${s.lastFailedWal} at ${s.lastFailedAt?.toISOString()} (the stack's postgres log says why)` : ''
        throw new DrError(`WAL file ${wal} was not archived within ${Math.round(timeoutMs / 1000)} s${failed}`)
      }
      await this.d.sleep(500)
    }
  }

  /**
   * Recovers the stack's databases to `at` in a throwaway container and calls `use` with it while it runs (the
   * container's name, and the time of the last transaction replayed). The container is always removed.
   */
  async restoreToTime<T>(at: Date, name: string, use: (container: string, lastTransactionAt: Date | null, base: BaseBackup) => Promise<T>, opts: { timeoutMs?: number } = {}): Promise<T> {
    if (at.getTime() > this.d.now().getTime()) throw new DrError(`--to ${at.toISOString()} is in the future`)
    await this.requireArchiving()
    const bases = await this.listBaseBackups()
    const base = [...bases].reverse().find((b) => b.finishedAt.getTime() <= at.getTime())
    if (!base) {
      throw new DrError(bases.length === 0
        ? 'there is no base backup to restore from yet: take one with bun infra/dr/backup-db.ts --env local'
        : `${at.toISOString()} is before the oldest base backup ended (${bases[0]!.finishedAt.toISOString()}), the earliest time a restore can reach`)
    }
    await this.archiveUpToNow()

    const stack = await this.d.stackContainer()
    if (!stack) throw new DrError('the local PostgreSQL is not running: start the stack (bun run cloud:dev)')
    const inspect = await this.d.docker(['inspect', '-f', `{{.Config.Image}}|{{range .Mounts}}{{if eq .Destination "${BACKUP_MOUNT}"}}{{.Name}}{{end}}{{end}}`, stack])
    if (inspect.code !== 0) fail('docker inspect of the stack\'s postgres', inspect)
    const [image, volume] = inspect.stdout.trim().split('|')
    if (!image || !volume) throw new DrError(`the stack's postgres container has no volume at ${BACKUP_MOUNT}: restart the stack with this checkout's infra/compose.yaml`)

    const container = `nexgile-dr-pitr-${name}`
    const exists = await this.d.docker(['container', 'inspect', '-f', '{{.Id}}', container])
    if (exists.code === 0) throw new DrError(`a restore into ${name} is running already (container ${container}); nothing was changed`)
    const script = [
      'set -e',
      `tar -xzf "${BACKUP_MOUNT}/base/$NEXGILE_DR_BASE/base.tar.gz" -C "$PGDATA"`,
      'chown -R postgres:postgres "$PGDATA"',
      'chmod 700 "$PGDATA"',
      `printf "restore_command = 'gunzip -c ${BACKUP_MOUNT}/wal/%%f.gz > %%p'\\nrecovery_target_time = '%s'\\nrecovery_target_action = 'promote'\\n" "$NEXGILE_DR_TARGET_TIME" >> "$PGDATA/postgresql.auto.conf"`,
      'touch "$PGDATA/recovery.signal"',
      "exec gosu postgres postgres -c listen_addresses= -c archive_mode=off",
    ].join('; ')
    const run = await this.d.docker([
      'run', '-d', '--name', container, '--network', 'none', '--label', `nexgile.dr-restore=${name}`,
      '-v', `${volume}:${BACKUP_MOUNT}:ro`, '-v', RESTORE_DATA, '-e', `PGDATA=${RESTORE_DATA}`,
      '-e', `NEXGILE_DR_BASE=${base.id}`, '-e', `NEXGILE_DR_TARGET_TIME=${pgTime(at)}`,
      '--entrypoint', '/bin/sh', image, '-c', script,
    ])
    try {
      if (run.code !== 0) fail('starting the restore container', run)
      const deadline = this.d.now().getTime() + (opts.timeoutMs ?? 30 * 60_000)
      for (;;) {
        const q = await this.d.docker(['exec', '-u', 'postgres', container, 'psql', '-U', this.d.user, '-d', 'postgres', '-Atc', 'select pg_is_in_recovery()'])
        if (q.code === 0 && q.stdout.trim() === 'f') break
        const state = await this.d.docker(['container', 'inspect', '-f', '{{.State.Running}}', container])
        if (state.stdout.trim() !== 'true') {
          const logs = await this.d.docker(['logs', '--tail', '6', container])
          throw new DrError(`the recovery to ${at.toISOString()} stopped: ${scrubUrls(`${logs.stdout}\n${logs.stderr}`).trim().split('\n').slice(-3).join(' | ').slice(0, 400)}`)
        }
        if (this.d.now().getTime() > deadline) throw new DrError(`the recovery to ${at.toISOString()} did not finish within ${Math.round((opts.timeoutMs ?? 30 * 60_000) / 60_000)} min`)
        await this.d.sleep(500)
      }
      const last = await this.d.docker(['exec', '-u', 'postgres', container, 'psql', '-U', this.d.user, '-d', 'postgres', '-Atc', 'select pg_last_xact_replay_timestamp()'])
      return await use(container, last.code === 0 ? toDate(last.stdout.trim()) : null, base)
    } finally {
      await this.d.docker(['rm', '-f', '-v', container]).catch(() => {})
    }
  }

  /**
   * Keeps the base backups that finished within `keepDays` and the newest one before them, and the WAL from the oldest
   * kept one on. What it removed.
   */
  async prune(keepDays: number): Promise<{ removedBases: string[]; walFrom: string | null }> {
    const bases = await this.listBaseBackups()
    const cutoff = this.d.now().getTime() - keepDays * 86_400_000
    const older = bases.filter((b) => b.finishedAt.getTime() < cutoff)
    const keepOlder = older[older.length - 1]
    const remove = older.filter((b) => b !== keepOlder)
    for (const b of remove) {
      const r = await this.d.execInStack(['rm', '-rf', `${BACKUP_MOUNT}/base/${b.id}`])
      if (r.code !== 0) fail(`removing base backup ${b.id}`, r)
    }
    const oldest = bases.find((b) => !remove.includes(b))
    if (!oldest) return { removedBases: remove.map((b) => b.id), walFrom: null }
    const r = await this.d.execInStack(['pg_archivecleanup', '-x', '.gz', `${BACKUP_MOUNT}/wal`, oldest.startWal])
    if (r.code !== 0) fail('pg_archivecleanup', r)
    return { removedBases: remove.map((b) => b.id), walFrom: oldest.startWal }
  }
}
