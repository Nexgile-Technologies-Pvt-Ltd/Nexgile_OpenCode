/**
 * The clockwork of the inbox: reminders, stand-ins, last ends, people who come and go or are away, the signals that a run has not heard yet, and the
 * emails.
 *
 * Everything it does is written in the rows, and each row is held while it is changed. So it does not matter how many programs run it, or
 * whether one stops in the middle: the next round goes on. It does nothing that a decision depends on. A person who answers after the last
 * end is too late, also when no round has been there yet.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { areasWithRolesOver, deleteOldNotices, endAbsencesOver, getApproval, getQuestion, listAreas, listDue, listOutsideDue, listSignalsDue, rolesMarks, type InboxKind } from '../store/index.ts'
import { type WhereWaits, whereWaits } from '../waiting/index.ts'
import { passOnIfAway, stepApproval, stepQuestion } from './change.ts'
import { type GoesOn, lookAtRoles, type RolesSeen } from './changed-roles.ts'
import type { PeopleDeps } from './deps.ts'
import { sendAgain, sendNext, type OutboxOptions } from './mail/outbox.ts'
import { sendNextOutside } from './outside/outbox.ts'
import { hold, stepOutside } from './outside/steps.ts'
import { takeRolesOver } from './roles-over.ts'
import { tellRun } from './signals.ts'

const DAY = 24 * 3_600_000
const PAGE = 100
/** Between two rounds. An email "at once" is an email after this time. */
const PAUSE_MS = 10_000
const KEEP_NOTICES_MS = 30 * DAY
/** With so many failures in a row, the other side does not answer, and the next round tries again. */
const MOST_FAILURES = 3

export interface ClockworkOptions {
  /** Without a mail server nobody gets an email. The inbox shows everything all the same. */
  mail: OutboxOptions | null
  pauseMs?: number
}

export interface Round {
  steps: number
  signals: number
  mails: number
}

/** `nothing`: somebody else did it, or is doing it. */
type Done = 'done' | 'nothing' | 'failed'

export class InboxClockwork {
  private cleanedAt = 0
  private readonly rolesSeen = new Map<string, RolesSeen>()
  private readonly where: WhereWaits
  private readonly whereMails: WhereWaits

  constructor(
    private readonly deps: PeopleDeps & { clock: Pick<Clock, 'now' | 'waitUntil'> },
    private readonly options: ClockworkOptions,
  ) {
    this.where = whereWaits(deps, 'inbox.where', ['inbox', 'answered'])
    this.whereMails = whereWaits(deps, 'inbox.where_mails', ['emails'])
  }

  /**
   * Works until `signal` is aborted. A round that fails is logged, and the next one begins after the pause. The emails have rounds of their
   * own: a mail server may take a minute for each, and no reminder, no stand-in and no last end waits for it.
   */
  async run(signal: AbortSignal): Promise<void> {
    const again = async (round: () => Promise<unknown>): Promise<void> => {
      while (!signal.aborted) {
        try {
          await round()
        } catch (error) {
          this.failed('people.round_failed', error, {})
        }
        await pause(this.deps.clock, this.options.pauseMs ?? PAUSE_MS, signal).catch(() => {})
      }
    }
    await Promise.all([again(() => this.look(signal, this.where)), this.options.mail !== null && again(() => this.send(signal, this.whereMails))])
  }

  /**
   * Asks the mail server whether it takes emails. Then those go out that it did not take before: a new password would otherwise be of use to them
   * hours later, and never to those that were given up. Rejects when it takes none.
   */
  async hurryMails(signal?: AbortSignal): Promise<void> {
    if (this.options.mail === null) return
    await this.options.mail.mailer.check()
    if (signal?.aborted) return
    for (const { id } of await this.areas()) {
      await sendAgain(this.deps, id).catch((error: unknown) => this.failed('people.mails_failed', error, { area: id }))
    }
  }

