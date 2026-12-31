/**
 * What the agent does for somebody only when they may do it themselves (CTL-3, docs/cloud/roles.md#what-the-agent-may-do-for-somebody).
 *
 * An organisation puts its own roles together from rights, and one of them can leave out merging, the sources or the saved sign-ins of the
 * browser. The gateway keeps the person from the calls; this keeps the agent from doing the same thing for them because they asked. The host knows
 * whose turn it is and what they may do (`setPersonRights`, the cloud runner). Without a host, on the desktop, one person uses the app and nothing is asked.
 *
 * - `merge`: `gh pr merge`, `glab mr merge`, `az repos pr update --status completed`, a merge through the API of GitHub or GitLab, a push that names the
 *   main branch, and a source's tool that merges.
 * - `sources`: every tool of a connected source.
 * - `sign_ins`: the browser's saved sign-ins and test accounts, asked by the browser itself (`packages/browser-host`).
 *
 * Like `threadMergeRefusal` it reads the command to stop what a person did not know, not as a sandbox: what the workspace's access may do at the Git
 * server is decided there.
 */
import { collectShellCommands, commandBaseName, unwrapCommand } from './shell-commands.ts';

export type PersonAct = 'merge' | 'sources' | 'sign_ins';

export interface PersonRights {
  /** The people for whom the session works now; empty when nobody known asked. */
  behind(sessionId: string): readonly string[];
  /** Why it is not done for these people (nobody: for whoever the workspace belongs to), or undefined: it may be. */
  refusal(people: readonly string[], act: PersonAct): string | undefined;
  /** False while nobody knows what holds, such as while the platform does not answer: `refusal` then refuses, and asking again later makes sense. */
  known(): boolean;
  /** The branches that count as the main one, beside `main` and `master`. */
  mainBranches?(): readonly string[];
}

let host: PersonRights | null = null;

/** The cloud runner sets it once; null takes it away (tests). */
export function setPersonRights(next: PersonRights | null): void {
  host = next;
}

/** Why the agent of this session does not do it for whoever it works for now. */
export const personRefusal = (sessionId: string, act: PersonAct): string | undefined => host?.refusal(host.behind(sessionId), act);

/** For something that somebody asked for and that happens later, by itself: `yes`, `no`, or `later` while nobody knows. */
export function stillMay(personId: string | undefined, act: PersonAct): 'yes' | 'no' | 'later' {
  if (!host?.refusal(personId ? [personId] : [], act)) return 'yes';
  return host.known() ? 'no' : 'later';
}

/** Why this tool call does not run for whoever the session works for, or undefined. `source`: the connected source whose tool it is. */
export function personToolRefusal(sessionId: string, call: { command?: unknown; source?: string; tool?: string }): string | undefined {
  if (!host) return undefined;
  if (call.source !== undefined) {
    return personRefusal(sessionId, 'sources') ?? (MERGE_TOOL.test(call.tool ?? '') ? personRefusal(sessionId, 'merge') : undefined);
  }
  if (typeof call.command !== 'string' || !MAY_MERGE.test(call.command)) return undefined;
  return mergesChange(call.command, host.mainBranches?.() ?? []) ? personRefusal(sessionId, 'merge') : undefined;
}

/** A tool of a Git server's source that merges a change, such as `merge_pull_request`. */
export const MERGE_TOOL = /(?:^|[_.-])(?:merge|accept|complete)[_.-]?(?:pull[_.-]?request|merge[_.-]?request|pr|mr)(?:$|[_.-])|enable[_.-]?auto[_.-]?merge/i;
/** What is in every command below; the line is taken apart only then. */
const MAY_MERGE = /\b(?:merge|accept|push|completed?|merges|autoMerge|auto-complete)/i;
const API_MERGE = /(?:^|\/)pulls\/\d+\/merge(?:$|[/?])|(?:^|\/)repos\/[^/\s]+\/[^/\s]+\/merges(?:$|[/?])|(?:^|\/)merge_requests\/\d+\/merge(?:$|[/?])|\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeRequestAccept)\b/;

/** Whether a command line brings a change into the main branch at the Git server. */
export function mergesChange(command: string, mainBranches: readonly string[] = []): boolean {
  return collectShellCommands(command).some(({ argv }) => {
    const words = unwrapCommand(argv).argv;
    const [first = '', ...args] = words;
    const name = commandBaseName(first);
    const [group, verb] = args.filter((arg) => !arg.startsWith('-'));
    if (name === 'gh') return (args.includes('pr') && args.includes('merge')) || (group === 'api' && args.some((arg) => API_MERGE.test(arg)));
    if (name === 'glab') return (args.includes('mr') && (args.includes('merge') || args.includes('accept'))) || (group === 'api' && args.some((arg) => API_MERGE.test(arg)));
    if (name === 'az') return group === 'repos' && verb === 'pr' && args.some((arg, i) => /^(?:--auto-complete|--status=completed)$/i.test(arg) || (/^completed$/i.test(arg) && args[i - 1] === '--status'));
    if (name === 'curl' || name === 'wget' || name === 'http') return args.some((arg) => API_MERGE.test(arg));
    return name === 'git' && pushesTo(args, new Set(['main', 'master', ...mainBranches]));
  });
}

/** Options of `git` before its command that take the next word. */
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env']);
/** Options of `git push` that take the next word. */
const PUSH_VALUE_OPTIONS = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--repo']);

function pushesTo(args: readonly string[], branches: ReadonlySet<string>): boolean {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-')) i += GIT_VALUE_OPTIONS.has(args[i]!) ? 2 : 1;
  if (args[i] !== 'push') return false;
  const names: string[] = [];
  for (i += 1; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--all' || arg === '--branches' || arg === '--mirror') return true;
    if (PUSH_VALUE_OPTIONS.has(arg)) i++;
    else if (!arg.startsWith('-')) names.push(arg);
  }
  // the first is the server; `src:dst`, `+src:dst`, and one name for both
  return names.slice(1).some((ref) => branches.has((ref.split(':').pop() ?? '').replace(/^\+/, '').replace(/^refs\/heads\//, '')));
}
