/**
 * THR-16: why a thread's call is refused because it merges. A thread never merges on its own: `gh pr merge` runs only within an hour of the person's
 * **Merge it** on that pull request (`ThreadMergeGrant`), and never with `--admin`, which skips the repository's rules. Every other way is refused
 * always, on each code host: another program, an API, a tool of a source, a line `/merge` in a text for GitLab, a push that asks GitLab to merge.
 * Where the app opens the requests, it merges them too, and the thread has nothing to run.
 *
 * It reads the command to stop mistakes, not as a sandbox. A push is none of this: to which branch a thread may push is asked elsewhere.
 */
import type { ThreadMergeGrant } from '../../threads/pr-watch.ts';
import { commandsOf, mergesPullRequest, mergesRequest, toolMerges } from './person-rights.ts';

const NEVER = 'A thread never merges a pull request or a merge request this way, whoever asks. Say in your report that it is ready: the person merges it, or clicks Merge it on its card.';
const NOT_ALONE = 'A thread never merges a pull request on its own: the person merges it, or clicks Merge it on its card, which allows one gh pr merge of that pull request for an hour. Say in your report that it is ready instead.';

/** `gh pr merge` options that take the next word as their value. */
const VALUE_OPTIONS = new Set(['-R', '--repo', '-b', '--body', '-F', '--body-file', '-t', '--subject', '-A', '--author-email', '--match-head-commit']);

/** What `gh pr merge` names: a number or an address, else null for a branch or nothing (the current branch's). And the repository, when it names one. */
function namedBy(args: readonly string[]): { pr: number | null; repo?: string } {
  let pr: number | null = null;
  let repo: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const given = /^(?:-R=?|--repo=)(.+)$/.exec(arg)?.[1] ?? (arg === '-R' || arg === '--repo' ? args[i + 1] : undefined);
    if (given) repo = given;
    if (VALUE_OPTIONS.has(arg)) i++;
    else if (!arg.startsWith('-') && arg !== 'pr' && arg !== 'merge' && pr === null) {
      const address = /([^/\s]+\/[^/\s]+)\/pull\/(\d+)/.exec(arg);
      pr = Number(address?.[2] ?? /^#?(\d+)$/.exec(arg)?.[1] ?? NaN) || null;
      if (address) repo = address[1];
    }
  }
  return { pr, ...(repo ? { repo } : {}) };
}

/** `https://github.com/Acme/Shop`, `github.com/acme/shop` and `acme/shop` are one. */
const repoName = (text: string): string => text.toLowerCase().replace(/\.git$/, '').split('/').slice(-2).join('/');

export function threadMergeRefusal(command: string, grant: ThreadMergeGrant | undefined, now: number): string | undefined {
  if (!mergesPullRequest(command)) return undefined;
  for (const one of commandsOf(command)) {
    if (!mergesRequest(one, command)) continue;
    if (one.name === 'gh' && one.args.includes('api')) return 'A thread never merges a pull request through gh api. When the person clicks Merge it on its card, merge it with gh pr merge <number>.';
    if (one.name !== 'gh') return NEVER;
    if (!grant || grant.until <= now) return NOT_ALONE;
    if (one.args.some((arg) => /^--admin(?:$|=(?!false))/.test(arg))) return 'gh pr merge --admin skips the repository\'s rules, so a thread never runs it. Merge without it, or say why it cannot be merged.';
    const named = namedBy(one.args);
    const repo = named.repo ?? /\bGH_REPO=["']?([^\s"';]+)/.exec(command)?.[1];
    if (named.pr !== null && named.pr !== grant.pr) return `The person's Merge it allows merging pull request #${grant.pr} only, not #${named.pr}.`;
    if (repo && grant.repo && repoName(repo) !== repoName(grant.repo)) return `The person's Merge it allows merging pull request #${grant.pr} of ${grant.repo} only, not one of ${repo}.`;
  }
  return undefined;
}

/** The same for a tool of a connected source, which no click allows. */
export const threadToolMergeRefusal = (tool: string, input: Record<string, unknown>): string | undefined => (toolMerges(tool, input) ? NEVER : undefined);
