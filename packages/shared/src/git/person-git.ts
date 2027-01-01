/**
 * PRQ-6: whose name stands on what a session commits and on the pull requests it opens, for a workspace whose organisation chose
 * it (docs/security/person-git-tokens.md). The cloud runner decides it for each Git server (`person-git/` there) and gives the
 * session's commands what follows from it; the session manager says for whom a turn works and shows the person what is missing.
 * Without a host (the desktop) a session uses the Git of the computer.
 *
 * Browser-safe: no Node imports.
 */

/** What starts work with no person in front of it: a schedule, an event, or a token of the organisation. */
export const NO_PERSON_STARTS = ['schedule', 'event', 'service'] as const;
export type NoPersonStart = (typeof NO_PERSON_STARTS)[number];

/** For whom a session works at this moment (server-core `turn-persons.ts`). */
export type GitTurnPerson = { kind: 'person'; id: string } | { kind: 'several' } | { kind: 'nobody'; start?: NoPersonStart };

/**
 * Why our bot does it although the organisation chose the person: nobody known asked (`no_person`, or what started it), two people
 * asked together, they linked no account, they are not in the workspace now, or nobody can sign in at this server from here.
 */
export const BOT_REASONS = ['no_person', ...NO_PERSON_STARTS, 'several', 'not_linked', 'away', 'no_sign_in'] as const;
export type BotReason = (typeof BOT_REASONS)[number];
export const isNoPerson = (why: BotReason | null): boolean => why === 'no_person' || (NO_PERSON_STARTS as readonly (string | null)[]).includes(why);
/** Why nothing is done at all: also an access that works no more, and a session that does not work now. */
export type NobodyReason = BotReason | 'ended' | 'sso' | 'idle';

export type ActingName =
  /** `beside`: the name of the person whom its commits name as well. */
  | { as: 'bot'; why: BotReason | null; beside?: string }
  | { as: 'person'; login: string; name: string }
  | { as: 'nobody'; why: NobodyReason };

export type ActingAt = ActingName & {
  provider: 'github' | 'gitlab' | 'azure_devops' | 'bitbucket';
  /** The server's name: `github.com`, `dev.azure.com/contoso`. */
  host: string;
  /** CTL-5: our bot pushes there only what the person may push, and their account, which says so, is there. */
  hasAccount?: boolean;
};

/** What the person can do themselves about a "nobody": link an account, or link it again. */
export type AccountNeed = Extract<NobodyReason, 'not_linked' | 'ended' | 'sso'>;
export const isAccountNeed = (why: NobodyReason | null): why is AccountNeed => why === 'not_linked' || why === 'ended' || why === 'sso';

export const GIT_SERVER_NAMES: Record<ActingAt['provider'], string> = { github: 'GitHub', gitlab: 'GitLab', azure_devops: 'Azure DevOps', bitbucket: 'Bitbucket' };

/** What a session's work waits for. */
export interface AccountAsk {
  sessionId: string;
  personId: string;
  provider: ActingAt['provider'];
  /** As in `ActingAt`: no other server of the workspace has it. */
  host: string;
  needs: AccountNeed;
  /** Where they link it. */
  page: string;
  /** CTL-5: a push of our bot waits for it, which pushes only what they may push themselves. */
  isBots?: boolean;
}

/** Whose name a pull request has, and for our bot why: its card says it. */
export type PullRequestName = { as: 'person'; name: string } | { as: 'bot'; why?: BotReason; beside?: string };
/** For whom a pull request was opened: who works in a session, or who pressed a button. */
export type OpenedFor = { sessionId: string } | { personId: string };

export interface PersonGitSession {
  id: string;
  /** Its commands run with hooks of their own (a thread's), which read what `coAuthor` and `noCommit` say. */
  hasHooks: boolean;
  /** For whom it works now; asked again at each use, since somebody else may write into a running turn. */
  person: () => GitTurnPerson;
  /** The folders that it works in, and the chat that people see: of a helper of an agent, the one that it helps. */
  place: () => { folders: string[]; chat: { id: string; title?: string } };
}

