/**
 * The world of the tests of commands in comments (DOR-9): the made-up hosts of the review's tests, whose signed webhooks go through the real routes, and the
 * made-up runner of the threads from outside. People write on the hosts (`ask`), and `answerTo` is what stands under their comment afterwards.
 */
import { threadsWorld, type ThreadsWorld } from '../../../../test/helpers/threads-world.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { FIX_COMMAND_JOB } from '../../../review/fix-command.ts'
import { FIX_SHOW_JOB } from '../../../review/store.ts'
import { HostReviewWorld, OTTO, type ReviewHostDriver, type Writer } from '../../../review/__tests__/host-review-world.ts'
import { WORK_JOB } from '../../threads/service.ts'
import { commandsEnv, commandsOn, registerCommandJobs, subscribeCommandDeliveries, watchCommandThreads } from '../index.ts'
import type { CommandsEnv } from '../job.ts'
import { COMMAND_JOB, OVER_JOB, SHOW_JOB } from '../store.ts'

/** One who may write there and is nobody in Nexgile, and one who may only read there. */
export const LEA: Writer = { id: '7002', name: 'octo-lea' }
export const RON: Writer = { id: '7003', name: 'octo-ron' }
export { OTTO }

export interface CommandNow {
  id: string
  command: string
  place: string
  threadId: string | null
  answerId: number | null
}

export class CommandsWorld extends HostReviewWorld {
  threads!: ThreadsWorld
  commands!: CommandsEnv
  private stops: Array<() => void> = []

  protected override async depsOf(): Promise<AppDeps> {
    const deps = await super.depsOf()
    this.deps = deps
    return deps
  }
  deps!: AppDeps

  override async start(tag: string): Promise<this> {
    await super.start(tag)
    this.threads = await threadsWorld(`${tag}-t`, { w: this.w, c: this.c })
    const env = commandsEnv(this.deps)
    this.commands = {
      ...env, now: this.now, logger: this.log.logger, review: this.env, enabled: (orgId) => commandsOn(this.w.deps, orgId), commitsAs: async () => this.commitsAs,
      // Azure DevOps, and Bitbucket Cloud without an administrator's token, answer only the person: `test/person-may-push.integration.ts` has the real question
      rights: { ...env.rights, review: this.env, mayPersonPush: async (who) => (this.signedIn.has(who.userId) ? this.pushers.get(this.signedIn.get(who.userId)!) === true : { needs: 'not_linked' as const }) },
    }
    registerCommandJobs(this.registry, () => this.commands)
    this.stops = [subscribeCommandDeliveries(this.w.deps.git.bus, () => this.commands), watchCommandThreads()]
    await this.flag('cloud.comment_commands', true)
    await this.flag('cloud.start_outside', true)
    return this
  }

  override async close(): Promise<string[]> {
    for (const stop of this.stops) stop()
    await this.threads?.close()
    return super.close()
  }

  /** Whose account of the hosts gives Nexgile their own access there: the person, and the number of the account. */
  readonly signedIn = new Map<string, string>()

  /** Whose name commits carry in the organisation (PRQ-6). */
  commitsAs: 'bot' | 'bot_with_person' | 'person' = 'person'

  /** Says that an account of the host is a person's; null: nobody's any more. */
  async link(h: ReviewHostDriver, who: Person | null, account: Writer = OTTO): Promise<void> {
    const { admin } = this.w.t
    const id = h.accountOf(account)
    for (const [person, of] of this.signedIn) if (of === account.id) this.signedIn.delete(person)
    if (h.product === 'github') {
      await admin`delete from user_git_identities where host_user_id = ${Number(id)}`
      if (who) await admin`insert into user_git_identities (user_id, provider, host_user_id, login) values (${who.userId}, 'github', ${Number(id)}, ${account.name}) on conflict (user_id, provider) do update set host_user_id = excluded.host_user_id, login = excluded.login`
    } else {
      await admin`delete from person_git_accounts where org_id = ${this.A} and (host_user_id = ${id} or user_id = ${who?.userId ?? null})`
      if (who) await admin`
        insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, linked_at, updated_at)
        select c.org_id, gen_random_uuid(), ${who.userId}, i.provider, rtrim(c.base_url, '/'), ${id}, ${account.name}, ${account.name}, ${`${account.name}@octo.test`}, 'identity', now(), now()
        from git_token_credentials c join git_installations i on i.id = c.installation_id where c.installation_id = ${h.installationId}`
    }
    if (who) this.signedIn.set(who.userId, account.id)
  }

  /** Everything that is due: the events, the commands, the reviews, and with `start` the threads at the runner. */
  async all(o: { start?: boolean } = {}): Promise<Error[]> {
    const errors: Error[] = []
    for (let quiet = 0; quiet < 2; ) {
      let ran = 0
      errors.push(...(await this.settle()))
      for (const kind of [COMMAND_JOB, OVER_JOB, SHOW_JOB, FIX_COMMAND_JOB, FIX_SHOW_JOB]) {
        const done = await this.run(kind)
        ran += done.length
        errors.push(...done.filter((e): e is Error => e !== null))
      }
      if (o.start !== false) {
        const done = await this.threads.jobs(WORK_JOB)
        ran += done.length
        errors.push(...done.filter((e): e is Error => e !== null))
      }
      quiet = ran === 0 ? quiet + 1 : 0
    }
    return errors
  }

  /** A person writes, and everything happens that comes of it. The number of their comment. */
  async ask(h: ReviewHostDriver, n: number, body: string, o: Parameters<ReviewHostDriver['write']>[2] = {}): Promise<number> {
    this.tick()
    const id = await h.write(n, body, o)
    const errors = await this.all()
    if (errors.length > 0) throw errors[0]!
    return id
  }
  /** Our answers after a comment, without what is hidden in them. */
  answers(h: ReviewHostDriver, n: number, comment: number): string[] {
    return h.after(n, comment).filter((c) => c.body.includes(`:${comment}`)).map((c) => c.body)
  }
  answerTo(h: ReviewHostDriver, n: number, comment: number): string {
    const all = this.answers(h, n, comment)
    if (all.length !== 1) throw new Error(`${all.length} answers to ${comment}: ${JSON.stringify(h.after(n, comment))}`)
    return all[0]!
  }

  async command(h: ReviewHostDriver, n: number, comment: number): Promise<CommandNow | null> {
    const rows = (await this.w.t.admin`select id, command, place, thread_id as "threadId", answer_id::float8 as "answerId" from comment_commands where repository_id = ${h.repositoryId} and pr_number = ${n} and comment_id = ${comment}`) as unknown as CommandNow[]
    return rows[0] ?? null
  }
  async threadOf(h: ReviewHostDriver, n: number, comment: number): Promise<string> {
    const { threadId } = (await this.command(h, n, comment)) ?? {}
    if (!threadId) throw new Error(`comment ${comment} started no thread`)
    return threadId
  }
  /** How many threads there are in the organisation. */
  async count(): Promise<number> {
    return Number(((await this.w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${this.A}`)[0] as { n: number }).n)
  }
  /** After the tests of one repository: its threads end, and its workspaces are gone. */
  override async leave(h: ReviewHostDriver): Promise<void> {
    await this.w.t.admin`update cowork_threads set state = 'stopped', waits_for = null, ended_at = now() where org_id = ${this.A} and state not in ('finished', 'failed', 'stopped')`
    await super.leave(h)
  }
}
