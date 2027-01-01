/**
 * The plugins that an organisation gives out, as they lie on a machine (CTL-14, docs/cloud/plugin-rules.md): each version in a folder of its own that is
 * written once and never again, `<root>/<sha256 of its tar>/<name>`. The runner of a workspace has one of these, and the app on a computer one for each
 * organisation. rules.ts reads a plugin from here, and looks at its files each time.
 *
 * - Only what is used is fetched: `hold` says what that is, `ready` waits for one that somebody installs now.
 * - What arrives is used only when the sums of the tar and of the files in it are the ones that the platform signed. It lies aside until it is whole.
 * - A copy in which somebody changed a file is fetched again, a few times in an hour; after that it stays out, so that nobody can keep the machine busy.
 * - What does not work is said in one list, each time all of it (`troubles`).
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { sha256Hex } from '../skills/library-bundle.ts';
import { readPluginBundle, unpackPluginBundle, type PluginFile } from './bundle.ts';
import { computePluginContentHash, readPluginContent } from './content.ts';
import type { ListedPlugin } from './rules.ts';

/** A plugin on the list with what its copy is checked against. */
export interface PluginToHold extends ListedPlugin {
  sha256: string;
  bytes: number;
  /** Programs that it starts and does not bring itself. */
  programs: readonly string[];
}
export interface PluginTroubleHere {
  id: string;
  number: number;
  what: 'not_here' | 'changed' | 'program_missing';
  /** The reason, the file or the programs, for a person. */
  words: string;
}

export interface PluginCopiesOptions {
  root: string;
  fetch(plugin: PluginToHold, signal: AbortSignal): Promise<Uint8Array>;
  /** Something is here now that was not. */
  arrived(): void;
  /** All that is wrong now. */
  troubles(list: readonly PluginTroubleHere[]): void;
  /** Whether so much more fits on the disk, with enough left for everybody else. */
  hasRoom?(bytes: number): boolean;
  hasProgram?(name: string): boolean;
  now?(): number;
  /** For tests: one second of waiting. */
  secondMs?: number;
}

/** Versions that are fetched beside each other. */
const AT_ONCE = 3;
const HOUR = 3_600_000;
/** A hook that runs can still need the files of the version before. */
const STAYS_MS = 600_000;
/** So often in an hour a copy that was changed is put back. */
const PUT_BACK = 3;
const LONGEST_WAIT_SECONDS = 600;
/** So often it may fail before anybody hears of it: a platform that is started anew is away for some seconds. */
const QUIET_TRIES = 3;

class NotGenuine extends Error {}
class NoRoom extends Error {}

const keyOf = (plugin: Pick<PluginToHold, 'id' | 'sha256'>): string => `${plugin.id} ${plugin.sha256}`;

export class PluginCopies {
  private held = new Map<string, PluginToHold>();
  /** What is being fetched, and what waits for its next try. */
  private readonly fetching = new Map<string, Promise<boolean>>();
  private readonly tries = new Map<string, { count: number; words: string; timer: ReturnType<typeof setTimeout> | null }>();
  private readonly changedAt = new Map<string, { times: number[]; words: string }>();
  /** Folders that nobody needs any more, until they go. */
  private readonly leaving = new Map<string, ReturnType<typeof setTimeout>>();
  private clearing: ReturnType<typeof setTimeout> | null = null;
  private isFirst = true;
  private running = 0;
  private readonly queue: Array<() => void> = [];
  private readonly stopped = new AbortController();
  private said = '[]';

  constructor(private readonly o: PluginCopiesOptions) {
    mkdirSync(o.root, { recursive: true });
    // What a program that died left half done
    for (const entry of readdirSync(o.root)) if (entry.startsWith('.')) removeCopies(join(o.root, entry));
  }

  /** For `PluginRuleSource.copyOf`. */
  copyOf(plugin: Pick<PluginToHold, 'name' | 'sha256'>): string | null {
    const path = this.pathOf(plugin);
    return existsSync(path) ? path : null;
  }

