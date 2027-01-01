/**
 * What the agent does for somebody only when they may do it themselves (CTL-3, docs/cloud/roles.md#what-the-agent-may-do-for-somebody).
 *
 * An organisation puts its own roles together from rights, and one of them can leave out merging, the sources or the saved sign-ins of the
 * browser. The gateway keeps the person from the calls; this keeps the agent from doing the same thing for them because they asked. The host knows
 * whose turn it is and what they may do (`setPersonRights`, the cloud runner). Without a host, on the desktop, one person uses the app and nothing is asked.
 *
 * - `merge`: `gh pr merge`, `glab mr merge`, `az repos pr update --status completed`, a merge through the API of GitHub or GitLab, a push that names the
 *   main branch, and a source's tool that merges.
 * - An approval of a change is no right of a person at all: where the host says so (`approvals`, PRQ-9), an agent approves for nobody, and only a rule of the
 *   organisation does, on the platform.
 * - `sources`: every tool of a connected source.
 * - `threads` and `commands`: work that begins by itself later, because the person set a goal for a workstream (AUT-7), and the command that measures it.
 * - `sign_ins`: the browser's saved sign-ins and test accounts, asked by the browser itself (`packages/browser-host`).
 *
 * Like `threadMergeRefusal` it reads the command to stop what a person did not know, not as a sandbox: what the workspace's access may do at the Git
 * server is decided there.
 */
import type { RefusedByRight } from '@nexgile/platform-client';
import { noteRefusedWork } from '../../rule-sets/refused-work.ts';
import { collectShellCommands, commandBaseName, unwrapCommand } from './shell-commands.ts';

export type PersonAct = 'merge' | 'sources' | 'sign_ins' | 'threads' | 'commands';

export interface PersonRights {
  /** The people for whom the session works now; empty when nobody known asked. */
  behind(sessionId: string): readonly string[];
  /** Why it is not done for these people (nobody: for whoever the workspace belongs to), or undefined: it may be. */
  refusal(people: readonly string[], act: PersonAct): string | undefined;
  /** False while nobody knows what holds, such as while the platform does not answer: `refusal` then refuses, and asking again later makes sense. */
  known(): boolean;
  /** Asks once more what holds now. What the host knows can be some seconds old, and a merge cannot be taken back. */
  askNow?(): Promise<void>;
  /** The branches that count as the main one, beside `main` and `master`. */
  mainBranches?(): readonly string[];
  /** PRQ-9: why an agent never approves a change here, whoever asks; undefined: nobody said so. */
  approvals?(): string | undefined;
}

let host: PersonRights | null = null;

/** The cloud runner sets it once; null takes it away (tests). */
export function setPersonRights(next: PersonRights | null): void {
  host = next;
}

/** Why the agent of this session does not do it for whoever it works for now. */
export const personRefusal = (sessionId: string, act: PersonAct): string | undefined => host?.refusal(host.behind(sessionId), act);

/** What a tool call does, as far as the rights of a person go. `source`: the connected source whose tool it is. */
export interface PersonCall {
  command?: unknown;
  source?: string;
  tool?: string;
  input?: Record<string, unknown>;
}

/** To wait for before `personToolRefusal`, and again after somebody was asked: a merge is decided by what holds at that moment. Undefined: nothing to wait for. */
export const rightsOfNow = (call: PersonCall): Promise<void> | undefined => (host?.askNow && merges(call) ? host.askNow() : undefined);

/** For a merge that somebody asked for and that happens later, by itself. */
export async function mayStillMerge(personId: string | undefined): Promise<'yes' | 'no' | 'later'> {
  await host?.askNow?.();
  return stillMay(personId, 'merge');
}

/** For something that somebody asked for and that happens later, by itself: `yes`, `no`, or `later` while nobody knows. */
export function stillMay(personId: string | undefined, act: PersonAct): 'yes' | 'no' | 'later' {
  if (!host?.refusal(personId ? [personId] : [], act)) return 'yes';
  return host.known() ? 'no' : 'later';
}