  /** Does what is due now in every area, without asking first where there is something, and then sends the emails. */
  async round(signal?: AbortSignal): Promise<Round> {
    return { ...(await this.look(signal)), mails: await this.send(signal) }
  }

  private readonly areas = () => this.deps.store.asAdministrator(tx => listAreas(tx), 'inbox.areas')

  private async look(signal?: AbortSignal, where?: WhereWaits): Promise<Omit<Round, 'mails'>> {
    const done = { steps: 0, signals: 0 }
    const isCleaning = this.deps.clock.now().getTime() - this.cleanedAt > DAY / 24
    const areas = (await this.areas()).map(({ id }) => id)
    const due = new Set(where ? await where.among(areas) : areas)
    // these first: who has lost a role by that is seen in this round
    for (const id of await this.deps.store.asAdministrator((tx) => areasWithRolesOver(tx, this.deps.clock.now()), 'inbox.roles_over')) {
      await takeRolesOver(this.deps, id).catch((error: unknown) => this.failed('people.roles_failed', error, { area: id }))
    }
    // read before anything else of this round: who changes after it is seen in the next one
    const marks = await this.deps.store.asAdministrator((tx) => rolesMarks(tx, this.deps.clock.now()), 'inbox.marks')
    for (const id of areas) {
      if (signal?.aborted) return done
      // What goes wrong in one area does not stop the others
      try {
        if (due.has(id)) {
          const { steps, signals } = await this.lookAt(id, signal)
          done.steps += steps
          done.signals += signals
        }
        const seen = this.rolesSeen.get(id)
        if (!seen?.isSure || seen.mark !== (marks.get(id) ?? '')) {
          const { goesOn, ...now } = await this.deps.store.inArea(id, tx => lookAtRoles(this.deps, tx, seen, this.deps.clock.now()), 'inbox.roles')
          const passed = await this.passOn(id, goesOn, signal)
          done.steps += passed
          // somebody was at one of them in this moment: everything is looked at once more
          this.rolesSeen.set(id, { ...now, isSure: now.isSure && passed === goesOn.length })
        }
        if (isCleaning) {
          await this.deps.store.inArea(id, async tx => {
            await deleteOldNotices(tx, new Date(this.deps.clock.now().getTime() - KEEP_NOTICES_MS))
            // of those who have no role here any more: no look asks for them
            await endAbsencesOver(tx, this.deps.clock.now())
          }, 'notices.clean')
        }
      } catch (error) {
        this.failed('people.area_failed', error, { area: id })
      }
    }
    if (isCleaning) this.cleanedAt = this.deps.clock.now().getTime()
    return done
  }

  private async send(signal?: AbortSignal, where?: WhereWaits): Promise<number> {
    if (this.options.mail === null) return 0
    let sent = 0
    const areas = (await this.areas()).map(({ id }) => id)
    for (const id of where ? await where.among(areas) : areas) sent += await this.mails(id, this.options.mail, signal)
    return sent
  }

  /** What is due now in one area, without the emails. Alone, it is for a program that sets the clock and waits for no round. */
  async lookAt(areaId: string, signal?: AbortSignal): Promise<Pick<Round, 'steps' | 'signals'>> {
    return { steps: await this.steps(areaId, signal), signals: await this.signals(areaId, signal) }
  }

