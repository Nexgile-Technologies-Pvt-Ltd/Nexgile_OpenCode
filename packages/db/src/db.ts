/**
 * The data access interfaces. Every tenant query runs inside `withOrg`, which sets `app.org_id` for the transaction
 * so row-level security only shows that organisation's rows. Cross-organisation access exists only as `system()`
 * with a named task, listed with its reason in apps/platform-api/src/SYSTEM_DB_USES.md.
 */
import type { WhyReplaced } from './pool.ts'
import type { FragmentTag, SqlTag } from './sql-tag.ts'

export interface Tx {
  /** Tagged template; every interpolated value is a bound parameter. Named after the transaction. */
  sql: SqlTag
  /** The same transaction with another query name (for the query duration metric and the slow query log). */
  named(name: string): SqlTag
  /** A tagged template that is not run, to interpolate into a query of this transaction (`createFragmentTag`). */
  fragment: FragmentTag
}

/**
 * Whose files a transaction sees among the copies of a document system (SRC-6, the policy `source_readers`): a person's
 * (who may open them there), `nobody`'s, or every one, for the platform's own work on them. A file that everybody in its
 * place may read is seen by all three.
 */
export type FileReader = { userId: string } | 'nobody' | 'platform'

/**
 * The model that gets what a transaction reads (SRC-15, the policy `kept_from_model`): the id of the organisation's AI connection
 * it answers on, `nexgile` for Nexgile's own model, or `unknown` for the model behind a program of somebody else.
 */
export type ModelReader = string
export const NEXGILE_MODEL: ModelReader = 'nexgile'
export const UNKNOWN_MODEL: ModelReader = 'unknown'

/**
 * Whose private areas a transaction sees (KNW-3): the person's own, `nobody`'s, or everyone's, for the platform's own work on them.
 * What an agent gets, and what a service token or a guest asks for, never has one, but for an agent that answers the person
 * alone (`withPrivateArea`).
 */
export type PrivateAreas = { userId: string } | 'nobody' | 'platform'

export interface OrgTx extends Tx {
  readonly orgId: string
  /** The guest this transaction reads as (`withGuest`); absent in an organisation's own transaction. */
  readonly guestUserId?: string
  /** Whose files this transaction sees now. */
  readonly fileReader: FileReader
  /**
   * Runs `fn` seeing another reader's files, then the ones of before again. A transaction for which `nobody` was named, and
   * what runs inside `readFilesAs('nobody')`, sees no person's files, whichever person is named. One after the other: a query that runs beside
   * `fn` in the same transaction sees the same files as `fn`. `platform` is for work on files whose names, texts and
   * numbers reach nobody (the list in `scripts/__tests__/knowledge-file-readers.test.ts`).
   */
  readFilesAs<T>(reader: FileReader, fn: () => Promise<T>): Promise<T>
  /** For which model this transaction reads now; null: for a person, or for work of the platform that sends no model anything. */
  readonly model: ModelReader | null
  /**
   * Runs `fn` seeing the knowledge files that this model may get, then those of before again. One after the other, as
   * `readFilesAs`. With null `fn` sees what the person sees: only to say how much a model does not get, never what.
   */
  readForModel<T>(model: ModelReader | null, fn: () => Promise<T>): Promise<T>
  /**
   * Whose private areas this transaction sees now (KNW-3, the policy `private_area`, docs/specs/private-area.md): a person's own,
   * `nobody`'s, or everyone's. It follows `fileReader` when that changes to a person or to `nobody`.
   */
  readonly privateAreas: PrivateAreas
  /**
   * Runs `fn` seeing the private areas of everybody, then those of before again: for the platform's own work on them, of which
   * nothing reaches anybody (the list in `scripts/__tests__/private-area-readers.test.ts`).
   */
  openPrivateAreas<T>(fn: () => Promise<T>): Promise<T>
  /** TRC-9: the knowledge files that a model does not get from this transaction because a person left them out (`withoutFiles`). */
  readonly leftOut: readonly string[]
  /**
   * SGN-7: the person this transaction reads for, where the code is made for people who have a role on a part of a project only.
   * Without it such a person has no role on the project (`OrgTxOptions.areas`, `asReader`).
   */
  readonly areasOf?: string
}