/** Why this tool call does not run for whoever the session works for, or undefined. */
export function personToolRefusal(sessionId: string, call: PersonCall): string | undefined {
  if (!host) return undefined;
  const never = host.approvals?.();
  if (never && (call.source !== undefined ? toolApproves(call.tool ?? '', call.input ?? {}) : typeof call.command === 'string' && MAY_APPROVE.test(call.command) && approvesChange(call.command))) return never;
  return (call.source === undefined ? undefined : refusedTo(sessionId, 'sources')) ?? (merges(call) ? refusedTo(sessionId, 'merge') : undefined);
}

const merges = (call: PersonCall): boolean => call.source !== undefined
  ? MERGE_TOOL.test(call.tool ?? '')
  : typeof call.command === 'string' && MAY_MERGE.test(call.command) && mergesChange(call.command, host?.mainBranches?.() ?? []);

/** The same for something that is tried now: the administrators read of it. */
function refusedTo(sessionId: string, act: RefusedByRight): string | undefined {
  const refusal = personRefusal(sessionId, act);
  if (refusal) noteRefusedWork({ by: 'right', what: act, sessionId });
  return refusal;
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

/** A tool of a Git server's source that approves a change, such as `approve_merge_request`. */
const APPROVE_TOOL = /(?:^|[_.-])approve[_.-]?(?:pull[_.-]?request|merge[_.-]?request|pr|mr)(?:$|[_.-])/i;
/** One that votes or reviews, whose input says what (`pull_request_review_write` with `event: APPROVE`). */
const REVIEW_TOOL = /pull[_.-]?request|merge[_.-]?request|(?:^|[_.-])(?:pr|mr|reviews?|vote|approvals?)(?:$|[_.-])/i;
const YES = /^\s*(?:approved?|approve-with-suggestions|10|5)\s*$/i;
const toolApproves = (tool: string, input: Record<string, unknown>): boolean =>
  APPROVE_TOOL.test(tool) || (REVIEW_TOOL.test(tool) && ['event', 'state', 'status', 'vote', 'action', 'decision'].some((key) => (typeof input[key] === 'string' || typeof input[key] === 'number') && YES.test(String(input[key]))));

/** What is in every command below. */
const MAY_APPROVE = /approve|vote|\bpr\s+review\b/i;
/** An address that approves by itself, and one that does with a word in what is sent. */
const API_APPROVE = /\/(?:merge_requests|pullrequests|pull-requests)\/\d+\/approve(?:$|[/?])/i;
const API_REVIEW = /(?:^|\/)pulls\/\d+\/reviews(?:$|[/?])|\/pull-requests\/\d+\/participants\/|\b(?:add|submit)PullRequestReview\b/i;
const API_VOTE = /\/pullrequests\/\d+\/reviewers\//i;

/** Whether a command line approves a change at the Git server. */
export function approvesChange(command: string): boolean {
  const saysYes = /\bAPPROVED?\b/.test(command);
  const votesYes = /["']?vote["']?\s*[:=]\s*["']?(?:10|5)\b/i.test(command);
  const asksApi = (args: readonly string[]): boolean => args.some((arg) => API_APPROVE.test(arg) || (saysYes && API_REVIEW.test(arg)) || (votesYes && API_VOTE.test(arg)));
  return collectShellCommands(command).some(({ argv }) => {
    const words = unwrapCommand(argv).argv;
    const [first = '', ...args] = words;
    const name = commandBaseName(first);
    const [group, verb] = args.filter((arg) => !arg.startsWith('-'));
    // `-a` alone, or with other letters: `gh pr review -ab "fine"`
    if (name === 'gh') return (args.includes('pr') && args.includes('review') && args.some((arg) => /^--approve(?:$|=(?!false))/.test(arg) || /^-[a-z]*a/.test(arg))) || (group === 'api' && asksApi(args));
    if (name === 'glab') return (args.includes('mr') && (args.includes('approve') || args.some((arg) => /(?:^|\n)\s*\/approve\b/.test(arg)))) || (group === 'api' && asksApi(args));
    if (name === 'az') return group === 'repos' && verb === 'pr' && args.includes('set-vote') && args.some((arg) => /^(?:--vote=)?approve/i.test(arg));
    return (name === 'curl' || name === 'wget' || name === 'http') && asksApi(args);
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