export interface PersonGitHost {
  /** Before a turn: what its commands find is ready when this resolves. Never throws. Empty: as without this. */
  turnBegins(session: PersonGitSession): Promise<ActingAt[]>;
  /** Somebody else wrote into the running turn. */
  turnChanged(sessionId: string): void;
  turnEnded(sessionId: string): void;
  /** The session was deleted. */
  forget(sessionId: string): void;
  /** The environment that leads the session's commands there; `env` is what they have so far. */
  commandEnv(sessionId: string, env: Readonly<Record<string, string | undefined>>): Record<string, string>;
  /** The environment for Git that the app runs because this person pressed a button. Empty: as without this. */
  handsOf(personId: string): Promise<Record<string, string>>;
  /**
   * What Git that the app runs by itself, or for somebody whom it does not know, gets besides `env`: a commit has the name that it had
   * without this, and is signed where the organisation signs (PRQ-7). Never throws. Empty: as without this.
   */
  ownEnv(env: Readonly<Record<string, string | undefined>>): Promise<Record<string, string>>;
  /** Null: nothing is known of it, or the organisation did not ask for the name of a person. `isBots`: the Git server says that a bot opened it. */
  openedAs(by: OpenedFor, pull: { url: string; head: string; isBots?: boolean }): PullRequestName | null;
  /** A command was refused because an account is missing, and later that it is there. Returns a function that stops it. */
  onAsk(listener: (ask: AccountAsk, state: 'needed' | 'there') => void): () => void;
}

/** The setting of a session's Git that names who is beside the bot (`Name <address>`), and the one that says why nothing is committed. */
export const CO_AUTHOR_SETTING = 'nexgile.coAuthor';
export const NO_COMMIT_SETTING = 'nexgile.noCommit';

const NEEDS: Record<AccountNeed, string> = {
  not_linked: 'has no account linked at',
  ended: 'has to link their account again at',
  sso: 'has to sign in through the provider of their organisation, by linking their account again at',
};

/** What the agent is told with the turn that begins, or null: then it commits, pushes and opens pull requests as ever. */
export function personGitNote(at: readonly ActingAt[]): string | null {
  const lines = at.flatMap((one) => {
    if (one.as !== 'nobody') return [];
    const server = GIT_SERVER_NAMES[one.provider];
    if (isAccountNeed(one.why)) {
      return [`Commits and pull requests at ${server} stand in the name of the person who asked, and this person ${NEEDS[one.why]} ${server}. Do the work all the same. When you come to ${one.why === 'not_linked' ? 'a commit, a push' : 'a push'} or a pull request, run it once: it is refused, and the person sees a card that leads to their Git accounts. Then stop, and say in one sentence what waits for it. You go on by yourself as soon as the account is there.`];
    }
    if (one.why === 'several') return [`Commits and pull requests at ${server} stand in the name of the person who asked. More than one person wrote what you answer now, so nothing is committed, pushed or opened there in this answer. Say so when it matters: a message from one of them alone lets you go on.`];
    if (one.why === 'away') return [`Commits and pull requests at ${server} stand in the name of the person who asked, and this person is not in the workspace now. Nothing is committed, pushed or opened there until they are.`];
    return [`This organisation wants commits and pull requests in the name of a person, which is not possible at ${server} yet. Nothing is committed, pushed or opened there. Say so when it matters.`];
  });
  return lines.length > 0 ? `<commit_names>\n${lines.join('\n')}\nDo not look for another way, such as another name, another address or another token.\n</commit_names>` : null;
}

/** When the account is there: the turn that goes on by itself begins with this. */
export function accountThereNote(ask: Pick<AccountAsk, 'provider' | 'isBots'>): string {
  if (ask.isBots) return `The person linked their ${GIT_SERVER_NAMES[ask.provider]} account. Pushes work again where they may push themselves. Go on with what waited for it, if something still does.`;
  return `The person linked their ${GIT_SERVER_NAMES[ask.provider]} account. Commits, pushes and pull requests work again, in their name. Go on with what waited for it, if something still does.`;
}
