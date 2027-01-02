/**
 * A person's own notifications and preferences (PLT-12 step 11), always through `Db.withUser`: the `user_own`
 * policies show only their rows, and every read joins `memberships`, so leaving an organisation hides its
 * notifications (they come back if the person rejoins before the 90-day retention). A guest of an organisation (SGN-2)
 * sees those about the documents given to them now. One about a project of Studio is there only while the project is not shut to the person (ORG-1),
 * and so is one about a project of Specs (QAL-2): who changed the team has no list of things that they cannot open. A document that is shared with
 * the person by itself they can open, whatever the project is to them.
 */
import type { Db, Tx } from '@nexgile/db'
import { isMoment } from '../http/moments.ts'
import { isNotificationType, NOTIFICATION_TYPES, notificationTypeSpec, type NotificationChannel, type NotificationType } from './catalogue.ts'
import { namesOf } from './names.ts'
import { NOTIFICATIONS_CHANNEL, NOTIFICATIONS_READ } from './notify.ts'
import type { PushQueue } from './push/queue.ts'
import { channelDefault, fixedForPerson, ownPreferences, type PreferenceRow, uuidArray, writePreferences } from './preferences.ts'

export const UNREAD_COUNT_CAP = 1000

export interface NotificationItem {
  id: string
  orgId: string
  type: string
  createdAt: Date
  readAt: Date | null
  actor: { id: string; displayName: string | null } | null
  resource: { type: string; id: string } | null
  payload: Record<string, unknown>
  /** What the thing is called now, and the words of the comment that it is about (names.ts). */
  name?: string
  comment?: string
}

interface Row {
  id: string
  org_id: string
  type: string
  created_at: Date
  read_at: Date | null
  actor_id: string | null
  actor_name: string | null
  resource_type: string | null
  resource_id: string | null
  payload: Record<string, unknown>
}

const item = (r: Row): NotificationItem => ({
  id: r.id,
  orgId: r.org_id,
  type: r.type,
  createdAt: r.created_at,
  readAt: r.read_at,
  actor: r.actor_id ? { id: r.actor_id, displayName: r.actor_name } : null,
  resource: r.resource_type && r.resource_id ? { type: r.resource_type, id: r.resource_id } : null,
  payload: r.payload,
})

/** An item as the list and the stream send it. */
export const itemJson = (i: NotificationItem) => ({
  id: i.id,
  orgId: i.orgId,
  type: i.type,
  createdAt: i.createdAt.toISOString(),
  readAt: i.readAt ? i.readAt.toISOString() : null,
  actor: i.actor,
  resource: i.resource,
  payload: i.payload,
  ...(i.name === undefined ? {} : { name: i.name }),
  ...(i.comment === undefined ? {} : { comment: i.comment }),
})

/** The page after (`createdAt`, `id`); newest first. */
export interface ListCursor {
  createdAt: Date
  id: string
}

export function encodeListCursor(c: ListCursor): string {
  return Buffer.from(`${c.createdAt.toISOString()}|${c.id}`).toString('base64url')
}