  private async steps(areaId: string, signal?: AbortSignal): Promise<number> {
    const outside = await this.each(areaId, async tx => (await listOutsideDue(tx, this.deps.clock.now(), PAGE)).map(({ kind, outsideId: id }) => ({ kind, id })), 'outside.due', signal, async ({ id }) => {
      return await this.deps.store.inArea(areaId, async (tx): Promise<Done> => {
        const held = await hold(tx, id, 'skip')
        return held !== null && (await stepOutside(this.deps, tx, held, this.deps.clock.now())) ? 'done' : 'nothing'
      }, 'outside.step')
    })
    return outside + await this.each(areaId, tx => listDue(tx, this.deps.clock.now(), PAGE), 'inbox.due', signal, async ({ kind, id }) => {
      return await this.deps.store.inArea(areaId, async (tx): Promise<Done> => {
        // `skip`: somebody decides it at this moment, or another program is at it
        const now = this.deps.clock.now()
        if (kind === 'approval') {
          const row = await getApproval(tx, id, 'skip')
          return row !== null && (await stepApproval(this.deps, tx, row, now)) !== row ? 'done' : 'nothing'
        }
        const row = await getQuestion(tx, { id }, 'skip')
        return row !== null && (await stepQuestion(this.deps, tx, row, now)) !== row ? 'done' : 'nothing'
      }, 'inbox.step')
    })
  }

  /** Those who are asked first are away: the stand-in is asked now. Gives how many of these are done, by this program or by another one. */
  private async passOn(areaId: string, goesOn: GoesOn, signal?: AbortSignal): Promise<number> {
    let done = 0
    for (const { kind, id } of goesOn) {
      if (signal?.aborted) break
      const isDone = await this.deps.store.inArea(areaId, async (tx) => {
        const row = kind === 'approval' ? await getApproval(tx, id, 'skip') : await getQuestion(tx, { id }, 'skip')
        if (row !== null) await passOnIfAway(this.deps, tx, kind, row, this.deps.clock.now())
        return row !== null
      }, 'inbox.pass_on')
      if (isDone) done++
    }
    return done
  }

  private async signals(areaId: string, signal?: AbortSignal): Promise<number> {
    return await this.each(areaId, tx => listSignalsDue(tx, PAGE), 'inbox.signals', signal, async ({ kind, id }) => ((await tellRun(this.deps, areaId, kind, id)) ? 'done' : 'failed'))
  }

  /**
   * Works on page after page, until one brings nothing that was not tried in this round: what fails stays due, and must not keep the round
   * from ending. A page is worked on in no order, so that a few that always fail do not stand in front of the others.
   */
  private async each(
    areaId: string,
    list: (tx: Parameters<Parameters<PeopleDeps['store']['inArea']>[1]>[0]) => Promise<Array<{ kind: InboxKind; id: string }>>,
    name: string,
    signal: AbortSignal | undefined,
    work: (item: { kind: InboxKind; id: string }) => Promise<Done>,
  ): Promise<number> {
    const tried = new Set<string>()
    let done = 0
    let failures = 0
    while (!signal?.aborted) {
      const items = (await this.deps.store.inArea(areaId, list, name)).filter(item => !tried.has(item.id))
      if (items.length === 0) break
      shuffle(items)
      for (const item of items) {
        if (signal?.aborted || failures >= MOST_FAILURES) return done
        tried.add(item.id)
        let result: Done = 'failed'
        try {
          result = await work(item)
        } catch (error) {
          this.failed('people.step_failed', error, { about: item.kind, id: item.id })
        }
        failures = result === 'failed' ? failures + 1 : 0
        if (result === 'done') done++
      }
    }
    return done
  }

  private async mails(areaId: string, options: OutboxOptions, signal?: AbortSignal): Promise<number> {
    let sent = 0
    for (const next of [sendNext, sendNextOutside]) {
      let failures = 0
      try {
        while (!signal?.aborted && failures < MOST_FAILURES) {
          const result = await next(this.deps, areaId, options)
          if (result === 'nothing') break
          failures = result === 'failed' ? failures + 1 : 0
          if (result === 'sent') sent++
        }
      } catch (error) {
        this.failed('people.mails_failed', error, { area: areaId })
      }
    }
    return sent
  }

  private failed(event: string, error: unknown, details: Record<string, string>): void {
    this.deps.log.warn(event, { ...details, error: error instanceof Error ? error.name : 'unknown' })
  }
}

function shuffle(items: unknown[]): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[items[i], items[j]] = [items[j], items[i]]
  }
}