  /** What is used from now on. What is missing is fetched, what nobody needs any more goes. */
  async hold(plugins: readonly PluginToHold[]): Promise<void> {
    this.held = new Map(plugins.map((one) => [keyOf(one), one]));
    for (const [key, { timer }] of this.tries) {
      if (this.held.has(key)) continue;
      if (timer) clearTimeout(timer);
      this.tries.delete(key);
    }
    for (const key of this.changedAt.keys()) if (!this.held.has(key)) this.changedAt.delete(key);
    const wanted = new Set(plugins.map(({ sha256 }) => sha256));
    for (const entry of readdirSync(this.o.root)) {
      if (entry.startsWith('.')) continue;
      if (wanted.has(entry)) this.stays(entry);
      else if (this.isFirst) this.drop(entry);
      else if (!this.leaving.has(entry)) this.leaving.set(entry, quietly(() => { this.leaving.delete(entry); this.drop(entry); }, STAYS_MS));
    }
    this.isFirst = false;
    this.tell();
    await Promise.all(plugins.filter((one) => !this.copyOf(one)).map((one) => this.get(one)));
  }

  /** One that somebody installs now: whether it is here. */
  async ready(plugin: PluginToHold): Promise<boolean> {
    this.held.set(keyOf(plugin), plugin);
    this.stays(plugin.sha256);
    return this.copyOf(plugin) !== null || this.get(plugin);
  }

  /** Somebody asked for this one: when it is not here, it will be. */
  want(plugin: PluginToHold): void {
    if (!this.held.has(keyOf(plugin))) void this.ready(plugin);
  }

  /** For `PluginRuleSource.changed`: this copy is not used, and is put back. */
  changed(plugin: PluginToHold): void {
    const key = keyOf(plugin);
    if (!this.held.has(key) || this.fetching.has(key)) return;
    const now = this.now();
    const times = (this.changedAt.get(key)?.times ?? []).filter((at) => now - at < HOUR);
    if (times.length >= PUT_BACK) return;
    this.changedAt.set(key, { times: [...times, now], words: this.changedAt.get(key)?.words ?? '' });
    if (this.clearing) clearTimeout(this.clearing);
    this.clearing = quietly(() => this.tell(), HOUR + 1_000);
    void this.get(plugin);
  }

  stop(): void {
    this.stopped.abort();
    for (const timer of [...[...this.tries.values()].map((one) => one.timer), ...this.leaving.values(), this.clearing]) if (timer) clearTimeout(timer);
  }

  private stays(entry: string): void {
    clearTimeout(this.leaving.get(entry));
    this.leaving.delete(entry);
  }
  private pathOf({ name, sha256 }: Pick<PluginToHold, 'name' | 'sha256'>): string {
    return join(this.o.root, sha256, name);
  }
  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private get(plugin: PluginToHold): Promise<boolean> {
    const key = keyOf(plugin);
    let running = this.fetching.get(key);
    if (!running) {
      const before = this.tries.get(key);
      if (before?.timer) clearTimeout(before.timer);
      running = this.fetchOne(plugin).finally(() => this.fetching.delete(key));
      this.fetching.set(key, running);
    }
    return running;
  }

  private async fetchOne(plugin: PluginToHold): Promise<boolean> {
    const key = keyOf(plugin);
    await this.turn();
    try {
      if (!this.held.has(key) || this.stopped.signal.aborted) return false;
      if (this.o.hasRoom?.(plugin.bytes * 2) === false) throw new NoRoom('There is too little room on the disk.');
      const tar = await this.o.fetch(plugin, this.stopped.signal);
      if (!this.held.has(key) || this.stopped.signal.aborted) return false;
      this.put(plugin, tar);
      this.tries.delete(key);
      this.tell();
      this.o.arrived();
      return true;
    } catch (error) {
      if (!this.held.has(key) || this.stopped.signal.aborted) return false;
      this.later(plugin, error);
      return false;
    } finally {
      this.running--;
      this.queue.shift()?.();
    }
  }

  private async turn(): Promise<void> {
    while (this.running >= AT_ONCE) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.running++;
  }

  /** It lies aside until it is whole and was looked at, and then takes its place in one step. */
  private put(plugin: PluginToHold, tar: Uint8Array): void {
    const aside = join(this.o.root, `.new-${crypto.randomUUID()}`);
    try {
      if (sha256Hex(tar) !== plugin.sha256) throw new NotGenuine('What arrived has another checksum than the version that was taken over.');
      const { name, files } = readPluginBundle(tar);
      if (name !== plugin.name) throw new NotGenuine(`What arrived is called ${name}.`);
      const folder = join(aside, name);
      unpackPluginBundle(files, folder);
      if (computePluginContentHash(folder) !== plugin.contentHash) throw new NotGenuine('The files that arrived are not the ones that were taken over.');
      const at = this.pathOf(plugin);
      if (existsSync(at)) this.noteChanged(plugin, at, files);
      forReadingOnly(aside);
      const old = this.moveAside(plugin.sha256);
      // the folder that is moved has to be one that may be changed
      chmodSync(aside, 0o755);
      renameSync(aside, join(this.o.root, plugin.sha256));
      if (old) removeCopies(old);
    } finally {
      removeCopies(aside);
    }
  }