/** Cross-organisation tasks. Extended only by code review, with a line in SYSTEM_DB_USES.md (step 6 of PLT-02). */
export const SYSTEM_TASKS = ['webhook.route', 'runner.reconcile', 'jobs.claim', 'retention.sweep', 'identity.lookup', 'invitations.lookup', 'company.lookup', 'migrations', 'idempotency', 'audit.seal', 'audit.verify', 'audit.anchor', 'audit.retention', 'audit.count', 'audit.prove', 'keys.signing', 'keys.master', 'git.installation.attach', 'git.sync', 'settings.write', 'runner.auth', 'environments', 'storage.demo', 'flags', 'beta', 'legal.subprocessor_list', 'backups.snapshots', 'storage.sweep', 'storage.usage', 'storage.purge', 'email.send', 'usage.meter', 'plans', 'runners.capacity', 'auth.api_token_lookup', 'api_tokens.sweep', 'api_tokens.dev_script', 'suspension', 'abuse.detect', 'abuse.list', 'billing.webhook', 'billing.sweep', 'file_transfers.sweep', 'chat_moves.sweep', 'cowork_chat.due', 'cowork.waiting', 'previews.door', 'previews.sweep', 'publications.door', 'publications.sweep', 'computers.line', 'computers.sweep', 'shared_chats.sweep', 'source_sign_in.lookup', 'source_sign_ins.sweep', 'notifications.dev_script', 'sso.domains', 'sso.routing', 'sso.sessions', 'sso.cleanup', 'sso.saml_replay', 'sso.certificates', 'endings.due', 'privacy.deletion', 'privacy.retention', 'oauth.clients', 'oauth.verify', 'launch.status', 'specs.work_items.count', 'specs.pr_sync.reconcile', 'specs.work_items.seed', 'knowledge.chunks.count', 'knowledge.rollback', 'knowledge.reconvert', 'knowledge.sync', 'specs.collab.copies', 'specs.search.verify', 'specs.search.count', 'specs.search.reindex', 'specs.document_facts', 'search.languages', 'specs.skills.seed', 'specs.sources.from_notes', 'specs.approvals.remind', 'specs.theme_cases.due', 'specs.theme_answers.due', 'specs.new_code', 'specs.standards.sweep', 'db.server_stats', 'knowledge.personal_data', 'knowledge.embed', 'specs.open_points.due', 'specs.closing.due', 'specs.retirement.due', 'specs.rule_checks', 'specs.source_questions', 'specs.urgent_fixes', 'specs.code_owners', 'specs.comments.kinds_from_labels', 'specs.project_requests', 'guests.lookup', 'guests.expire', 'knowledge.recognise_due', 'knowledge.transcribe_due', 'trackers.due', 'trackers.send_due', 'trackers.levels_due', 'specs.figma_due', 'specs.publications_due', 'knowledge.compare', 'knowledge.states', 'knowledge.validity', 'knowledge.source_changed', 'knowledge.removals', 'specs.controls', 'knowledge.readers', 'knowledge.connections', 'relay', 'own_machines', 'studio.runtimes', 'specs.question_sets', 'studio.git', 'studio.given', 'drift.differences', 'studio.registry', 'studio.skill_sources', 'studio.all_runtimes', 'specs.release_criteria', 'studio.trials', 'studio.hosted', 'studio.improve', 'specs.old_systems', 'connection_tries', 'git.person_accounts', 'git.repository_rights', 'git.signing', 'push.keys', 'push.devices', 'security.findings', 'security.searches', 'wiki.due', 'data.due', 'rule_reasons.follow', 'review.look_sweep', 'address_lists', 'address_lists.way_back', 'installation', 'installation.look', 'address_lists.sweep', 'org_plugins.due', 'review.approval_sweep', 'code_index.hosted', 'benefit.due', 'company_sources.due', 'company_map.match_due', 'company_map.draft_due', 'company_map.tell', 'company_map.notes_due', 'company_map.watch_due', 'customer_keys.watch', 'company_map.measure_due', 'company_map.wrong_due', 'company_map.home_due', 'specs.map_reads_due', 'company_map.number_due'] as const
export type SystemTask = (typeof SYSTEM_TASKS)[number]

/** A LISTEN/NOTIFY channel; each user names its own (PLT-12, SPC-02). */
export type NotifyChannel = string
export const NOTIFY_CHANNEL = /^[a-z][a-z0-9_]{0,62}$/

