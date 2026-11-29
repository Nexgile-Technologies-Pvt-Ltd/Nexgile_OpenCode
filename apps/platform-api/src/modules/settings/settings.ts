/**
 * Platform settings (`platform_settings`, a global table): values of the whole platform that operators and deploy
 * jobs change without a deploy. Each key has a Zod schema here; a value is checked against it before it is written,
 * and every change writes `platform.setting_changed` (organisation null) in the same transaction.
 *
 * Keys:
 * - `runner_image` (PLT-07): `{ image, canaryImage?, canaryPercent }`, the image of new runner instances
 *   (modules/runners/image.ts). OPS-03's deploy and rollback jobs write it.
 *
 * The request role has no grant on the table: reads and writes here go through `Db.system('settings.write')`
 * (SYSTEM_DB_USES.md); the reconciler reads `runner_image` through `runner.reconcile`. The operator command is
 * `bun scripts/settings.ts` (from apps/platform-api).
 */
import type { Db, Tx } from '@nexgile/db'
import type { z } from 'zod'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { pinnedByDigest, RUNNER_IMAGE_SETTING, RunnerImageSetting } from '../runners/image.ts'

interface SettingSpec<S extends z.ZodType> {
  schema: S
  /** One line for the script's help. */
  description: string
  /** A problem with the value in this environment (for example a tag where a digest is required), or null. */
  refuse?(value: z.infer<S>, env: string): string | null
  /** The audit details of a value (ids, codes and image references only). */
  details(value: z.infer<S>): Omit<AuditDetailsOf<'platform.setting_changed'>, 'setting' | 'deleted' | 'changed_fields'>
}

export const PLATFORM_SETTINGS = {
  [RUNNER_IMAGE_SETTING]: {
    schema: RunnerImageSetting,
    description: 'The image of new runner instances: {"image":"…","canaryImage":"…","canaryPercent":0-100} (PLT-07).',
    refuse: (v, env) => (env === 'staging' || env === 'production') && !pinnedByDigest(v) ? `images must be pinned by digest (…@sha256:<64 hex>) in ${env}` : null,
    details: (v) => ({ image: v.image, ...(v.canaryImage !== undefined ? { canary_image: v.canaryImage } : {}), canary_percent: v.canaryPercent }),
  } satisfies SettingSpec<typeof RunnerImageSetting>,
} as const

export type PlatformSettingKey = keyof typeof PLATFORM_SETTINGS
export type PlatformSettingValue<K extends PlatformSettingKey> = z.infer<(typeof PLATFORM_SETTINGS)[K]['schema']>

export function isPlatformSettingKey(key: string): key is PlatformSettingKey {
  return Object.prototype.hasOwnProperty.call(PLATFORM_SETTINGS, key)
}

/** A value that is not valid JSON, fails the key's schema or is refused in this environment; `problems` name the fields. */
export class SettingValueError extends Error {
  constructor(
    readonly key: string,
    readonly problems: string[],
  ) {
    super(`${key}: ${problems.join('; ')}`)
    this.name = 'SettingValueError'
  }
}

/** Parse and check `text` (JSON) as a value of `key` for environment `env`. */
export function parseSettingValue<K extends PlatformSettingKey>(key: K, text: string, env: string): PlatformSettingValue<K> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new SettingValueError(key, ['the value is not valid JSON'])
  }
  const spec = PLATFORM_SETTINGS[key] as SettingSpec<z.ZodType>
  const parsed = spec.schema.safeParse(raw)
  if (!parsed.success) {
    throw new SettingValueError(
      key,
      parsed.error.issues.map((i) => `${i.path.length > 0 ? i.path.join('.') : '(value)'}: ${i.message}`),
    )
  }
  const refused = spec.refuse?.(parsed.data, env) ?? null
  if (refused) throw new SettingValueError(key, [refused])
  return parsed.data as PlatformSettingValue<K>
}

