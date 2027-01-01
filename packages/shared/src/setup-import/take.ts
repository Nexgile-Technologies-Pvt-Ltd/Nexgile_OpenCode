/**
 * **Bring your setup** (CLI-9): the taking over. It looks again, writes what a person ticked and saw, and nothing else. The other tool's files are only read.
 *
 * Every file is written whole or not at all (written beside it and put in its place). What is about to be written stands in the record before the first file, so
 * a program that is killed at any moment leaves files that the next look knows: nothing is lost, and nothing is there twice.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from '../utils/guarded-fs.ts';
import { randomBytes } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import type { PermissionsConfigFile } from '../agent/mode-types.ts';
import { samePermissionRule } from '../agent/core/permission-rules.ts';
import { permissionsConfigCache } from '../agent/permissions-config.ts';
import { appendHooksJsonEntries, replaceHooksJsonEntry } from '../hooks/jsonc-edit.ts';
import { forgetIgnoreFile } from '../ignore/files.ts';
import { stripJsonComments } from '../keybindings/format.ts';
import { importKeybindings } from '../keybindings/storage.ts';
import { readMcpServerSecrets, writeMcpServerSecrets, type McpSecretStore, type McpServerSecrets } from '../mcp-config/marketplace.ts';
import { SHELL_SWITCH, isShellSwitchedOffIn } from '../skills/skill-shell.ts';
import { atomicWriteFileSync } from '../utils/files.ts';
import { resolveConfigDir } from '../config/paths.ts';
import { whatRuns } from './convert-files.ts';
import { fingerprint } from './files.ts';
import { editFrontMatter } from './front-matter.ts';
import { lookAtSetup, shownPath, type Looked, type Plan, type PlannedItem, type SetupContext } from './look.ts';
import { readSetupRecord, withSetupLock, writeSetupRecord, type SetupRecord } from './record.ts';
import type { SetupChoice, SetupItem, SetupLook, SetupProblem, SetupSwitchedOff, SetupTaken, SetupTakeResult, SetupWaitingSource } from './types.ts';
import { copyProjectFile } from '../agent/core/project-files.ts';

export interface TakeOptions {
  /** Whether the person may write this (a cloud workspace asks for a right for each kind) */
  mayTake?: (item: SetupItem) => boolean;
  store?: McpSecretStore;
}

const read = (path: string): string => { try { return readFileSync(path, 'utf-8').replace(/^\uFEFF/, ''); } catch { return ''; } };
const write = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); atomicWriteFileSync(path, text); };
/** The number under which the credential store has the keys of a source */
const sourceId = (file: string, name: string): string => `setup-${fingerprint(file, name)}`;

/** What a look says, with the sources that wait for a key */
export async function lookWithSources(context: SetupContext, store?: McpSecretStore): Promise<Looked> {
  const looked = lookAtSetup(context);
  return { ...looked, look: { ...looked.look, waiting: store ? await waitingSources(context, store) : [], switchedOff: switchedOff(context) } };
}