  /** In one step, so that a program that dies here leaves no copy of which half is there. */
  private moveAside(entry: string): string | null {
    const at = join(this.o.root, entry);
    if (!existsSync(at)) return null;
    const aside = join(this.o.root, `.old-${crypto.randomUUID()}`);
    chmodSync(at, 0o755);
    renameSync(at, aside);
    return aside;
  }
  private drop(entry: string): void {
    const old = this.moveAside(entry);
    if (old) removeCopies(old);
  }

  private noteChanged(plugin: PluginToHold, at: string, files: readonly PluginFile[]): void {
    const note = this.changedAt.get(keyOf(plugin));
    if (!note) return;
    try {
      const own = readPluginContent(at).files;
      const sums = new Map(files.map(({ path, bytes }) => [path, sha256Hex(bytes)]));
      note.words = [...new Set([...sums.keys(), ...own.keys()])].sort().find((path) => own.get(path) !== sums.get(path)) ?? note.words;
    } catch {
      // a file that nobody can read: which one does not matter
    }
  }

  private later(plugin: PluginToHold, error: unknown): void {
    const key = keyOf(plugin);
    const count = (this.tries.get(key)?.count ?? 0) + 1;
    const isOurs = error instanceof NotGenuine || error instanceof NoRoom;
    const words = (isOurs ? error.message : `It could not be fetched: ${error instanceof Error ? error.message : String(error)}`).slice(0, 300);
    const wait = Math.min(LONGEST_WAIT_SECONDS, 5 * 2 ** Math.min(count - 1, 10)) * (this.o.secondMs ?? 1_000);
    const timer = quietly(() => void this.get(plugin), wait);
    this.tries.set(key, { count: isOurs ? Math.max(count, QUIET_TRIES) : count, words, timer });
    this.tell();
  }

  private tell(): void {
    const now = this.now();
    const list: PluginTroubleHere[] = [];
    for (const [key, plugin] of this.held) {
      const { id, number } = plugin;
      const failed = this.tries.get(key);
      const changed = this.changedAt.get(key);
      if (failed && failed.count >= QUIET_TRIES) list.push({ id, number, what: 'not_here', words: failed.words });
      if (changed?.times.some((at) => now - at < HOUR)) list.push({ id, number, what: 'changed', words: changed.words.slice(0, 300) });
      const missing = this.o.hasProgram ? plugin.programs.filter((name) => !this.o.hasProgram!(name)) : [];
      if (missing.length > 0) list.push({ id, number, what: 'program_missing', words: missing.join(', ').slice(0, 300) });
    }
    const said = JSON.stringify(list);
    if (said === this.said) return;
    this.said = said;
    this.o.troubles(list);
  }
}

/** A timer that keeps no program alive. */
function quietly(work: () => void, ms: number): ReturnType<typeof setTimeout> {
  const timer = setTimeout(work, ms);
  timer.unref?.();
  return timer;
}

/** Nobody writes here by mistake. Whoever may change the rights of a file can, so its sum is looked at too. */
function forReadingOnly(path: string): void {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const at = join(path, entry.name);
    if (entry.isDirectory()) forReadingOnly(at);
    else chmodSync(at, isExecutable(at) ? 0o555 : 0o444);
  }
  chmodSync(path, 0o555);
}
const isExecutable = (path: string): boolean => (statSync(path).mode & 0o111) !== 0;

/** Takes a folder away in which folders are for reading only, as copies are: otherwise only the administrator of a computer could. */
export function removeCopies(path: string): void {
  const open = (at: string) => {
    try {
      if (!lstatSync(at).isDirectory()) return;
      chmodSync(at, 0o755);
      for (const entry of readdirSync(at)) open(join(at, entry));
    } catch {
      // it is gone
    }
  };
  open(path);
  rmSync(path, { recursive: true, force: true });
}
