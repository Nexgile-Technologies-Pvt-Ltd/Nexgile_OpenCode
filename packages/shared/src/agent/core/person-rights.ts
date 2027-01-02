/**
 * What the agent does for somebody only when they may do it themselves (CTL-3, docs/cloud/roles.md#what-the-agent-may-do-for-somebody).
 *
 * An organisation puts its own roles together from rights, and one of them can leave out merging, the sources or the saved sign-ins of the
 * browser. The gateway keeps the person from the calls; this keeps the agent from doing the same thing for them because they asked. The host knows
 * whose turn it is and what they may do (`setPersonRights`, the cloud runner). Without a host, on the desktop, one person uses the app and nothing is asked.
 *
 * - `merge`: `gh pr merge`, `glab mr merge`, `az repos pr update --status completed`, a merge through the API of GitHub, GitLab, Azure DevOps or
 *   Bitbucket, a line `/merge` in what goes to GitLab, a push that names the main branch or asks GitLab to merge, and a source's tool that merges.
 * - An approval of a change is no right of a person at all: where the host says so (`approvals`, PRQ-9), an agent approves for nobody, and only a rule of the
 *   organisation does, on the platform.
 * - `sources`: every tool of a connected source, and what the app's own tools read of one (its resources and prompts).
 * - `threads` and `commands`: work that begins by itself later, because the person set a goal for a workstream (AUT-7), and the command that measures it.
 * - `sign_ins`: the browser's saved sign-ins and test accounts, asked by the browser itself (`packages/browser-host`).
 *
 * Like `threadMergeRefusal` it reads the command to stop what a person did not know, not as a sandbox: what the workspace's access may do at the Git
 * server is decided there.
 */
import type { RefusedByRight } from '@nexgile/platform-client';
import { noteRefusedWork } from '../../rule-sets/refused-work.ts';
import { withoutPercentSigns, withPlainAddresses } from '../../sources/api-call.ts';
import { ordersApproval, ordersMerge } from '../../threads/quick-actions.ts';
import { collectShellCommands, commandBaseName, isOpenWord, unwrapCommand, withoutQuotes } from './shell-commands.ts';

export type PersonAct = 'merge' | 'sources' | 'sign_ins' | 'threads' | 'commands';