export async function takeSetup(context: SetupContext, choices: readonly SetupChoice[], options: TakeOptions = {}): Promise<SetupTakeResult> {
  const configDir = context.configDir ?? resolveConfigDir();
  return withSetupLock(configDir, async () => {
    const { planned, record } = lookAtSetup(context);
    const taken: SetupTaken[] = [];
    const problems: SetupProblem[] = [];
    const chosen: PlannedItem[] = [];
    for (const choice of new Map(choices.map(entry => [entry.id, entry])).values()) {
      const entry = planned.get(choice.id);
      if (!entry) problems.push({ id: choice.id, reason: 'gone' });
      // It was taken over a moment ago, in another window or with a second press
      else if (entry.item.state === 'same' || entry.item.state === 'here') taken.push({ ...takenOf(entry), wasHere: true });
      else if (!entry.plan) problems.push({ id: choice.id, reason: 'gone' });
      else if (options.mayTake && !options.mayTake(entry.item)) problems.push({ id: choice.id, reason: 'noRight' });
      else if (entry.item.print !== choice.print) problems.push({ id: choice.id, reason: 'changed' });
      else chosen.push(entry);
    }

    const at = new Date().toISOString();
    for (const entry of chosen) record.pending[entry.key] = { wrote: entry.wanted, target: entry.target, at };
    if (chosen.length) writeSetupRecord(configDir, record);
    sweep(chosen.flatMap(({ plan }) => (plan!.kind === 'skill' ? [] : [plan!.path])));

    const done = (entry: PlannedItem): void => {
      record.items[entry.key] = { wrote: entry.wanted, target: entry.target, at };
      delete record.pending[entry.key];
      taken.push(takenOf(entry));
      if (entry.plan?.kind === 'source') {
        const { path, name, secrets } = entry.plan;
        if (secrets.length) record.sources[sourceId(path, name)] = { name, scope: entry.item.scope, file: path, secrets };
        else delete record.sources[sourceId(path, name)];
      }
    };
    const failed = (entry: PlannedItem, error: unknown): void => {
      delete record.pending[entry.key];
      problems.push({ id: entry.item.id, ...whyNotWritten(error as NodeJS.ErrnoException, context.projectRoot, configDir) });
    };
    // What stands together in one file is written with one stroke
    const together = new Map<string, PlannedItem[]>();
    for (const entry of chosen) {
      const { plan } = entry;
      if (plan!.kind === 'file' || plan!.kind === 'skill') {
        try { if (plan!.kind === 'file') write(plan!.path, plan!.text); else writeSkill(plan!); done(entry); } catch (error) { failed(entry, error); }
      } else together.set(`${plan!.kind}\0${plan!.path}`, [...(together.get(`${plan!.kind}\0${plan!.path}`) ?? []), entry]);
    }
    for (const entries of together.values()) {
      try { writeEntries(entries.map(entry => entry.plan!), context); for (const entry of entries) done(entry); } catch (error) { for (const entry of entries) failed(entry, error); }
    }
    // What was there already as we would have written it is known from now on
    let isAdopted = false;
    for (const entry of planned.values()) {
      if (entry.item.state !== 'same' || !entry.plan || record.items[entry.key] || !choices.length) continue;
      record.items[entry.key] = { wrote: entry.wanted, target: entry.target, at };
      isAdopted = true;
    }
    if (chosen.length || isAdopted) writeSetupRecord(configDir, record);
    return { taken, problems, look: (await lookWithSources(context, options.store)).look };
  });
}

const takenOf = ({ item, plan }: PlannedItem): SetupTaken => ({ id: item.id, becomes: item.becomes ?? item.from, ...(plan?.kind === 'source' && plan.secrets.length ? { source: sourceId(plan.path, plan.name) } : {}) });

/** The two reasons a person can do something about are said in words, without the name of the file that is put in place at the end */
export function whyNotWritten(error: NodeJS.ErrnoException, projectRoot: string | undefined, configDir: string): Omit<SetupProblem, 'id'> {
  if (error.code === 'ENOSPC' || error.code === 'EDQUOT') return { reason: 'full' };
  if (!error.path || !['EACCES', 'EPERM', 'EROFS'].includes(error.code ?? '')) return { reason: 'failed', detail: error.message.slice(0, 300) };
  let folder = dirname(error.path);
  while (!existsSync(folder) && dirname(folder) !== folder) folder = dirname(folder);
  return { reason: 'locked', detail: shownPath(folder, projectRoot, configDir) };
}

/** `atomicWriteFileSync` writes beside the file and renames. A program that is killed between the two leaves its half: it goes before the file is written again. */
function sweep(paths: readonly string[]): void {
  for (const folder of new Set(paths.map(dirname))) {
    const ours = new Set(paths.filter(path => dirname(path) === folder).map(path => basename(path)));
    let names: string[];
    try { names = readdirSync(folder); } catch { continue; }
    for (const name of names) {
      const [, file, pid] = /^(.+)\.(\d+)\.[0-9a-f]{12}\.tmp$/.exec(name) ?? [];
      if (!file || !ours.has(file)) continue;
      const path = join(folder, name);
      // Somebody else of this app may be writing the same file right now
      try { if (!isRunning(Number(pid)) || Date.now() - statSync(path).mtimeMs > 60_000) rmSync(path, { force: true }); } catch { /* gone already */ }
    }
  }
}