export interface StoredSetting {
  value: unknown
  updatedAt: Date
  updatedBy: string
}

async function readRow(tx: Tx, key: string, forUpdate: boolean): Promise<StoredSetting | null> {
  const rows = forUpdate
    ? await tx.named('settings.get_for_update')<{ value: unknown; updated_at: Date; updated_by: string }>`select value, updated_at, updated_by from platform_settings where key = ${key} for update`
    : await tx.named('settings.get')<{ value: unknown; updated_at: Date; updated_by: string }>`select value, updated_at, updated_by from platform_settings where key = ${key}`
  const r = rows[0]
  return r ? { value: r.value, updatedAt: r.updated_at, updatedBy: r.updated_by } : null
}

/** The stored value of `key` as it is in the table (not checked), or null. */
export async function getSetting(db: Db, key: PlatformSettingKey): Promise<StoredSetting | null> {
  return db.system('settings.write', (tx: Tx) => readRow(tx, key, false), { name: 'settings.get' })
}

/** The top-level fields that differ between two stored values. */
function changedFields(before: unknown, after: unknown): string[] {
  const a = before && typeof before === 'object' ? (before as Record<string, unknown>) : {}
  const b = after && typeof after === 'object' ? (after as Record<string, unknown>) : {}
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort()
}

export interface SettingWriteOptions {
  audit: AuditSink
  /** Who wrote it (`updated_by` and the audit actor of type `operator`): an operator name or a job id. */
  actor: string
  now?: () => Date
}

/**
 * Store a checked value (see `parseSettingValue`). Writes nothing and no audit row when the stored value is the
 * same. Returns the fields that changed.
 */
export async function putSetting<K extends PlatformSettingKey>(db: Db, key: K, value: PlatformSettingValue<K>, o: SettingWriteOptions): Promise<{ changed: boolean; fields: string[] }> {
  const spec = PLATFORM_SETTINGS[key] as SettingSpec<z.ZodType>
  const at = (o.now ?? (() => new Date()))()
  return db.system(
    'settings.write',
    async (tx: Tx) => {
      await tx.named('settings.lock')`select pg_advisory_xact_lock(hashtextextended(${`platform_setting:${key}`}, 0))`
      const before = await readRow(tx, key, true)
      const fields = changedFields(before?.value ?? null, value)
      if (before && fields.length === 0) return { changed: false, fields }
      await tx.named('settings.put')`
        insert into platform_settings (key, value, updated_at, updated_by) values (${key}, ${value as Record<string, unknown>}::jsonb, ${at}, ${o.actor})
        on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
      await o.audit.record(
        {
          action: 'platform.setting_changed',
          orgId: null,
          actor: { type: 'operator', id: o.actor },
          target: { type: 'platform_setting', id: key },
          outcome: 'success',
          details: { setting: key, deleted: false, changed_fields: fields, ...spec.details(value) },
        },
        tx,
      )
      return { changed: true, fields }
    },
    { name: 'settings.put' },
  )
}

/** Remove the row (the platform then uses its default, RUNNER_IMAGE for `runner_image`). False when there was none. */
export async function deleteSetting(db: Db, key: PlatformSettingKey, o: SettingWriteOptions): Promise<boolean> {
  return db.system(
    'settings.write',
    async (tx: Tx) => {
      await tx.named('settings.lock')`select pg_advisory_xact_lock(hashtextextended(${`platform_setting:${key}`}, 0))`
      const before = await readRow(tx, key, true)
      if (!before) return false
      await tx.named('settings.delete')`delete from platform_settings where key = ${key}`
      await o.audit.record(
        {
          action: 'platform.setting_changed',
          orgId: null,
          actor: { type: 'operator', id: o.actor },
          target: { type: 'platform_setting', id: key },
          outcome: 'success',
          details: { setting: key, deleted: true, changed_fields: changedFields(before.value, null) },
        },
        tx,
      )
      return true
    },
    { name: 'settings.delete' },
  )
}