export function decodeListCursor(cursor: string | undefined): ListCursor | null {
  if (!cursor) return null
  const raw = Buffer.from(cursor, 'base64url').toString('utf8')
  const [at, id] = raw.split('|')
  if (!isMoment(at) || !id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return null
  return { createdAt: new Date(at), id }
}

/** The types that only somebody gets who may open the project they are about. The others are for people without a role on it too: whoever is asked, or stands in for somebody. */
const OF_A_PROJECT = (Object.keys(NOTIFICATION_TYPES) as NotificationType[]).filter((type) => /^(specs|guest)\./.test(type) && notificationTypeSpec(type).resource !== undefined)

/** The notifications `n` of organisations the person belongs to now, without those of a project that is shut to them (but for a document shared with them), about a document they see as a guest, or of a project they have a role on as one (SGN-10). */
const theirs = (tx: Tx, userId: string) => tx.fragment`(
  (exists (select 1 from memberships m where m.org_id = n.org_id and m.user_id = ${userId})
    and case
      when n.type like 'studio.%' then not studio_project_shut_to(n.org_id, n.payload ->> 'projectId', ${userId})
      when n.type = any(array(select jsonb_array_elements_text(${OF_A_PROJECT}::jsonb)))
        then coalesce(n.payload ->> 'projectId', n.org_id::text || '/' || (n.payload ->> 'projectKey'), '') <> all (array(select spec_projects_shut_to(${userId})))
          or (n.resource_type in ('spec_document', 'spec_document_shared') and (n.org_id, n.resource_id) in (select s.org_id, s.document_id::text from spec_documents_shared_with(${userId}) s))
      else true end)
  or (n.resource_type = 'spec_document' and exists (select 1 from guest_own_documents() g where g.org_id = n.org_id and g.document_id::text = n.resource_id))
  or exists (select 1 from guest_role_projects() g where g.org_id = n.org_id and g.project_id::text = n.payload ->> 'projectId')
  or (n.resource_type = 'spec_document' and guest_role_document(n.org_id, n.resource_id)))`

/** Without what belongs to `hidden`. */
const shown = (tx: Tx, hidden: readonly string[] = []) => tx.fragment`coalesce(n.org_id <> all (${uuidArray(hidden)}::uuid[]), true)`

export class Inbox {
  constructor(
    private readonly db: Db,
    /** EVR-1: what the person reads here goes away on their phone. */
    private readonly push?: Pick<PushQueue, 'read'>,
  ) {}

  /** The items with the names of what they are about, read now with the person's rights. */
  private async named(userId: string, items: NotificationItem[]): Promise<NotificationItem[]> {
    const names = await namesOf(this.db, userId, items)
    return names.size === 0 ? items : items.map((i) => ({ ...i, ...names.get(i.id) }))
  }

  /** `hidden`, here and below: organisations that the person cannot reach from where they are (CTL-4). */
  async list(userId: string, opts: { orgId?: string; unreadOnly?: boolean; limit: number; cursor?: ListCursor | null; hidden?: readonly string[] }): Promise<{ items: NotificationItem[]; nextCursor: ListCursor | null }> {
    const page = await this.db.withUser(
      userId,
      async (tx) => {
        const c = opts.cursor ?? null
        const rows = await tx.named('notifications.list')<Row>`
          select n.id, n.org_id, n.type, n.created_at, n.read_at, n.actor_id, n.actor_name, n.resource_type, n.resource_id, n.payload
          from notifications n
          where n.user_id = ${userId} and n.archived_at is null
            and ${theirs(tx, userId)}
            and ${shown(tx, opts.hidden)}
            and (${opts.orgId ?? null}::uuid is null or n.org_id = ${opts.orgId ?? null}::uuid)
            and (${opts.unreadOnly === true} = false or n.read_at is null)
            and (${c?.createdAt ?? null}::timestamptz is null or (n.created_at, n.id) < (${c?.createdAt ?? null}::timestamptz, ${c?.id ?? null}::uuid))
          order by n.created_at desc, n.id desc
          limit ${opts.limit + 1}`
        const page = rows.slice(0, opts.limit).map(item)
        const last = page[page.length - 1]
        return { items: page, nextCursor: rows.length > opts.limit && last ? { createdAt: last.createdAt, id: last.id } : null }
      },
      { name: 'notifications.list' },
    )
    return { ...page, items: await this.named(userId, page.items) }
  }

  /**
   * The person's notifications created after `afterId` (ids are UUIDv7, so in time order), oldest first, at most
   * `limit`; with `ids`, only those (the stream re-reads what a NOTIFY named, under the person's own rights).
   */
  async newer(userId: string, opts: { afterId?: string | null; ids?: readonly string[]; limit: number; hidden?: readonly string[] }): Promise<NotificationItem[]> {
    const items = await this.db.withUser(
      userId,
      async (tx) => {
        const rows = await tx.named('notifications.newer')<Row>`
          select n.id, n.org_id, n.type, n.created_at, n.read_at, n.actor_id, n.actor_name, n.resource_type, n.resource_id, n.payload
          from notifications n
          where n.user_id = ${userId} and n.archived_at is null
            and ${theirs(tx, userId)}
            and ${shown(tx, opts.hidden)}
            and (${opts.afterId ?? null}::uuid is null or n.id > ${opts.afterId ?? null}::uuid)
            and (${opts.ids ? uuidArray(opts.ids) : null}::uuid[] is null or n.id = any(${opts.ids ? uuidArray(opts.ids) : null}::uuid[]))
          order by n.id
          limit ${opts.limit}`
        return rows.map(item)
      },
      { name: 'notifications.newer' },
    )
    return this.named(userId, items)
  }

  /** The id of the person's newest notification (archived or not), or null: where a new stream starts. */
  async latestId(userId: string): Promise<string | null> {
    return this.db.withUser(
      userId,
      async (tx) => {
        const rows = await tx.named('notifications.latest')<{ id: string }>`select id from notifications where user_id = ${userId} order by id desc limit 1`
        return rows[0]?.id ?? null
      },
      { name: 'notifications.latest' },
    )
  }

  /** At most UNREAD_COUNT_CAP. */
  async unreadCount(userId: string, orgId?: string, hidden?: readonly string[]): Promise<number> {
    return this.db.withUser(
      userId,
      async (tx) => {
        const rows = await tx.named('notifications.unread_count')<{ n: number }>`
          select count(*)::int as n from (
            select 1 from notifications n
            where n.user_id = ${userId} and n.archived_at is null and n.read_at is null
              and ${theirs(tx, userId)}
              and ${shown(tx, hidden)}
              and (${orgId ?? null}::uuid is null or n.org_id = ${orgId ?? null}::uuid)
            limit ${UNREAD_COUNT_CAP}) capped`
        return rows[0]?.n ?? 0
      },
      { name: 'notifications.unread_count' },
    )
  }

  /** The person's other devices show the new count at once (stream.ts); PostgreSQL delivers it when `tx` commits. A message that says it on a phone goes away (EVR-1). */
  private async tellRead(tx: Tx, userId: string, ids: readonly string[]): Promise<void> {
    await this.push?.read(tx, ids)
    await tx.named('notifications.pg_notify_read')`select pg_notify(${NOTIFICATIONS_CHANNEL}, ${`${userId}:${NOTIFICATIONS_READ}`})`
  }

  /** Marks the given ids, or every unread one (of one organisation); returns how many changed. */
  async markRead(userId: string, sel: { ids?: string[]; all?: boolean; orgId?: string }, at: Date, hidden?: readonly string[]): Promise<number> {
    return this.db.withUser(
      userId,
      async (tx) => {
        if (sel.ids && sel.ids.length > 0) {
          const rows = await tx.named('notifications.read_ids')<{ id: string }>`
            update notifications n set read_at = ${at} where user_id = ${userId} and read_at is null and id = any(${uuidArray(sel.ids)}::uuid[]) and ${shown(tx, hidden)} returning id`
          if (rows.length > 0) await this.tellRead(tx, userId, rows.map((r) => r.id))
          return rows.length
        }
        if (!sel.all) return 0
        const rows = await tx.named('notifications.read_all')<{ id: string }>`
          update notifications n set read_at = ${at}
          where user_id = ${userId} and read_at is null and archived_at is null and ${shown(tx, hidden)} and (${sel.orgId ?? null}::uuid is null or org_id = ${sel.orgId ?? null}::uuid)
          returning id`
        if (rows.length > 0) await this.tellRead(tx, userId, rows.map((r) => r.id))
        return rows.length
      },
      { name: 'notifications.read' },
    )
  }

  /** False when the person has no such notification (another person's id is the same as none). */
  async archive(userId: string, id: string, at: Date, hidden?: readonly string[]): Promise<boolean> {
    return this.db.withUser(
      userId,
      async (tx) => {
        const rows = await tx.named('notifications.archive')<{ id: string }>`
          update notifications n set archived_at = coalesce(archived_at, ${at}), read_at = coalesce(read_at, ${at})
          where user_id = ${userId} and id = ${id}
            and ${theirs(tx, userId)}
            and ${shown(tx, hidden)}
          returning id`
        if (rows.length > 0) await this.tellRead(tx, userId, rows.map((r) => r.id))
        return rows.length > 0
      },
      { name: 'notifications.archive' },
    )
  }

  async preferences(userId: string): Promise<PreferenceRow[]> {
    return this.db.withUser(userId, (tx) => ownPreferences(tx, userId), { name: 'notifications.preferences_get' })
  }

  /** What the organisations of this person have fixed for everybody in them. */
  fixed(userId: string): ReturnType<typeof fixedForPerson> {
    return this.db.withUser(userId, (tx) => fixedForPerson(tx, userId), { name: 'notifications.fixed_ways' })
  }

  /**
   * Sets the given switches (upsert); returns the rows that changed. The caller has checked every type and channel
   * (`checkPreferenceItems`). The switches for every organisation are written through `withUser`; those of one
   * organisation in that organisation's transaction (`withOrg`, after a membership check), so `onChanged` (the audit
   * row) commits with them. An organisation the person is not a member (or a guest) of changes nothing anywhere.
   */
  async setPreferences(
    userId: string,
    items: ReadonlyArray<{ orgId: string | null; type: string; channel: NotificationChannel; enabled: boolean }>,
    at: Date,
    onChanged?: (tx: Tx, orgId: string | null, changed: PreferenceRow[]) => Promise<void>,
  ): Promise<{ changed: PreferenceRow[]; notMember: string[] }> {
    const groups = new Map<string | null, typeof items>()
    for (const i of items) groups.set(i.orgId, [...(groups.get(i.orgId) ?? []), i])
    const orgIds = [...groups.keys()].filter((o): o is string => o !== null)
    const memberOf = orgIds.length
      ? await this.db.withUser(
          userId,
          async (tx) =>
            new Set(
              (await tx.named('notifications.pref_members')<{ org_id: string }>`
                select org_id from memberships where user_id = ${userId} and org_id = any(${uuidArray(orgIds)}::uuid[])
                union select org_id from guest_orgs() where org_id = any(${uuidArray(orgIds)}::uuid[])`).map((r) => r.org_id),
            ),
          { name: 'notifications.pref_members' },
        )
      : new Set<string>()
    const notMember = orgIds.filter((o) => !memberOf.has(o))
    if (notMember.length > 0) return { changed: [], notMember }

    const write = async (tx: Tx, orgId: string | null, group: typeof items): Promise<PreferenceRow[]> => {
      const changed = await writePreferences(tx, userId, orgId, group, at)
      if (changed.length > 0 && onChanged) await onChanged(tx, orgId, changed)
      return changed
    }

    const changed: PreferenceRow[] = []
    for (const [orgId, group] of groups) {
      if (orgId === null) changed.push(...(await this.db.withUser(userId, (tx) => write(tx, null, group), { name: 'notifications.preferences_put' })))
      else {
        const done = await this.db.withOrg(
          orgId,
          async (tx) => {
            const member = await tx.named('notifications.pref_member')`select 1 from memberships where org_id = ${orgId} and user_id = ${userId} union all select 1 from guest_stay(${userId}::uuid)`
            return member.length > 0 ? write(tx, orgId, group) : null
          },
          { userId, name: 'notifications.preferences_put' },
        )
        if (done === null) return { changed, notMember: [orgId] }
        changed.push(...done)
      }
    }
    return { changed, notMember: [] }
  }

  /**
   * "Reset to my default" (WEB-15): removes the person's switches of one organisation, so that organisation follows
   * their switches for every organisation again (then the catalogue's default). `onChanged` gets each removed switch
   * with the value it has now, in the organisation's transaction (the audit row). Null when the person is not a
   * member, which changes nothing.
   */
  async resetPreferences(
    userId: string,
    orgId: string,
    onChanged?: (tx: Tx, orgId: string, changed: PreferenceRow[]) => Promise<void>,
  ): Promise<PreferenceRow[] | null> {
    return this.db.withOrg(
      orgId,
      async (tx) => {
        const member = await tx.named('notifications.pref_member')`select 1 from memberships where org_id = ${orgId} and user_id = ${userId} union all select 1 from guest_stay(${userId}::uuid)`
        if (member.length === 0) return null
        const removed = await tx.named('notifications.pref_reset')<{ type: string; channel: NotificationChannel }>`
          delete from notification_preferences where user_id = ${userId} and org_id = ${orgId}
          returning type, channel`
        if (removed.length === 0) return []
        const global = await tx.named('notifications.pref_global')<{ type: string; channel: NotificationChannel; enabled: boolean }>`
          select type, channel, enabled from notification_preferences where user_id = ${userId} and org_id is null`
        const now: PreferenceRow[] = removed
          .filter((r) => isNotificationType(r.type))
          .sort((a, b) => a.type.localeCompare(b.type) || a.channel.localeCompare(b.channel))
          .map((r) => {
            const spec = notificationTypeSpec(r.type as NotificationType)
            const everywhere = global.find((g) => g.type === r.type && g.channel === r.channel)
            const enabled = r.channel === 'email' && spec.mandatory ? true : everywhere ? everywhere.enabled : channelDefault(spec, r.channel)
            return { userId, orgId, type: r.type, channel: r.channel, enabled }
          })
        if (now.length > 0 && onChanged) await onChanged(tx, orgId, now)
        return now
      },
      { userId, name: 'notifications.preferences_reset' },
    )
  }
}

/** Problems of a preferences update: unknown types, and email off for a mandatory type. Empty when it is fine. */
export function checkPreferenceItems(items: ReadonlyArray<{ type: string; channel: NotificationChannel; enabled: boolean }>): Array<{ path: string; message: string }> {
  const problems: Array<{ path: string; message: string }> = []
  items.forEach((i, n) => {
    if (!isNotificationType(i.type)) problems.push({ path: `body.items.${n}.type`, message: `Unknown notification type "${i.type.slice(0, 80)}".` })
    else if (i.channel === 'email' && !i.enabled && notificationTypeSpec(i.type).mandatory) {
      problems.push({ path: `body.items.${n}.enabled`, message: `Email for ${i.type} cannot be turned off.` })
    } else if (i.channel === 'push' && !notificationTypeSpec(i.type).push) {
      problems.push({ path: `body.items.${n}.channel`, message: `${i.type} is never a message on a phone.` })
    }
  })
  return problems
}