export interface TxOptions {
  /** Query name for metrics and the slow query log (default `tx`). Never SQL text. */
  name?: string
  /**
   * For work that asks another system while it holds a lock: how long the database may hear nothing in the meantime. Without it the
   * server ends a transaction that is silent for a minute, and gives its locks to the next one (let-go.ts).
   */
  silentMs?: number
}

export interface SystemTxOptions extends TxOptions {
  /**
   * `fn` asks one question, and a second one is refused. It goes to the database alone, in place of the four that begin a transaction, set it
   * up, ask and end it. For what each request asks, and only where none of the settings of a transaction counts: not for a table whose rows
   * depend on who reads (files, private areas). When the answer is lost nobody knows whether a change was made.
   */
  isOneQuestion?: boolean
}

export interface OrgTxOptions extends TxOptions {
  /** Sets `app.user_id`: the person the transaction is for; left out for a job of the platform. */
  userId?: string
  /**
   * A service token acts, not the person `userId` who made it: `app.service_token` is set, and what is for named people
   * alone is hidden, whoever made the token (SCP-2, migration 0257_contract_scope.sql).
   */
  isServiceToken?: boolean
  /** Whose files it sees (SRC-6); without it those of `userId`. */
  files?: FileReader
  /**
   * Whose private areas it sees (KNW-3), where that is not what follows from the rest: a person's own, with `files` for the platform
   * everyone's (a job on the files of all), else none. `platform`: work of the platform on the pages of all (the list in
   * `scripts/__tests__/private-area-readers.test.ts`). `nobody`: for what is made for others too.
   */
  privateAreas?: 'nobody' | 'platform'
  /** With `userId`: what runs is made for people who have a role on a part of a project only (`OrgTx.areasOf`). */
  areas?: boolean
}

export interface ListenOptions {
  /** Called on every (re)subscription. Notifications are hints: re-read the database here after a reconnect. */
  onListen?(): void
}

export interface Db {
  /**
   * Runs fn in a transaction with `app.org_id` set; every tenant query goes through this. `files`: whose files it sees
   * (`FileReader`); without it those of `userId`, and `nobody`'s without that.
   */
  withOrg<T>(orgId: string, fn: (tx: OrgTx) => Promise<T>, opts?: OrgTxOptions): Promise<T>
  /**
   * Runs fn as a guest of an organisation (SGN-2, docs/adr/0025-guests.md): `app.guest_org_id` and `app.guest_user_id`
   * are set and `app.org_id` is not, so row-level security shows the documents given to that guest and what belongs to
   * them, and nothing else of any table. It reads only: no policy lets a guest write.
   */
  withGuest<T>(orgId: string, userId: string, fn: (tx: OrgTx) => Promise<T>, opts?: TxOptions): Promise<T>
  /** Runs fn with only `app.user_id` set: queries across a person's own organisations (memberships, sessions). */
  withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>, opts?: TxOptions): Promise<T>
  /** Cross-organisation access for named system tasks only (webhook routing, reconciler, retention). */
  system<T>(task: SystemTask, fn: (tx: Tx) => Promise<T>, opts?: SystemTxOptions): Promise<T>
  /** `pg_notify`; inside a transaction use `tx.sql\`select pg_notify(...)\`` so it is sent only on commit. */
  notify(channel: NotifyChannel, payload: string): Promise<void>
  listen(channel: NotifyChannel, onPayload: (payload: string) => void, opts?: ListenOptions): Promise<{ unlisten(): Promise<void> }>
  /** One question on a connection of its own, for the readiness check. */
  ping(): Promise<void>
  close(): Promise<void>
}

/** Hooks the service connects to its metrics and logger; the package itself logs nothing. */
export interface DbObserver {
  onQuery?(name: string, durationMs: number, failed: boolean): void
  onSystemAccess?(task: SystemTask): void
  onPool?(pool: 'app' | 'system', inUse: number, waiting: number): void
  /** The database was silent for too long on one of its connections, or takes no changes any more, so the pool got new ones. */
  onPoolReplaced?(pool: 'app' | 'system' | 'ping' | 'listen', why: WhyReplaced): void
  /** A statement with a kept plan took far too long, so for a while the statements of Specs are planned anew (kept-plans.ts). */
  onPlansAnew?(name: string, durationMs: number): void
  /** One statement was late with its kept plan and is much faster when it is planned for its values, so that is what it gets from here on. */
  onPlanAnew?(name: string, keptMs: number, anewMs: number): void
}
