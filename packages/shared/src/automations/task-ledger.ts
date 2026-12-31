/**
 * What the tasks of one workspace used (AUT-5), and the one place that says whether one more run of a task may start.
 *
 * `automations-usage.json` beside automations.json keeps it: when the runs of today and yesterday began, what each thread or chat of a run
 * cost so far, the sums of the months, what was skipped, what waits and what was raised for today. A start is written down before its run
 * begins (`admit`), in one step without a pause, so starts that come at the same moment are counted one after the other, and a program
 * that is killed in between has counted one start too many, never one too few.
 *
 * What a run cost is read from its thread or chat each time (`stands`), not added up from messages: after a kill the next look finds what
 * was missed. The ledger keeps the last amount it saw, so what is deleted stays spent.
 *
 * The file is the workspace's own state. Who may change the limits is checked by the caller (`automations:setLimits`).
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteFileSync } from '../utils/files.ts';
import { AUTOMATIONS_USAGE_FILE } from './constants.ts';
import {
  TASK_LIMIT_NAMES,
  dayWindow,
  decideStart,
  floorOf,
  hourWindow,
  limitWords,
  monthBefore,
  monthOf,
  monthWindow,
  scheduleRate,
  standardLimits,
  withRaised,
  type ChosenTaskLimits,
  type FullTask,
  type RaisedLimits,
  type TaskFloor,
  type TaskLimitKind,
  type TaskLimitName,
  type TaskLimitNotice,
  type TaskLimits,
  type TaskLimitsView,
  type TaskPast,
  type TaskWindow,
} from './task-limits.ts';

/** Where a run works: a thread of a project, or a chat. */
export interface RunPlace {
  projectId?: string;
  threadId?: string;
  sessionId?: string;
}

/** How the thread or chat of a run stands now. */
export interface PlaceStand {
  /** It works, or waits for its turn. One that waits for a person does not work. */
  working: boolean;
  /** Its run came to an end, or waits for a person. Neither this nor `working`: it is about to begin, or was cut off. */
  settled: boolean;
  /** Its last turn ended in an error. */
  failed: boolean;
  /** What it cost so far, in US dollars. */
  usd: number;
  /** What it may cost at most. */
  capUsd?: number;
  /** It used a model whose price is not known. */
  withoutPrice?: boolean;
}

/** A task as automations.json holds it. */
export interface LimitedTask {
  id: string;
  name: string;
  /** The event of its matcher: `SchedulerTick` for a task that runs at its times. */
  event: string;
  enabled: boolean;
  cron?: string;
  runAt?: string;
  projectId?: string;
  githubTrigger: boolean;
  limits?: ChosenTaskLimits;
}

/** What starts a run. `prompt`: an automation that reacts to something in the workspace, or its owner who tests it. Such a start does not wait. */
export type LimitedTrigger = 'schedule' | 'run_now' | 'wake_link' | 'github' | 'start' | 'prompt';

/** A start that waits for the next hour or day, or until a run ends. */
export interface WaitingStart {
  id: string;
  at: number;
  trigger: LimitedTrigger;
  /** What the start brought with it, as its trigger takes it. */
  data?: unknown;
  /** When it was counted: its run is on its way. After a kill it is asked for again, finds the run that it began or begins it, and counts once. */
  counted?: number;
}

/**
 * AUT-3: an event of GitHub that a task heard of, and on which way: its own look, or the platform to whose triggers it listens as well. The other
 * way finds it here, and gives it no second run.
 */
export interface HeardEvent {
  /** `githubEventMark`. */
  mark: string;
  way: 'own' | 'platform';
  /** The event's key, or the id of the start: the same way asks again after a kill. */
  id: string;
  at: number;
  /** The words by which its run is found again. */
  stamp: string;
  /** Its run began. Absent: it is about to, or the program was killed in between. */
  ran?: true;
  /** The `id` with which the other way told of the same event. An event that happens again is told again on both. */
  twin?: string;
}

interface LedgerPlace extends RunPlace {
  usd: number;
  /** When it was last seen to work or to cost something. */
  at: number;
  /** It was seen working and its end was not seen yet. */
  open?: true;
  withoutPrice?: true;
}

interface LedgerMonth {
  runs: number;
  usd: number;
  skipped: number;
}

interface LedgerTask {
  /** When its runs began, those of the last two days. */
  starts: number[];
  places: LedgerPlace[];
  months: Record<string, LedgerMonth>;
  /** Starts that a limit skipped, in the hour and the day that began then. */
  skips?: { hour: { from: number; count: number }; day: { from: number; count: number } };
  /** In a row, since a run began (`skipped`) or ended well (`failed`). */
  row?: { skipped: number; failed: number };
  /** Something from outside starts it. */
  outside?: true;
  /** It was there before there were limits. */
  floor?: TaskFloor;
  before?: { runs: number; usd: number };
  raised?: RaisedLimits & { until: number; by?: string };
  waiting?: WaitingStart[];
  /** A message to its owner that is not sent yet: a moment later it can say how many. */
  tell?: { since: number; by: TaskLimitName };
  /** The day for which its owner was told. */
  told?: number;
  /** `done`: automations.json has it switched off. On again after that, a person did it; before it, the file has yet to be written. */
  off?: { at: number; why: 'skipped' | 'failed'; count: number; by?: TaskLimitName; done?: true };
  /** AUT-3: events of GitHub that it heard of lately. */
  heard?: HeardEvent[];
  /** Messages that the platform skipped by itself since the task began, as it said last. Absent in a ledger that was made anew: then the next number is where it goes on. */
  platformSkips?: number;
}