function isRunning(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** A skill is a folder: it is made beside our skills and put in its place whole */
function writeSkill(plan: Extract<Plan, { kind: 'skill' }>): void {
  const beside = join(dirname(dirname(plan.path)), '.setup-import');
  const make = join(beside, randomBytes(6).toString('hex'));
  try {
    mkdirSync(make, { recursive: true });
    for (const file of plan.files) {
      const target = join(make, ...file.path.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      copyProjectFile(file.from, target);
    }
    atomicWriteFileSync(join(make, 'SKILL.md'), plan.text);
    mkdirSync(dirname(plan.path), { recursive: true });
    if (existsSync(plan.path)) renameSync(plan.path, `${make}-before`);
    renameSync(make, plan.path);
  } finally {
    rmSync(beside, { recursive: true, force: true });
  }
}

/** Entries of one file */
function writeEntries(plans: Plan[], context: SetupContext): void {
  const { path } = plans[0]!;
  const text = read(path);
  switch (plans[0]!.kind) {
    case 'source': {
      const raw = text.trim() ? JSON.parse(stripJsonComments(text)) as Record<string, unknown> : {};
      const servers = { ...(raw.mcpServers as Record<string, unknown> | undefined ?? {}) };
      for (const plan of plans) if (plan.kind === 'source') servers[plan.name] = plan.entry;
      write(path, `${JSON.stringify({ ...raw, mcpServers: servers }, null, 2)}\n`);
      return;
    }
    case 'hook': {
      let next = text;
      const added: Array<Record<string, unknown>> = [];
      for (const plan of plans) {
        if (plan.kind !== 'hook') continue;
        for (const script of plan.scripts) {
          mkdirSync(dirname(script.path), { recursive: true });
          copyProjectFile(script.from, script.path);
        }
        const entry = { id: plan.id, ...plan.entry, enabled: false };
        const replaced = next.trim() ? replaceHooksJsonEntry(next, plan.id, entry) : null;
        if (replaced === null) added.push(entry);
        else next = replaced;
      }
      write(path, added.length ? appendHooksJsonEntries(next, added) : next);
      return;
    }
    case 'rule': {
      const raw = text.trim() ? JSON.parse(stripJsonComments(text)) as PermissionsConfigFile : {};
      let rules = raw.rules ?? [];
      for (const plan of plans) if (plan.kind === 'rule') rules = [...rules.filter(rule => !samePermissionRule({ ...rule, effect: plan.rule.effect }, plan.rule)), plan.rule];
      write(path, `${JSON.stringify({ ...raw, rules }, null, 2)}\n`);
      permissionsConfigCache.invalidateWorkspace(context.workspaceRoot);
      return;
    }
    case 'ignore': {
      const lines = plans.flatMap(plan => (plan.kind === 'ignore' ? [plan.line] : []));
      write(path, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${lines.join('\n')}\n`);
      forgetIgnoreFile(path);
      return;
    }
    case 'key': {
      const keys = plans.flatMap(plan => (plan.kind === 'key' ? [plan] : []));
      importKeybindings(keys.map(plan => ({ command: plan.command, key: plan.hotkey })), [], path, keys.flatMap(plan => (plan.instead ? [{ command: plan.instead, key: plan.hotkey }] : [])));
    }
  }
}

// ---------------------------------------------------------------------------
// Keys of sources, and commands that were read
// ---------------------------------------------------------------------------

const isFor = (context: SetupContext, source: SetupRecord['sources'][string]): boolean => source.scope === 'person' || (context.projectRoot !== undefined && source.file === join(context.projectRoot, '.nexgile', 'mcp.json'));

function serverIn(file: string, name: string): boolean {
  try { return name in ((JSON.parse(stripJsonComments(read(file))) as { mcpServers?: Record<string, unknown> }).mcpServers ?? {}); } catch { return false; }
}

/** Sources that were taken over and had keys: which, and which of the keys are here by now */
export async function waitingSources(context: SetupContext, store: McpSecretStore): Promise<SetupWaitingSource[]> {
  const { sources } = readSetupRecord(context.configDir ?? resolveConfigDir());
  const out: SetupWaitingSource[] = [];
  for (const [id, source] of Object.entries(sources)) {
    if (!isFor(context, source) || !serverIn(source.file, source.name)) continue;
    const have = await readMcpServerSecrets(store, id);
    out.push({ id, name: source.name, scope: source.scope, secrets: source.secrets.map(secret => ({ ...secret, isSet: Boolean((have[secret.place] ?? {})[secret.name]) })) });
  }
  return out;
}

/** Keys that a person typed go to the credential store, which gives them to the source when it starts */
export async function setSourceKeys(context: SetupContext, id: string, values: ReadonlyArray<{ place: string; name: string; value: string }>, store: McpSecretStore): Promise<SetupWaitingSource[]> {
  const configDir = context.configDir ?? resolveConfigDir();
  return withSetupLock(configDir, async () => {
    const source = readSetupRecord(configDir).sources[id];
    if (!source || !isFor(context, source) || !serverIn(source.file, source.name)) throw new Error('This source is no longer here.');
    const have: McpServerSecrets = await readMcpServerSecrets(store, id);
    const next = { env: { ...have.env }, headers: { ...have.headers }, fill: { ...have.fill } };
    for (const { place, name, value } of values) {
      const secret = source.secrets.find(entry => entry.place === place && entry.name === name);
      if (!secret) throw new Error(`"${name}" is not a key of this source.`);
      if (value.trim()) next[secret.place][name] = secret.place === 'headers' && name.toLowerCase() === 'authorization' && !/\s/.test(value.trim()) ? `Bearer ${value.trim()}` : value.trim();
    }
    await writeMcpServerSecrets(store, id, next);
    return waitingSources(context, store);
  });
}

/** Commands and skills that were taken over with commands of a shell in them, and that nobody has let run yet */
export function switchedOff(context: SetupContext): SetupSwitchedOff[] {
  const configDir = context.configDir ?? resolveConfigDir();
  const own = context.projectRoot === undefined ? undefined : join(context.projectRoot, '.nexgile');
  const out: SetupSwitchedOff[] = [];
  for (const { target } of Object.values(readSetupRecord(configDir).items)) {
    const scope = own !== undefined && isInFolder(target, own) ? 'repository' as const : isInFolder(target, configDir) ? 'person' as const : null;
    if (!scope || target.includes('#')) continue;
    const kind = target.endsWith('.md') ? 'command' as const : 'skill' as const;
    const path = kind === 'skill' ? join(target, 'SKILL.md') : target;
    const text = read(path);
    if (isShellSwitchedOffIn(text)) out.push({ id: fingerprint(path).slice(0, 16), kind, scope, name: basename(target).replace(/\.md$/, ''), path, text: whatRuns(text).join('\n'), print: fingerprint(text).slice(0, 16) });
  }
  return out;
}

const isInFolder = (path: string, folder: string): boolean => { const inner = relative(folder, path); return inner !== '' && !inner.startsWith('..') && !isAbsolute(inner); };

/** A person read the commands of a command or a skill, and lets them run from now on. `print` is that of the text they read. */
export async function letCommandsRun(context: SetupContext, id: string, print: string): Promise<SetupSwitchedOff[]> {
  return withSetupLock(context.configDir ?? resolveConfigDir(), () => {
    const entry = switchedOff(context).find(item => item.id === id);
    if (!entry) throw new Error('This is no longer here.');
    if (entry.print !== print) throw new Error('This file has changed since you read it. Look at it again.');
    write(entry.path, editFrontMatter(read(entry.path), { remove: [SHELL_SWITCH] }));
    return switchedOff(context);
  });
}