export interface PersonRights {
  /** The people for whom the session works now; empty when nobody known asked. */
  behind(sessionId: string): readonly string[];
  /** Why it is not done for these people (nobody: for whoever the workspace belongs to), or undefined: it may be. */
  refusal(people: readonly string[], act: PersonAct): string | undefined;
  /** False while nobody knows what holds, such as while the platform does not answer: `refusal` then refuses, and asking again later makes sense. */
  known(): boolean;
  /** Asks once more what holds now for these people. What the host knows can be some seconds old, and a merge cannot be taken back. */
  askNow?(people: readonly string[]): Promise<void>;
  /** Whether the host has not heard of one of them yet: they came a moment ago, and are not refused before it asked. */
  isNew?(people: readonly string[]): boolean;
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

/**
 * To wait for before `personToolRefusal`, and again after somebody was asked: a merge is decided by what holds at that moment, and so is a source for somebody
 * of whom the host has not heard yet. Undefined: nothing to wait for.
 */
export const rightsOfNow = (sessionId: string, call: PersonCall): Promise<void> | undefined =>
  host?.askNow && (merges(call) || (call.source !== undefined && host.isNew?.(host.behind(sessionId)))) ? host.askNow(host.behind(sessionId)) : undefined;

/** For a merge that somebody asked for and that happens later, by itself. */
export async function mayStillMerge(personId: string | undefined): Promise<'yes' | 'no' | 'later'> {
  await host?.askNow?.(personId ? [personId] : []);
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
  if (never && (call.source !== undefined ? toolApproves(call.tool ?? '', call.input ?? {}) : typeof call.command === 'string' && mayApprove(call.command) && approvesChange(call.command))) return never;
  return (call.source === undefined ? undefined : refusedTo(sessionId, 'sources')) ?? (merges(call) ? refusedTo(sessionId, 'merge') : undefined);
}

/** Whether it merges a change, has it merged later by itself, or brings one into the main branch. */
export const merges = (call: PersonCall): boolean => call.source !== undefined
  ? toolMerges(call.tool ?? '', call.input ?? {}) || toolWritesToMain(call.tool ?? '', call.input ?? {}, host?.mainBranches?.())
  : typeof call.command === 'string' && mergesChange(call.command, host?.mainBranches?.() ?? []);

/** The same for something that is tried now: the administrators read of it. */
function refusedTo(sessionId: string, act: RefusedByRight): string | undefined {
  const refusal = personRefusal(sessionId, act);
  if (refusal) noteRefusedWork({ by: 'right', what: act, sessionId });
  return refusal;
}

/** A tool of a Git server's source that merges a change, such as `merge_pull_request`. */
const MERGE_TOOL = /(?:^|[_.-])(?:merge|accept|complete)[_.-]?(?:pull[_.-]?request|merge[_.-]?request|pr|mr)(?:$|[_.-])|enable[_.-]?auto[_.-]?merge|(?:^|[_.-])(?:enqueue[_.-]?(?:pull|merge|pr|mr)|(?:add|put|start|join|enter)[_.-]?(?=to|in|pull|merge|pr|mr)[a-z_.-]*?merge[_.-]?(?:train|queue))/i;
/** One that changes a pull request, whose input can say that it is completed, or completes by itself. */
const REQUEST_TOOL = /pull[_.-]?request|merge[_.-]?request|(?:^|[_.-])(?:pr|mr)(?:$|[_.-])/i;
/** One whose text goes to a pull request or an issue, where GitLab takes a line such as `/merge` as an order. */
const TEXT_TOOL = /pull[_.-]?request|merge[_.-]?request|(?:^|[_.-])(?:pr|mr|notes?|discussions?|comments?|threads?|reply)(?:$|[_.-])/i;
/** What is in every command below; the line is taken apart only then. */
const MAY_MERGE = /\b(?:merge|accept|push|completed?|contents|commits|files|refs|src|updateRefs?|createCommitOnBranch|enqueuePullRequest)|auto-?(?:merge|complete)|\b[pm]r\s[^\n;|&]*[$`{]/i;
const mayMerge = (command: string): boolean => MAY_MERGE.test(withoutPercentSigns(withoutQuotes(command)));
/** A call of an API that merges by itself: of GitHub, GitLab (also into a merge train, which merges when the turn comes) and Bitbucket. */
const API_MERGE = /(?:^|\/)pulls\/\d+\/merge(?:$|[/?])|(?:^|\/)repos\/[^/\s]+\/[^/\s]+\/merges(?:$|[/?])|(?:^|\/)merge_requests\/\d+\/merge(?:$|[/?])|(?:^|\/)merge_trains\/merge_requests\/\d+(?:$|[/?])|(?:^|\/)pull-?requests\/\d+\/merge(?:$|[/?])/i;
const MUTATION_MERGES = /\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeBranch|mergeRequestAccept)\b/;
/** A call about one pull request of Azure DevOps, which merges when what is sent says so. */
const API_AZURE = /\/pullrequests\/\d+(?:$|\?)/i;
const AZURE_COMPLETES = /["']?status["']?\s*[:=]\s*["']?completed\b|\bautoCompleteSetBy\b/i;
/** A call whose text GitLab reads for orders. */
const API_TEXT = /(?:^|\/)merge_requests(?:\/\d+(?:\/(?:notes|discussions|draft_notes)(?:\/[^\s?]*)?)?)?(?:$|\?)|\b(?:createNote|createDiffNote|createDiscussion|updateNote|mergeRequestUpdate|mergeRequestCreate)\b/;
const isGraph = (address: string): boolean => /(?:^|\/)graphql(?:$|[/?])/i.test(address);

/** Whether a call of a Git server's API merges. `words`: the address and what else the call says; `sent`: all that goes along. */
const apiMerges = (words: readonly string[], sent: string): boolean => {
  const read = withPlainAddresses(words);
  return read.some((word) => API_MERGE.test(word)
    || (isGraph(word) && MUTATION_MERGES.test(sent))
    || (API_AZURE.test(word) && AZURE_COMPLETES.test(sent)))
    || (read.some((word) => API_TEXT.test(word)) && (words.some(ordersMerge) || ordersMerge(sent)));
};

/** What GitLab is asked with a push: to merge as soon as the checks pass (https://docs.gitlab.com/topics/git/commit/#push-options). */
const PUSH_MERGES = /\bmerge_request\.(?:merge_when_pipeline_succeeds|auto_merge)\b/i;

/** The text of a merge request that a push opens, where GitLab looks for orders. */
const DESCRIBES = /\bmerge_request\.description=/i;
/** The same from a variable that Git reads its settings from. */
const SET_IN_LINE = /\bGIT_CONFIG_(?:VALUE_\d+|PARAMETERS)=[^\n;&|]*\bmerge_request\.(?:merge_when_pipeline_succeeds|auto_merge)\b/i;

/** A call of an API that changes a branch without Git: a file, a commit, or where the branch stands. */
const API_BRANCH = /(?:^|\/)(?:git\/refs(?:$|[/?])|contents\/|repository\/(?:commits|files)(?:$|[/?])|pushes(?:$|\?)|refs(?:$|\?)|src(?:$|\?))|\b(?:createCommitOnBranch|updateRefs?)\b/;
const WRITES = /^(?:-X|--request=|--method=)?(?:POST|PUT|PATCH|DELETE)$/i;
/** Options that send something: `gh`, `glab` and `curl` then change something, without a method. */
const SENDS = /^(?:-f|-F|-d|--field|--raw-field|--form|--input|--data(?:-\w+)?|--json|--post-data|--body-data)(?:=|$)|^-[fFd]./;

const writesThroughApi = (args: readonly string[]): boolean => args.some((arg) => API_BRANCH.test(arg)) && args.some((arg) => WRITES.test(arg) || SENDS.test(arg));

function writesToBranch(words: readonly string[], branches: readonly string[]): boolean {
  const args = withPlainAddresses(words);
  if (!writesThroughApi(args)) return false;
  const sent = args.join('\n');
  const named = branches.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(String.raw`\bgit/refs/heads/(?:${named})(?=$|[\s?])|["']?\b(?:branch|branchName|ref|name)["']?\s*[:=]\s*["']?(?:refs/heads/)?(?:${named})(?=$|["'\s,&}])`, 'm').test(sent)
    // GitHub takes the main branch when none is named
    || (args.some((arg) => /(?:^|\/)repos\/[^/\s]+\/[^/\s]+\/contents\//.test(arg)) && !/\bbranch\b["']?\s*[:=]/.test(sent));
}

/** Whether a tool of a connected source merges a change, or has it merged later by itself. */
export function toolMerges(tool: string, input: Record<string, unknown>): boolean {
  if (MERGE_TOOL.test(tool)) return true;
  const set = (key: RegExp, value: RegExp): boolean => Object.entries(input).some(([name, given]) => key.test(name) && (typeof given === 'string' || typeof given === 'boolean') && value.test(String(given)));
  if (REQUEST_TOOL.test(tool) && (set(/^status$/i, /^completed$/i) || set(/^(?:set)?auto[_-]?(?:complete|merge)$/i, /^true$/i))) return true;
  const sent = JSON.stringify(input);
  // a source that is the API of a Git server: an address, and what goes there
  return (TEXT_TOOL.test(tool) && ordersMerge(sent)) || (typeof input.path === 'string' && apiMerges([input.path], sent));
}

/** One that puts files into a repository without Git, such as `push_files`. */
const FILE_TOOL = /(?:push|create|update|delete|put|write)[_.-]?(?:(?:or|and)[_.-]?update[_.-]?)?(?:files?|commits?)(?:$|[_.-])/i;
/** The branch that it names; '' when it names a repository and no branch, which is then the main one; null for a tool that is about other files. */
function branchOfFileTool(tool: string, input: Record<string, unknown>): string | null {
  if (!FILE_TOOL.test(tool)) return null;
  const branch = ['branch', 'branchName', 'branch_name', 'ref'].map((key) => input[key]).find((given) => typeof given === 'string' && given !== '');
  if (typeof branch === 'string') return branch.replace(/^refs\/heads\//, '');
  return Object.keys(input).some((key) => /^(?:repo(?:sitory)?|project)(?:[_-]?(?:id|name|slug|path))?$/i.test(key)) ? '' : null;
}
const asksGitApi = (input: Record<string, unknown>): string[] | null => (typeof input.path === 'string' && typeof input.method === 'string' ? [input.path, input.method, JSON.stringify(input)] : null);

/** Whether a tool of a connected source changes the main branch without Git. */
export function toolWritesToMain(tool: string, input: Record<string, unknown>, mainBranches: readonly string[] = []): boolean {
  const branches = ['main', 'master', ...mainBranches];
  const asked = asksGitApi(input);
  if (asked && writesToBranch(asked, branches)) return true;
  const branch = branchOfFileTool(tool, input);
  return branch !== null && (branch === '' || branches.includes(branch));
}

/** Whether a tool of a connected source brings commits to a Git server without Git, to any branch. */
export function toolWritesCommits(tool: string, input: Record<string, unknown>): boolean {
  const asked = asksGitApi(input);
  return (asked !== null && writesThroughApi(withPlainAddresses(asked))) || branchOfFileTool(tool, input) !== null;
}

/** The simple commands of a line, with the name of each program and its words. */
export const commandsOf = (command: string): { name: string; args: string[] }[] => collectShellCommands(command).map(({ argv }) => {
  const [first = '', ...args] = unwrapCommand(argv).argv;
  return { name: commandBaseName(first), args };
});
const WEB = new Set(['curl', 'wget', 'http', 'https', 'xh']);

/** Whether one command merges a pull request at the Git server, or has it merged later by itself. `line`: all of the line, which can hold what is sent. */
export function mergesRequest({ name, args }: { name: string; args: readonly string[] }, line = ''): boolean {
  const [group, verb] = args.filter((arg) => !arg.startsWith('-'));
  const ordered = (): boolean => args.some(ordersMerge) || ordersMerge(line);
  const asksApi = (): boolean => apiMerges(args, line || args.join(' '));
  // `gh pr $WHAT 7`: nobody can read whether it merges
  const unread = (of: string): boolean => args.includes(of) && isOpenWord(args[args.indexOf(of) + 1] ?? '');
  if (name === 'gh') return (args.includes('pr') && args.includes('merge')) || unread('pr') || (group === 'api' && asksApi());
  if (name === 'glab') return unread('mr') || (args.includes('mr') && (args.includes('merge') || args.includes('accept') || (/^(?:note|comment|create|new|update|for)$/.test(verb ?? '') && ordered()))) || (group === 'api' && asksApi());
  if (name === 'az') {
    if (group === 'rest') return asksApi();
    return group === 'repos' && verb === 'pr' && args.some((arg, i) => /^--status=completed$/i.test(arg) || (/^completed$/i.test(arg) && args[i - 1] === '--status') || /^--auto-complete=true$/i.test(arg) || (arg === '--auto-complete' && !/^false$/i.test(args[i + 1] ?? '')));
  }
  if (WEB.has(name)) return asksApi();
  // `git config push.pushOption …` sends it along with every push after it, a variable of the line (`GIT_CONFIG_VALUE_0=…`) with this one, and a description can order it
  return name === 'git' && ((args.includes('push') && (args.some((arg) => PUSH_MERGES.test(arg) || (DESCRIBES.test(arg) && ordersMerge(arg))) || SET_IN_LINE.test(line))) || (args.includes('config') && args.some((arg) => PUSH_MERGES.test(arg))));
}

/** Whether a command line merges a pull request at the Git server: `mergesChange` without what goes to the main branch directly. */
export const mergesPullRequest = (command: string): boolean => mayMerge(command) && commandsOf(command).some((one) => mergesRequest(one, command));

const asksApiOf = ({ name, args }: { name: string; args: readonly string[] }): boolean => WEB.has(name) || ((name === 'gh' || name === 'glab') && args.includes('api'));
/** Whether a command line brings commits to a Git server through its API, to any branch. */
export const writesCommits = (command: string): boolean => mayMerge(command) && commandsOf(command).some((one) => asksApiOf(one) && writesThroughApi(withPlainAddresses(one.args)));

/** Whether a command line brings a change into the main branch at the Git server. */
export function mergesChange(command: string, mainBranches: readonly string[] = []): boolean {
  if (!mayMerge(command)) return false;
  const branches = ['main', 'master', ...mainBranches];
  return commandsOf(command).some((one) => mergesRequest(one, command)
    || (one.name === 'git' && pushesTo(one.args, new Set(branches)))
    || (asksApiOf(one) && writesToBranch(one.args, branches)));
}

/** A tool of a Git server's source that approves a change, such as `approve_merge_request`. */
const APPROVE_TOOL = /(?:^|[_.-])approve[_.-]?(?:pull[_.-]?request|merge[_.-]?request|pr|mr)(?:$|[_.-])/i;
/** One that votes or reviews, whose input says what (`pull_request_review_write` with `event: APPROVE`). */
const REVIEW_TOOL = /pull[_.-]?request|merge[_.-]?request|(?:^|[_.-])(?:pr|mr|reviews?|vote|approvals?)(?:$|[_.-])/i;
const YES = /^\s*(?:approved?|approve-with-suggestions|10|5)\s*$/i;
/** What is in every command that approves. */
const MAY_APPROVE = /approve|vote|\bpr\s+review\b/i;
const mayApprove = (command: string): boolean => MAY_APPROVE.test(withoutPercentSigns(withoutQuotes(command)));
/** An address that approves by itself, and one that does with a word in what is sent. */
const API_APPROVE = /\/(?:merge_requests|pullrequests|pull-requests)\/\d+\/approve(?:$|[/?])/i;
const API_REVIEW = /(?:^|\/)pulls\/\d+\/reviews(?:$|[/?])|\/pull-requests\/\d+\/participants\/|\b(?:add|submit)PullRequestReview\b/i;
const API_VOTE = /\/pullrequests\/\d+\/reviewers\//i;

/** Whether a call of a Git server's API approves, as `apiMerges`. */
function apiApproves(words: readonly string[], sent: string): boolean {
  const saysYes = /\bAPPROVED?\b/.test(sent);
  const votesYes = /["']?vote["']?\s*[:=]\s*["']?(?:10|5)\b/i.test(sent);
  const read = withPlainAddresses(words);
  return read.some((word) => API_APPROVE.test(word) || (saysYes && API_REVIEW.test(word)) || (votesYes && API_VOTE.test(word)))
    || (read.some((word) => API_TEXT.test(word)) && (words.some(ordersApproval) || ordersApproval(sent)));
}

function toolApproves(tool: string, input: Record<string, unknown>): boolean {
  const sent = JSON.stringify(input);
  return APPROVE_TOOL.test(tool)
    || (REVIEW_TOOL.test(tool) && ['event', 'state', 'status', 'vote', 'action', 'decision'].some((key) => (typeof input[key] === 'string' || typeof input[key] === 'number') && YES.test(String(input[key]))))
    || (TEXT_TOOL.test(tool) && ordersApproval(sent))
    || (typeof input.path === 'string' && apiApproves(isGraph(input.path) ? [input.path, sent] : [input.path], sent));
}

/** Whether a command line approves a change at the Git server. */
export function approvesChange(command: string): boolean {
  const ordered = (args: readonly string[]): boolean => args.some(ordersApproval) || ordersApproval(command);
  const asksApi = (args: readonly string[]): boolean => apiApproves(args, command);
  return commandsOf(command).some(({ name, args }) => {
    const [group, verb] = args.filter((arg) => !arg.startsWith('-'));
    // `-a` alone, or with other letters: `gh pr review -ab "fine"`
    if (name === 'gh') return (args.includes('pr') && args.includes('review') && args.some((arg) => /^--approve(?:$|=(?!false))/.test(arg) || /^-[a-z]*a/.test(arg))) || (group === 'api' && asksApi(args));
    if (name === 'glab') return (args.includes('mr') && (args.includes('approve') || ordered(args))) || (group === 'api' && asksApi(args));
    if (name === 'az') return group === 'repos' && verb === 'pr' && args.includes('set-vote') && args.some((arg) => /^(?:--vote=)?approve/i.test(arg));
    if (name === 'git') return args.includes('push') && args.some((arg) => DESCRIBES.test(arg) && ordersApproval(arg));
    return WEB.has(name) && asksApi(args);
  });
}

/** Options of `git` before its command that take the next word. */
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix', '--attr-source']);
/** Options of `git push` that take the next word. */
const PUSH_VALUE_OPTIONS = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--repo']);

function pushesTo(args: readonly string[], branches: ReadonlySet<string>): boolean {
  let i = 0;
  while (i < args.length && args[i]!.startsWith('-')) i += GIT_VALUE_OPTIONS.has(args[i]!) ? 2 : 1;
  // `git subtree push --prefix=app origin main`
  if (args[i] === 'subtree') i += args.slice(i).indexOf('push');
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