interface LedgerFile {
  version: 1;
  tasks: Record<string, LedgerTask>;
}

export interface TaskLedgerDeps {
  root: string;
  /** The workspace's time zone. */
  timeZone: () => string;
  now?: () => number;
  /** The tasks of automations.json now; null when it cannot be read. */
  tasks: () => LimitedTask[] | null;
  /** How these places stand, null for one that is gone. */
  stands: (places: readonly RunPlace[]) => Array<PlaceStand | null>;
  /** The runs that a task had before there was a ledger. */
  past: (task: LimitedTask) => TaskPast & { places: Array<RunPlace & { at: number; usd: number }> };
  /** Switches a task off in automations.json; it is asked again when that failed. */
  switchOff: (taskId: string) => Promise<void>;
  /** Starts what waited; the start is asked for again (`admit` with `waited`). True: a limit holds it back again, so it waits on. */
  startWaiting: (taskId: string, start: WaitingStart) => Promise<boolean>;
  /** A message to the task's owner. */
  tell: (notice: TaskLimitNotice) => void;
  /** Something that the page or the platform shows is different now. */
  changed: (taskId: string) => void;
  log?: { info(message: string): void; warn(message: string): void };
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export type Admission =
  /** `runUsd`: what the run may cost, null for no limit. `began`: where it works. `release`: it did not begin after all; `failed`: because of an error. */
  | { ok: true; runUsd: number | null; began: (place: RunPlace & { continued?: boolean }) => void; release: (failed?: boolean) => void }
  /** `isFirst`: the first one that this limit held back in the hour, for the history. `off`: it switched itself off just now, and automations.json does not say so yet. */
  | { ok: false; by: TaskLimitName | 'off'; until: number | null; waits: boolean; words: string; isFirst: boolean };

/** After this time the message says how many starts were skipped. */
export const TELL_AFTER_MS = 60_000;
/** A start that has no thread or chat after this time is not counted as one that works. */
const BEGINS_MS = 10 * 60_000;
/** A thread or chat that has not begun to work after this time will not. */
const STARTS_MS = 60_000;
/** A task that could not be switched off is switched off again after this time. */
const SWITCH_AGAIN_MS = 60_000;
const KEPT_STARTS_MS = 49 * 3_600_000;
const KEPT_PLACES_MS = 72 * 3_600_000;
const KEPT_PLACES = 500;
const KEPT_MONTHS = 13;
/** Events of GitHub that a task remembers: a workspace that slept for weeks may see one by itself long after the platform told of it. */
const KEPT_EVENTS = 500;
const KEPT_EVENTS_MS = 30 * 24 * 3_600_000;
const WAITING_MOST = 50;
const MOST_TIMER_MS = 10 * 60_000;

const round = (usd: number): number => Math.round(usd * 1_000_000) / 1_000_000;
const newTask = (): LedgerTask => ({ starts: [], places: [], months: {}, platformSkips: 0 });
const samePlace = (a: RunPlace, b: RunPlace): boolean => (a.threadId ? a.threadId === b.threadId && a.projectId === b.projectId : !!a.sessionId && a.sessionId === b.sessionId);
const isTimed = (task: LimitedTask): boolean => task.event === 'SchedulerTick';

export class TaskLedger {
  private file: LedgerFile | null = null;
  /** Why it cannot be read or written now. */
  private broken: string | null = null;
  /** Starts of this process whose thread or chat is not known yet: they work already. */
  /** Tasks that switch themselves off, and when their file was asked for last. */
  private readonly switching = new Map<string, number>();
  private readonly beginning = new Map<string, Set<{ at: number }>>();
  /** Starts that waited and are asked for again at this moment. */
  private readonly asked = new Set<string>();
  private readonly windows = new Map<string, { hour: TaskWindow; day: TaskWindow; month: TaskWindow; timeZone: string }>();
  private timer: unknown;
  private timerAt = Infinity;
  private closed = false;

  constructor(private readonly deps: TaskLedgerDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private get path(): string {
    return join(this.deps.root, AUTOMATIONS_USAGE_FILE);
  }

  // ---- the file ----

  /**
   * Reads the file, or makes one: every task that is there by then was there before there were limits. A file that is no JSON is set aside, and
   * what the tasks used is counted again from their threads and chats.
   */
  private load(): LedgerFile | null {
    if (this.file) return this.file;
    let isLost = false;
    try {
      if (existsSync(this.path)) {
        const text = readFileSync(this.path, 'utf-8');
        try {
          const value = JSON.parse(text) as LedgerFile | null;
          if (!value || typeof value !== 'object' || typeof value.tasks !== 'object' || value.tasks === null) throw new Error('no ledger');
          this.file = { version: 1, tasks: Object.fromEntries(Object.entries(value.tasks).map(([id, task]) => [id, { ...task, starts: task.starts ?? [], places: task.places ?? [], months: task.months ?? {} }])) };
          this.broken = null;
          return this.file;
        } catch {
          isLost = true;
          renameSync(this.path, `${this.path}.broken`);
          this.deps.log?.warn('[task-limits] what the tasks used could not be read and is counted again from their threads and chats');
        }
      }
      const tasks = this.deps.tasks();
      if (!tasks) throw new Error('the automations cannot be read');
      const file: LedgerFile = { version: 1, tasks: {} };
      for (const task of tasks) file.tasks[task.id] = this.before(task, isLost);
      this.write(file);
      this.file = file;
      this.broken = null;
      return file;
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      if (this.broken !== why) this.deps.log?.warn(`[task-limits] what the tasks used is not known: ${why}`);
      this.broken = why;
      return null;
    }
  }

  private write(file: LedgerFile): void {
    atomicWriteFileSync(this.path, JSON.stringify(file) + '\n');
  }

  /** Writes what changed; false (and nothing changed) when it cannot be written. */
  private save(): boolean {
    if (!this.file) return false;
    try {
      this.write(this.file);
      this.broken = null;
      return true;
    } catch (error) {
      this.broken = error instanceof Error ? error.message : String(error);
      this.deps.log?.warn(`[task-limits] what the tasks used cannot be written: ${this.broken}`);
      return false;
    }
  }

  /** The entry of a task that ran before there was a ledger. */
  private before(task: LimitedTask, isLost: boolean): LedgerTask {
    const entry: LedgerTask = { starts: [], places: [], months: {} };
    if (task.limits === undefined && !isTimed(task)) return entry;
    const now = this.now();
    const timeZone = this.deps.timeZone();
    const past = this.deps.past(task);
    for (const run of past.runs) {
      const month = this.month(entry, monthOf(run.at, timeZone));
      month.runs++;
      month.usd = round(month.usd + run.usd);
      if (now - run.at < KEPT_STARTS_MS) entry.starts.push(run.at);
    }
    entry.places = past.places.filter((place) => now - place.at < KEPT_PLACES_MS).slice(-KEPT_PLACES);
    if (past.outside) entry.outside = true;
    entry.floor = floorOf(past);
    const last = entry.months[monthBefore(monthOf(now, timeZone))];
    if (!isLost) entry.before = { runs: last?.runs ?? 0, usd: round(last?.usd ?? 0) };
    return entry;
  }

  private month(entry: LedgerTask, key: string): LedgerMonth {
    return (entry.months[key] ??= { runs: 0, usd: 0, skipped: 0 });
  }

  /** The entry of a task; one that comes later is new and gets the standards. */
  private entry(taskId: string): LedgerTask | null {
    const file = this.load();
    if (!file) return null;
    return (file.tasks[taskId] ??= newTask());
  }

  /** At the start of the program, and when automations.json changed: tasks that are new are noted as new, and those that are gone go. */
  sync(): void {
    // a workspace without a task needs no file: the first one that is made later is new
    const tasks = this.deps.tasks();
    if (!tasks) return;
    const isFirst = !this.file && !existsSync(this.path);
    if (tasks.length === 0 && isFirst) {
      this.file = { version: 1, tasks: {} };
      return;
    }
    const file = this.load();
    if (!file) return;
    const now = this.now();
    let changed = false;
    for (const task of tasks) {
      if (!file.tasks[task.id]) {
        file.tasks[task.id] = newTask();
        changed = true;
      }
    }
    const there = new Set(tasks.map((task) => task.id));
    for (const [id, entry] of Object.entries(file.tasks)) {
      const last = Math.max(0, ...entry.starts, ...entry.places.map((place) => place.at));
      // a task that comes back (a file that was put back) finds what it used; two months later nobody asks
      if (!there.has(id) && now - last > 62 * 24 * 3_600_000) {
        delete file.tasks[id];
        changed = true;
      }
    }
    if (changed) this.save();
    this.look();
  }

  private dropWaiting(entry: LedgerTask, id: string): void {
    const left = entry.waiting?.filter((other) => other.id !== id) ?? [];
    if (left.length > 0) entry.waiting = left;
    else delete entry.waiting;
  }

  /** What waited has its run now, or came to nothing. */
  private waitedLongEnough(taskId: string, startId: string): void {
    const entry = this.file?.tasks[taskId];
    if (!entry || this.closed) return;
    this.dropWaiting(entry, startId);
    this.save();
    this.arm();
    this.deps.changed(taskId);
  }

  // ---- limits ----

  private taskOf(taskId: string): LimitedTask | null {
    return this.deps.tasks()?.find((task) => task.id === taskId) ?? null;
  }

  private kindOf(task: LimitedTask, entry: LedgerTask | null): TaskLimitKind {
    if (!isTimed(task)) return 'event';
    return entry?.outside || task.githubTrigger ? 'outside' : 'schedule';
  }

  private limitsOf(task: LimitedTask, entry: LedgerTask | null, kind = this.kindOf(task, entry)): TaskLimits {
    return { ...standardLimits(kind, scheduleRate(task.cron, task.runAt), entry?.floor), ...task.limits };
  }

  private windowsAt(now: number): { hour: TaskWindow; day: TaskWindow; month: TaskWindow } {
    const timeZone = this.deps.timeZone();
    const kept = this.windows.get('now');
    if (kept && kept.timeZone === timeZone && [kept.hour, kept.day, kept.month].every((window) => now >= window.from && now < window.until)) return kept;
    const next = { hour: hourWindow(now, timeZone), day: dayWindow(now, timeZone), month: monthWindow(now, timeZone), timeZone };
    this.windows.set('now', next);
    return next;
  }

  /** Runs whose thread or chat is not known yet. */
  private beginningOf(taskId: string, now: number): number {
    const all = this.beginning.get(taskId);
    if (!all) return 0;
    for (const start of all) if (now - start.at > BEGINS_MS) all.delete(start);
    return all.size;
  }

  /** Reads what the places of a task cost now, and sees which of its runs ended. Says whether anything changed. */
  private refresh(entry: LedgerTask, now: number): { changed: boolean; ended: number; working: number; heldUsd: number } {
    const stands = entry.places.length > 0 ? this.deps.stands(entry.places) : [];
    let changed = false;
    let ended = 0;
    let working = 0;
    let heldUsd = 0;
    entry.places.forEach((place, index) => {
      const stand = stands[index] ?? null;
      if (stand) {
        if (stand.usd > place.usd + 1e-9) {
          const month = this.month(entry, monthOf(now, this.deps.timeZone()));
          month.usd = round(month.usd + stand.usd - place.usd);
          place.usd = round(stand.usd);
          place.at = now;
          changed = true;
        }
        if (!!stand.withoutPrice !== !!place.withoutPrice) {
          if (stand.withoutPrice) place.withoutPrice = true;
          else delete place.withoutPrice;
          changed = true;
        }
        if (stand.working) {
          working++;
          if (stand.capUsd !== undefined) heldUsd += Math.max(0, stand.capUsd - stand.usd);
        }
      }
      const isOpen = !!stand && (stand.working || (!stand.settled && !!place.open && now - place.at < STARTS_MS));
      if (isOpen && !stand.working) working++;
      if (isOpen !== !!place.open) {
        if (isOpen) place.open = true;
        else {
          delete place.open;
          ended++;
          if (stand) entry.row = { skipped: entry.row?.skipped ?? 0, failed: stand.failed ? (entry.row?.failed ?? 0) + 1 : 0 };
        }
        place.at = now;
        changed = true;
      }
    });
    return { changed, ended, working, heldUsd };
  }

  private prune(entry: LedgerTask, now: number): void {
    entry.starts = entry.starts.filter((at) => now - at < KEPT_STARTS_MS);
    if (entry.places.length > KEPT_PLACES || entry.places.some((place) => now - place.at > KEPT_PLACES_MS)) {
      const old = entry.places.filter((place) => !place.open && now - place.at > KEPT_PLACES_MS);
      entry.places = entry.places.filter((place) => !old.includes(place));
      while (entry.places.length > KEPT_PLACES) {
        const at = entry.places.findIndex((place) => !place.open);
        if (at < 0) break;
        entry.places.splice(at, 1);
      }
    }
    const months = Object.keys(entry.months).sort();
    for (const month of months.slice(0, Math.max(0, months.length - KEPT_MONTHS))) delete entry.months[month];
    if (entry.raised && entry.raised.until <= now) delete entry.raised;
  }

  private useOf(taskId: string, entry: LedgerTask, now: number, seen: { working: number; heldUsd: number }, limits: TaskLimits) {
    const windows = this.windowsAt(now);
    const beginning = this.beginningOf(taskId, now);
    return {
      windows,
      use: {
        hour: entry.starts.filter((at) => at >= windows.hour.from).length,
        day: entry.starts.filter((at) => at >= windows.day.from).length,
        monthUsd: entry.months[monthOf(now, this.deps.timeZone())]?.usd ?? 0,
        // one that begins just now may cost its whole limit
        heldUsd: seen.heldUsd + beginning * (limits.runUsd ?? 0),
        working: seen.working + beginning,
      },
    };
  }

  // ---- a start ----

  /**
   * Whether a run of the task may start now; it is counted when it may. `joins`: it goes to a thread that is there. `waited`: the id of a
   * start that waited here.
   */
  admit(task: LimitedTask, start: { trigger: LimitedTrigger; joins?: boolean; data?: unknown; waited?: string }): Admission {
    const now = this.now();
    const entry = this.entry(task.id);
    const isOutside = start.trigger === 'start' || start.trigger === 'github' || start.trigger === 'wake_link';
    if (!entry) return this.withoutLedger(task);
    if (isOutside && isTimed(task)) entry.outside = true;
    this.settleOff(task, entry, now);
    if (entry.off && !entry.off.done) return { ok: false, by: 'off', until: null, waits: false, words: 'the task switched itself off', isFirst: false };
    this.prune(entry, now);
    const waited = start.waited === undefined ? undefined : entry.waiting?.find((other) => other.id === start.waited);
    if (waited?.counted !== undefined) {
      // counted before the program was killed, and its run did not begin
      this.uncount(entry, waited.counted);
      delete waited.counted;
    }
    const limits = this.limitsOf(task, entry);
    const holding = withRaised(limits, entry.raised);
    const seen = this.refresh(entry, now);
    if (seen.ended > 0) this.offWhenDue(task, entry, now);
    const { windows, use } = this.useOf(task.id, entry, now, seen, holding);
    const decision = decideStart(holding, use, windows, start.joins);
    if (!decision.ok) {
      // the time of a task that comes while its runs still work is left out, as it always was; what happens in the workspace waits for nothing
      const waits = decision.waits && isTimed(task) && start.trigger !== 'prompt' && (start.trigger !== 'schedule' || decision.until !== null);
      const isFirst = !waits && (entry.skips?.hour.from !== windows.hour.from || entry.skips.hour.count === 0);
      if (waits) this.wait(entry, start, now);
      else this.skipped(task, entry, 1, decision.by, limits, now);
      this.save();
      this.arm();
      this.deps.changed(task.id);
      return { ok: false, by: decision.by, until: decision.until, waits, words: limitWords(decision.by, decision.until === null && !decision.waits), isFirst };
    }
    entry.starts.push(now);
    this.month(entry, monthOf(now, this.deps.timeZone())).runs++;
    const inARow = entry.row?.skipped ?? 0;
    if (entry.row) entry.row.skipped = 0;
    if (waited) waited.counted = now;
    if (!this.save()) {
      // what is not written down would not count after a restart
      this.uncount(entry, now);
      if (entry.row) entry.row.skipped = inARow;
      if (waited) delete waited.counted;
      return this.withoutLedger(task);
    }
    const mark = { at: now };
    const all = this.beginning.get(task.id) ?? new Set();
    this.beginning.set(task.id, all.add(mark));
    this.deps.changed(task.id);
    let isOver = false;
    return {
      ok: true,
      runUsd: decision.runUsd,
      began: (place) => {
        if (isOver) return;
        isOver = true;
        all.delete(mark);
        this.began(entry, place);
        this.save();
        this.deps.changed(task.id);
      },
      release: (failed) => {
        if (isOver) return;
        isOver = true;
        all.delete(mark);
        this.uncount(entry, now);
        if (waited) delete waited.counted;
        if (failed) {
          entry.row = { skipped: entry.row?.skipped ?? 0, failed: (entry.row?.failed ?? 0) + 1 };
          this.offWhenDue(this.taskOf(task.id) ?? task, entry, this.now());
        }
        this.save();
        this.deps.changed(task.id);
      },
    };
  }

  // ---- events of GitHub that can come on two ways (AUT-3) ----

  /** What the task knows of this event from the other way; null when it is news. */
  heardBefore(taskId: string, { mark, way, id }: Pick<HeardEvent, 'mark' | 'way' | 'id'>): HeardEvent | null {
    const same = this.entry(taskId)?.heard?.filter((other) => other.mark === mark && other.way !== way) ?? [];
    return same.find((other) => other.twin === id) ?? same.find((other) => other.twin === undefined) ?? null;
  }

  /** The task is about to run for this event. */
  hears(taskId: string, event: Omit<HeardEvent, 'at'>): void {
    const entry = this.entry(taskId);
    if (!entry) return;
    const now = this.now();
    const others = (entry.heard ?? []).filter((other) => now - other.at < KEPT_EVENTS_MS && !(other.way === event.way && other.id === event.id));
    entry.heard = [...others, { ...event, at: now }].slice(-KEPT_EVENTS);
    this.save();
  }

  /** `ran`: its run began. `gone`: it did not, so the other way may. `{ twin }`: the other way told of it too. */
  settleEvent(taskId: string, { way, id }: Pick<HeardEvent, 'way' | 'id'>, how: 'ran' | 'gone' | { twin: string }): void {
    const entry = this.entry(taskId);
    const event = entry?.heard?.find((other) => other.way === way && other.id === id);
    if (!entry || !event) return;
    if (how === 'gone') entry.heard = entry.heard!.filter((other) => other !== event);
    else if (how === 'ran') event.ran = true;
    else event.twin = how.twin;
    this.save();
  }

  private uncount(entry: LedgerTask, at: number): void {
    const index = entry.starts.lastIndexOf(at);
    if (index >= 0) entry.starts.splice(index, 1);
    const month = this.month(entry, monthOf(at, this.deps.timeZone()));
    month.runs = Math.max(0, month.runs - 1);
  }

  /** What was used is not known: nothing that costs money starts, and what has no limit of money goes on. */
  private withoutLedger(task: LimitedTask): Admission {
    const limits = this.limitsOf(task, null);
    if (limits.monthUsd === null && limits.runUsd === null) return { ok: true, runUsd: null, began: () => {}, release: () => {} };
    return { ok: false, by: 'unknown', until: null, waits: false, words: limitWords('unknown'), isFirst: true };
  }

  /** Where the run of a start works. A thread that goes on is counted from what it cost until now. */
  private began(entry: LedgerTask, { continued, ...place }: RunPlace & { continued?: boolean }): void {
    if (!place.threadId && !place.sessionId) return;
    const now = this.now();
    const known = entry.places.find((other) => samePlace(other, place));
    if (known) {
      known.at = now;
      known.open = true;
      return;
    }
    const usd = continued ? (this.deps.stands([place])[0]?.usd ?? 0) : 0;
    entry.places.push({
      ...(place.projectId ? { projectId: place.projectId } : {}),
      ...(place.threadId ? { threadId: place.threadId } : {}),
      ...(place.sessionId ? { sessionId: place.sessionId } : {}),
      usd: round(usd),
      at: now,
      open: true,
    });
  }

  /** The same start again found the run it began: after a kill the ledger may not know its place. */
  found(taskId: string, place: RunPlace): void {
    const entry = this.entry(taskId);
    if (!entry || entry.places.some((other) => samePlace(other, place))) return;
    this.began(entry, place);
    this.save();
    this.deps.changed(taskId);
  }

  private wait(entry: LedgerTask, start: { trigger: LimitedTrigger; data?: unknown; waited?: string }, now: number): void {
    // what the platform handed over waits there
    if (start.waited !== undefined || start.trigger === 'start') return;
    const waiting = (entry.waiting ??= []);
    // the time of a task that comes twice while it waits is one run
    if (start.trigger === 'schedule' && waiting.some((other) => other.trigger === 'schedule')) return;
    // the oldest of very many goes: what it was about is long over
    if (waiting.length >= WAITING_MOST) waiting.splice(waiting.findIndex((other) => other.counted === undefined), 1);
    waiting.push({ id: randomUUID(), at: now, trigger: start.trigger, ...(start.data === undefined ? {} : { data: start.data }) });
  }

  private skipped(task: LimitedTask, entry: LedgerTask, count: number, by: TaskLimitName, limits: TaskLimits, now: number): void {
    const { hour, day } = this.windowsAt(now);
    const skips = (entry.skips ??= { hour: { from: hour.from, count: 0 }, day: { from: day.from, count: 0 } });
    if (skips.hour.from !== hour.from) skips.hour = { from: hour.from, count: 0 };
    if (skips.day.from !== day.from) skips.day = { from: day.from, count: 0 };
    skips.hour.count += count;
    skips.day.count += count;
    this.month(entry, monthOf(now, this.deps.timeZone())).skipped += count;
    entry.row = { skipped: (entry.row?.skipped ?? 0) + count, failed: entry.row?.failed ?? 0 };
    if (entry.told !== day.from && !entry.tell) entry.tell = { since: now, by };
    this.offWhenDue(task, entry, now, by, limits);
  }

  private offWhenDue(task: LimitedTask, entry: LedgerTask, now: number, by?: TaskLimitName, limits = this.limitsOf(task, entry)): void {
    if (limits.offAfter === null || !task.enabled || entry.off || !entry.row) return;
    const why = entry.row.failed >= limits.offAfter ? 'failed' : entry.row.skipped >= limits.offAfter ? 'skipped' : null;
    if (!why) return;
    const count = entry.row[why];
    const limit = why === 'skipped' ? (by ?? entry.tell?.by) : undefined;
    entry.off = { at: now, why, count, ...(limit ? { by: limit } : {}) };
    entry.told = this.windowsAt(now).day.from;
    delete entry.tell;
    delete entry.waiting;
    this.save();
    this.deps.log?.info(`[task-limits] task ${task.id} switches itself off: ${count} starts in a row ${why === 'failed' ? 'failed' : 'were skipped'}`);
    this.switchOff(task.id, now);
    this.tell(task, { kind: 'off', why, count, ...(limit ? { by: limit } : {}) });
  }

  private switchOff(taskId: string, now: number): void {
    this.switching.set(taskId, now);
    void this.deps.switchOff(taskId).then(
      () => this.look([taskId]),
      (error: unknown) => this.deps.log?.warn(`[task-limits] task ${taskId} is not switched off yet: ${error instanceof Error ? error.message : String(error)}`),
    );
  }

  /** A task that switched itself off: whether the file says so by now, or a person switched it on again. True: something changed. */
  private settleOff(task: LimitedTask, entry: LedgerTask, now: number): boolean {
    const { off } = entry;
    if (!off) return false;
    if (task.enabled && !off.done) {
      // the program was killed before the file was written, or it could not be
      if (now - (this.switching.get(task.id) ?? 0) >= SWITCH_AGAIN_MS) this.switchOff(task.id, now);
      return false;
    }
    if (!task.enabled) {
      if (off.done) return false;
      off.done = true;
      this.switching.delete(task.id);
      return true;
    }
    delete entry.off;
    delete entry.row;
    return true;
  }

  private tell(task: LimitedTask, notice: Pick<TaskLimitNotice, 'kind' | 'why' | 'count' | 'by' | 'until'>): void {
    this.deps.tell({ taskId: task.id, taskName: task.name, ...(task.projectId ? { projectId: task.projectId } : {}), ...notice });
  }

  // ---- what comes later ----

  /** Something about these tasks may have changed (a turn ended, a thread changed), or a time came. */
  look(taskIds?: readonly string[]): void {
    if (this.closed) return;
    const file = this.load();
    if (!file) return;
    const now = this.now();
    const tasks = this.deps.tasks() ?? [];
    let isChanged = false;
    const told: string[] = [];
    const due: Array<[string, WaitingStart]> = [];
    for (const task of tasks) {
      const entry = file.tasks[task.id];
      if (!entry || (taskIds && !taskIds.includes(task.id))) continue;
      isChanged = this.settleOff(task, entry, now) || isChanged;
      const seen = this.refresh(entry, now);
      if (seen.ended > 0) this.offWhenDue(task, entry, now);
      let isTold = seen.changed;
      if (entry.tell && now - entry.tell.since >= TELL_AFTER_MS) {
        isTold = this.tellSkipped(task, entry, now) || isTold;
      }
      if (entry.raised && entry.raised.until <= now) {
        delete entry.raised;
        isTold = true;
      }
      if (entry.waiting?.length && !task.enabled) {
        delete entry.waiting;
        isTold = true;
      }
      if (entry.waiting?.length) {
        const limits = withRaised(this.limitsOf(task, entry), entry.raised);
        const { windows, use } = this.useOf(task.id, entry, now, seen, limits);
        for (const start of entry.waiting) {
          if (!this.asked.has(start.id)) {
            if (start.counted === undefined && !decideStart(limits, use, windows).ok) break;
            due.push([task.id, start]);
          }
          if (start.counted !== undefined) continue;
          use.hour++;
          use.day++;
          use.working++;
          use.heldUsd += limits.runUsd ?? 0;
        }
      }
      if (isTold) {
        isChanged = true;
        told.push(task.id);
      }
    }
    if (isChanged) this.save();
    this.arm();
    for (const id of told) this.deps.changed(id);
    for (const [id, start] of due) {
      this.asked.add(start.id);
      void this.deps
        .startWaiting(id, start)
        .catch((error: unknown) => {
          // its history says that it failed
          this.deps.log?.warn(`[task-limits] a start of task ${id} that waited failed: ${error instanceof Error ? error.message : String(error)}`);
          return false;
        })
        .then((waitsOn) => {
          this.asked.delete(start.id);
          if (!waitsOn) this.waitedLongEnough(id, start.id);
        });
    }
  }

  private tellSkipped(task: LimitedTask, entry: LedgerTask, now: number): boolean {
    const { by } = entry.tell!;
    const { hour, day, month } = this.windowsAt(now);
    const until = by === 'hour' ? hour.until : by === 'day' ? day.until : by === 'month' ? month.until : null;
    entry.told = day.from;
    delete entry.tell;
    this.tell(task, { kind: 'skipped', why: 'skipped', by, count: Math.max(1, entry.skips?.day.from === day.from ? entry.skips.day.count : (entry.row?.skipped ?? 1)), ...(until ? { until: new Date(until).toISOString() } : {}) });
    return true;
  }

  /** The next moment at which something waits or a message is due; null for none. The runner asks to be woken for it. */
  nextAt(): number | null {
    if (!this.file) return null;
    const now = this.now();
    let next = Infinity;
    for (const task of this.deps.tasks() ?? []) {
      const entry = this.file.tasks[task.id];
      if (!entry) continue;
      if (entry.tell) next = Math.min(next, entry.tell.since + TELL_AFTER_MS);
      if (entry.waiting?.length && task.enabled) next = Math.min(next, this.windowsAt(now).hour.until);
    }
    return next === Infinity ? null : next;
  }

  private arm(): void {
    if (this.closed) return;
    const next = this.nextAt();
    const at = next === null ? Infinity : next;
    if (at === this.timerAt) return;
    const clear = this.deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
    if (this.timer !== undefined) clear(this.timer);
    this.timer = undefined;
    this.timerAt = at;
    if (at === Infinity) return;
    const set = this.deps.setTimer ?? ((run, ms) => {
      const timer = setTimeout(run, ms);
      timer.unref?.();
      return timer;
    });
    this.timer = set(() => {
      this.timer = undefined;
      this.timerAt = Infinity;
      this.look();
    }, Math.min(MOST_TIMER_MS, Math.max(50, at - this.now())));
  }

  /** The program ends: messages that wait for their minute go now. */
  close(): void {
    if (this.closed) return;
    if (this.file) {
      let isTold = false;
      for (const task of this.deps.tasks() ?? []) {
        const entry = this.file.tasks[task.id];
        if (entry?.tell) isTold = this.tellSkipped(task, entry, this.now());
      }
      if (isTold) this.save();
    }
    this.closed = true;
    const clear = this.deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
    if (this.timer !== undefined) clear(this.timer);
  }

  // ---- what a person does ----

  /** Raises for the rest of the day, or ends that (null). The caller checked who asks. */
  raise(task: LimitedTask, raised: RaisedLimits | null, by?: string): void {
    const entry = this.entry(task.id);
    if (!entry) throw new Error('What the task used so far cannot be read. Try again.');
    if (raised) entry.raised = { ...raised, until: this.windowsAt(this.now()).day.until, ...(by ? { by: by.slice(0, 200) } : {}) };
    else delete entry.raised;
    // it goes on: what was skipped until now counts no more
    if (raised && entry.row) entry.row.skipped = 0;
    if (!this.save()) throw new Error('This could not be saved. Try again.');
    this.deps.changed(task.id);
    this.look([task.id]);
  }

  /** Somebody chose limits (automations.json has them already): the note about the standards is done with. */
  chosen(taskId: string): void {
    const entry = this.entry(taskId);
    if (!entry) return;
    delete entry.before;
    this.save();
    this.deps.changed(taskId);
    this.look([taskId]);
  }

  /** What the platform says: which tasks have an address, and how many messages it skipped by itself while a task was full. */
  heardOfPlatform(told: { addresses: readonly string[]; skipped: ReadonlyArray<{ taskId: string; total: number; by?: string | undefined }> }): void {
    this.look();
    const file = this.load();
    if (!file) return;
    const now = this.now();
    let isChanged = false;
    for (const id of told.addresses) {
      const entry = file.tasks[id];
      if (entry && !entry.outside) {
        entry.outside = true;
        isChanged = true;
        this.deps.changed(id);
      }
    }
    const said = new Map(told.skipped.map((one) => [one.taskId, one]));
    for (const id of Object.keys(file.tasks)) isChanged = this.countSkips(id, said.get(id) ?? { total: 0 }, now) || isChanged;
    if (isChanged) {
      this.save();
      this.arm();
    }
  }

  /** The same for one task, with a start of it: what was skipped before the start counts before it. */
  heardOfSkips(taskId: string, skipped: { total: number; by?: string | undefined }): void {
    this.look([taskId]);
    if (!this.load() || !this.countSkips(taskId, skipped, this.now())) return;
    this.save();
    this.arm();
  }

  private countSkips(taskId: string, { total, by }: { total: number; by?: string | undefined }, now: number): boolean {
    const task = this.taskOf(taskId);
    const entry = this.file?.tasks[taskId];
    if (!task || !entry || entry.platformSkips === total) return false;
    const before = entry.platformSkips;
    entry.platformSkips = total;
    // a ledger that was made anew, or a task that the platform forgot: its number goes on from here
    if (before === undefined || total < before) return true;
    const limit = TASK_LIMIT_NAMES.find((name) => name === by) ?? entry.tell?.by ?? this.fullOf(task, entry, now)?.by ?? 'hour';
    this.skipped(task, entry, total - before, limit, this.limitsOf(task, entry), now);
    this.deps.changed(taskId);
    return true;
  }

  // ---- what others see ----

  /** The limit that holds back a start of the task now. */
  private fullOf(task: LimitedTask, entry: LedgerTask, now: number): Extract<ReturnType<typeof decideStart>, { ok: false }> | null {
    const limits = withRaised(this.limitsOf(task, entry), entry.raised && entry.raised.until > now ? entry.raised : undefined);
    const { windows, use } = this.useOf(task.id, entry, now, this.refresh(entry, now), limits);
    const decision = decideStart(limits, use, windows);
    return decision.ok ? null : decision;
  }

  /** The tasks that something from outside can start and that would start nothing now. */
  full(): FullTask[] {
    this.look();
    const now = this.now();
    const file = this.load();
    return (this.deps.tasks() ?? []).flatMap((task): FullTask[] => {
      if (!isTimed(task) || !task.enabled) return [];
      const entry = file?.tasks[task.id];
      if (!entry) return file || this.withoutLedger(task).ok ? [] : [{ taskId: task.id, by: 'unknown', until: null, waits: false, skips: null }];
      const full = this.fullOf(task, entry, now);
      if (!full) return [];
      const { offAfter } = this.limitsOf(task, entry);
      const skips = full.waits || offAfter === null ? null : Math.max(0, offAfter - (entry.row?.skipped ?? 0));
      return [{ taskId: task.id, by: full.by, until: full.until === null ? null : new Date(full.until).toISOString(), waits: full.waits, skips, ...(entry.platformSkips ? { heard: entry.platformSkips } : {}) }];
    });
  }

  view(taskId: string): TaskLimitsView | null {
    this.look([taskId]);
    const task = this.taskOf(taskId);
    if (!task) return null;
    const now = this.now();
    const entry = this.load()?.tasks[taskId] ?? null;
    const timeZone = this.deps.timeZone();
    const kind = this.kindOf(task, entry);
    const windows = this.windowsAt(now);
    const limits = this.limitsOf(task, entry);
    const full = entry && this.fullOf(task, entry, now);
    const seen = entry ? this.refresh(entry, now) : { working: 0, heldUsd: 0 };
    const { use } = entry ? this.useOf(taskId, entry, now, seen, limits) : { use: { hour: 0, day: 0, monthUsd: 0, heldUsd: 0, working: 0 } };
    const month = entry?.months[monthOf(now, timeZone)];
    const iso = (at: number) => new Date(at).toISOString();
    const isRaised = entry?.raised !== undefined && entry.raised.until > now;
    return {
      taskId,
      kind,
      limits,
      chosen: task.limits !== undefined,
      ...(kind === 'schedule' ? { outside: this.limitsOf(task, entry, 'outside') } : {}),
      timeZone,
      use: {
        hour: { runs: use.hour, until: iso(windows.hour.until) },
        day: { runs: use.day, until: iso(windows.day.until) },
        month: { runs: month?.runs ?? 0, usd: Math.round(use.monthUsd * 10_000) / 10_000, until: iso(windows.month.until) },
        working: use.working,
        waiting: entry?.waiting?.length ?? 0,
      },
      skipped: {
        hour: entry?.skips?.hour.from === windows.hour.from ? entry.skips.hour.count : 0,
        day: entry?.skips?.day.from === windows.day.from ? entry.skips.day.count : 0,
        month: month?.skipped ?? 0,
      },
      platformSkips: entry?.platformSkips ?? 0,
      full: full ? { by: full.by, until: full.until === null ? null : iso(full.until), waits: full.waits } : entry ? null : { by: 'unknown', until: null, waits: false },
      raised: isRaised
        ? {
            ...(entry.raised!.perHour === undefined ? {} : { perHour: entry.raised!.perHour }),
            ...(entry.raised!.perDay === undefined ? {} : { perDay: entry.raised!.perDay }),
            ...(entry.raised!.monthUsd === undefined ? {} : { monthUsd: entry.raised!.monthUsd }),
            until: iso(entry.raised!.until),
            ...(entry.raised!.by ? { by: entry.raised!.by } : {}),
          }
        : null,
      before: task.limits === undefined ? (entry?.before ?? null) : null,
      off: !task.enabled && entry?.off ? { at: iso(entry.off.at), why: entry.off.why, count: entry.off.count, ...(entry.off.by ? { by: entry.off.by } : {}) } : null,
      withoutPrice: entry?.places.some((place) => place.withoutPrice && now - place.at < KEPT_PLACES_MS) ?? false,
      unreadable: entry === null,
    };
  }
}
