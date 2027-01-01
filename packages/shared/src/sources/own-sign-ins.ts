/**
 * CTL-7 (#2387): sources that each person signs in to with their own account (docs/cloud/personal-sign-ins.md).
 *
 * An administrator chose for the source `own` (each person their own), or `both` (a person's own where there is one, else the one of
 * the workspace, only to read). What holds is the host's to say (`setOwnSignIns`, the cloud runner's `person-sources/`): it asks the
 * platform, which has the sign-ins and makes the calls. Nothing here ever sees one (docs/adr/0049-calls-with-a-persons-sign-in.md).
 * Without a host (the desktop, or a workspace whose organisation has it switched off) there are no such sources, and nothing changes.
 *
 * - **For whom** a call is, is asked at each call (`SourceTurn.who`), since somebody else may write into a running turn. Two people at
 *   once, or nobody known: nothing is called in anybody's name.
 * - **Who has to sign in** first is told to the turn (`SourceTurn.signInNeeded`), which shows them a card and says what the agent hears.
 */
import type { SdkMcpServerConfig } from '../agent/backend/types.ts';
import type { ApiSend } from './api-tools.ts';
import type { LoadedSource } from './types.ts';

/** For whom something is asked of a source: one person, work that nobody waits for by its name (`run:<id>`, `automation:<id>`), or unclear. */
export type SourceFor = { kind: 'person'; id: string } | { kind: 'work'; name: string } | { kind: 'several' } | { kind: 'nobody' };
export type SourceForOne = Extract<SourceFor, { kind: 'person' | 'work' }>;

export interface OwnSignInRule {
  id: string;
  slug: string;
  name: string;
  mode: 'own' | 'both';
  /** They type a key; else they sign in on a page of the source. */
  isKey: boolean;
  /** Of an MCP server, or the base of an API: without a slash at the end. */
  address: string;
}

export type OwnSignIn =
  /** `signIn`: another one for each time that they sign in. */
  | { state: 'signed_in'; person: string; signIn: string }
  /** `needed`: they never did, or signed out. `ended`: the source does not take it any more. */
  | { state: 'needed' | 'ended'; person: string; name?: string }
  /** `nobody`: nobody who works here asked, or the choice does not allow it for work that nobody waits for. `away`: the platform did not answer. */
  | { state: 'several' | 'nobody' | 'away' };

export interface OwnSignInAsk {
  rule: OwnSignInRule;
  person: string;
  /** Where nobody in the chat says it. */
  name?: string;
  state: 'needed' | 'ended';
}

export interface OwnSignInCall {
  method: string;
  /** Below the base of an API, with its query; empty for an MCP server. */
  path: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  /** It is not begun any more after this time, because whoever asked gave up. */
  patienceMs?: number;
}

export type OwnSignInNo = 'sign_in_needed' | 'sign_in_ended' | 'several' | 'nobody' | 'changed' | 'not_below' | 'unreachable' | 'away';

/** No call was made. The message is for the agent. */
export class OwnSignInRefusal extends Error {
  override readonly name = 'OwnSignInRefusal';
  /** `person`: who has to sign in. */
  constructor(readonly why: OwnSignInNo, message: string, readonly person?: string) {
    super(message);
  }
}

export interface OwnSignInsHost {
  /** Null: everybody works with the one sign-in of the workspace, as ever. */
  ruleOf(source: Pick<LoadedSource, 'config'>): OwnSignInRule | null;
  /** By the rule's id. Never throws. */
  signInsOf(who: SourceForOne, rules: readonly OwnSignInRule[]): Promise<ReadonlyMap<string, OwnSignIn>>;
  /** One call with the sign-in of this one, made by the platform. Throws an `OwnSignInRefusal`. */
  call(who: SourceForOne, rule: OwnSignInRule, call: OwnSignInCall): Promise<Response>;
  /** Where they sign in, in the web app. */
  pageOf(rule: OwnSignInRule): string;
  /** A chat waits for this sign-in: it is looked for from now on, also after a restart, until `onThere` heard of it. */
  waitFor(wait: OwnSignInWait): void;
  /** Without `person` and `sourceId`: nothing of this chat waits any more. */
  stopWaiting(sessionId: string, one?: Omit<OwnSignInWait, 'sessionId'>): void;
  /** Looks at once. */
  lookNow(): void;
  /** `over`: nobody signs in to this source themselves any more. */
  onThere(listener: (wait: OwnSignInWait, how: 'signed_in' | 'over') => void): () => void;
  /** Asks the platform now: it says by itself only every half minute what an administrator chose. Never throws. */
  hearNow?(): Promise<void>;
  /** One came, went, or has another address. */
  sourcesChanged(): void;
  /** Another choice for these sources, by their slugs: what is connected has to be made anew. */
  onChanged(listener: (slugs: ReadonlySet<string>) => void): () => void;
}

/** What a chat waits for. */
export interface OwnSignInWait {
  sessionId: string;
  person: string;
  sourceId: string;
}

/** A turn of a chat, or a person who pressed a button, as a source sees it. */
export interface SourceTurn {
  who(): SourceFor;
  /** They have to sign in before it goes on. Answers what the agent hears of it. */
  signInNeeded(ask: OwnSignInAsk): string;
  /** What held for a source when its server was made. */
  found?(rule: OwnSignInRule, signIn: OwnSignIn): void;
  /** DOR-3: what the calls to this address carry, whatever the source itself says (`session-manager/outside-caller.ts`). */
  headersFor?(url: string): Promise<Record<string, string>>;
}

/** What a source is asked with here: all of `OwnSignInsHost` but what is about chats. */
export type OwnSignInCalls = Pick<OwnSignInsHost, 'ruleOf' | 'signInsOf' | 'call' | 'hearNow'>;

let host: OwnSignInCalls | null = null;
let askInSession: ((sessionId: string, rule: OwnSignInRule) => Promise<string>) | null = null;

export function setOwnSignIns(next: OwnSignInCalls | null): void {
  host = next;
}
/** The agent of a session wants somebody to sign in (`source_oauth_trigger` and its kind): the session manager shows the card. */
export function setOwnSignInAsker(ask: typeof askInSession): void {
  askInSession = ask;
}

export const ownSignInRuleOf = (source: Pick<LoadedSource, 'config'>): OwnSignInRule | null => host?.ruleOf(source) ?? null;

/** Where each person has their own, the workspace gets none that everybody would use. Whoever tries hears where they sign in. */
export function refuseSignInForAll(source: Pick<LoadedSource, 'config'>): void {
  const rule = ownSignInRuleOf(source);
  if (rule?.mode === 'own') throw new Error(ownSignInWords.page(rule));
}

/** For somebody who pressed a button outside a chat, with their own account and nobody else's. */
export const personsTurn = (person: string | undefined): SourceTurn => ({ who: () => (person ? { kind: 'person', id: person } : { kind: 'nobody' }), signInNeeded: ({ rule }) => ownSignInWords.page(rule) });

/** What the agent hears that asked for a sign-in at this source; null: it is a source as ever. */
export async function askForOwnSignIn(sessionId: string, source: Pick<LoadedSource, 'config'>): Promise<string | null> {
  let rule = ownSignInRuleOf(source);
  if (!rule) {
    // Before people are asked for a sign-in that everybody uses: an administrator may have chosen just now that each has their own
    await host?.hearNow?.();
    rule = ownSignInRuleOf(source);
  }
  if (!rule) return null;
  return askInSession ? askInSession(sessionId, rule) : ownSignInWords.page(rule);
}

/** What holds for each of these sources in this turn, by its slug. */
export async function ownSignInsFor(rules: readonly OwnSignInRule[], turn: SourceTurn): Promise<Map<string, OwnSignIn>> {
  const who = turn.who();
  const found = new Map<string, OwnSignIn>();
  const known = host && rules.length > 0 && (who.kind === 'person' || who.kind === 'work') ? await host.signInsOf(who, rules) : null;
  for (const rule of rules) {
    const signIn: OwnSignIn = who.kind === 'several' || who.kind === 'nobody' ? { state: who.kind } : known?.get(rule.id) ?? { state: 'away' };
    found.set(rule.slug, signIn);
    turn.found?.(rule, signIn);
  }
  return found;
}

// ── what the agent hears ─────────────────────────────────────────────────────

export const ownSignInWords = {
  card: ({ rule, state }: OwnSignInAsk): string =>
    `${state === 'ended' ? `The sign-in of the person who asked has ended at ${rule.name}, and they have to sign in there again` : `The person who asked has not signed in to ${rule.name} with their own account yet`}. They see a card in this chat that leads there. Stop here, and say in one sentence what waits for it. You go on by yourself as soon as they are signed in.`,
  page: (rule: OwnSignInRule): string => `Everybody signs in to ${rule.name} with their own account. Sign in at Account, Connected apps, and try again.`,
  several: (rule: OwnSignInRule): string => `Everybody uses their own account at ${rule.name}. More than one person wrote what you answer now, so it is not clear whose account counts, and nothing is asked there. Say so: a message from one of them alone lets you go on.`,
  nobody: (rule: OwnSignInRule): string => `Everybody uses their own account at ${rule.name}, and nobody who works in this workspace now asked for this. Go on without it, and say what is missing. An administrator can allow it for work that nobody waits for, on the page of the source.`,
  away: (rule: OwnSignInRule): string => `Nexgile did not answer, and nothing was sent to ${rule.name}. Try again in a minute.`,
  /** With these the work goes on by itself. */
  there: (name: string): string => `The person signed in to ${name} with their own account. It works now, with their rights. Go on with what waited for it, if something still does.`,
  takenBack: (name: string): string => `An administrator chose that everybody signs in to ${name} with their own account, so the sign-in for everybody is not asked for any more. Go on with what waited for it: when the tools of ${name} are missing, call source_oauth_trigger again, and the person who asked gets a card for their own sign-in.`,
  over: (name: string): string => `Nobody signs in to ${name} with their own account any more. Go on with what waited for it with what is there now, if something still does.`,
  goOnWithout: (name: string): string => `The person wants to go on without ${name}. Do what can be done without it, say what is missing, and do not ask for it again.`,
} as const;

const refusalOf = (rule: OwnSignInRule, state: 'several' | 'nobody' | 'away'): OwnSignInRefusal => new OwnSignInRefusal(state, ownSignInWords[state](rule));

/** With the turn that begins: which sources wait for a sign-in, and what to do about it. Null: there is nothing to say. */
export function ownSignInsNote(found: Iterable<readonly [OwnSignInRule, OwnSignIn]>): string | null {
  const lines: string[] = [];
  for (const [rule, { state }] of found) {
    if (state === 'signed_in') continue;
    const at = `- ${rule.name} (source "${rule.slug}")`;
    const reads = rule.mode === 'both' ? ' To read, there is the account of the workspace.' : '';
    if (state === 'needed' || state === 'ended') {
      lines.push(`${at}: the person who asked ${state === 'ended' ? 'has to sign in there again' : 'has not signed in there yet'}.${reads} When you need ${rule.mode === 'both' ? 'to write there' : 'it'}, call source_oauth_trigger with this source: they see a card that leads to the page to sign in. Then stop, and say in one sentence what waits for it. You go on by yourself as soon as they are signed in.`);
    } else if (state === 'several') {
      lines.push(`${at}: more than one person wrote what you answer now, so it is not clear whose account counts.${reads} Otherwise nothing is asked there in this answer: a message from one of them alone lets you go on.`);
    } else if (state === 'nobody') {
      lines.push(`${at}: nobody who works in this workspace now asked for this, so nobody's account is used.${reads} Otherwise go on without it, and say what is missing.`);
    } else {
      lines.push(`${at}: Nexgile did not answer, so its tools are not there now. Say so when it matters.`);
    }
  }
  return lines.length > 0 ? `<own_accounts>\nPeople use their own accounts at some sources, and you work with the account of the person who asked.\n${lines.join('\n')}\nDo not look for another way in, such as another token or another address.\n</own_accounts>` : null;
}

// ── the calls ────────────────────────────────────────────────────────────────

/** One call for the turn's person. A sign-in that is missing is told to the turn. */
async function callFor(rule: OwnSignInRule, turn: SourceTurn, call: OwnSignInCall): Promise<Response> {
  const who = turn.who();
  if (who.kind === 'several' || who.kind === 'nobody') throw refusalOf(rule, who.kind);
  if (!host) throw refusalOf(rule, 'away');
  return host.call(who, rule, call);
}

/** Says it to the turn when it is a person's sign-in that is missing. */
function said(rule: OwnSignInRule, turn: SourceTurn, error: unknown): unknown {
  if (!(error instanceof OwnSignInRefusal) || !error.person || (error.why !== 'sign_in_needed' && error.why !== 'sign_in_ended')) return error;
  return new OwnSignInRefusal(error.why, turn.signInNeeded({ rule, person: error.person, state: error.why === 'sign_in_ended' ? 'ended' : 'needed' }), error.person);
}

/** The `fetch` of an MCP server's connection that was made with the sign-in of `person`. */
export function ownMcpFetch(rule: OwnSignInRule, turn: SourceTurn, person: string, timeoutSeconds?: number): typeof fetch {
  const send = async (_input: unknown, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? 'GET').toUpperCase();
    // a stream of its own for what a server says unasked: it would be open for hours in somebody's name
    if (method === 'GET') return new Response(null, { status: 405, headers: { allow: 'POST, DELETE' } });
    const who = turn.who();
    // the connection is of one person, and a message of the next one makes theirs
    if (who.kind === 'person' && who.id !== person) throw new OwnSignInRefusal('changed', `Somebody else asks now, and their account at ${rule.name} is connected with their next message.`);
    try {
      return await callFor(rule, turn, {
        method,
        path: '',
        headers: Object.fromEntries(new Headers(init?.headers)),
        ...(typeof init?.body === 'string' ? { body: init.body } : {}),
        ...(init?.signal ? { signal: init.signal } : {}),
        ...(timeoutSeconds ? { patienceMs: timeoutSeconds * 700 } : {}),
      });
    } catch (error) {
      throw said(rule, turn, error);
    }
  };
  return send as typeof fetch;
}

/**
 * The server of a source for this turn. Null: there is none now, and `why` says it.
 * `forAll`: its config with the sign-in of the workspace, or null when that has none. `timeoutSeconds`: of its calls, when the source says one.
 */
export function ownMcpServer(rule: OwnSignInRule, signIn: OwnSignIn, turn: SourceTurn, plain: Extract<SdkMcpServerConfig, { url: string }>, forAll: Extract<SdkMcpServerConfig, { url: string }> | null, timeoutSeconds?: number): { config: Extract<SdkMcpServerConfig, { url: string }> } | { why: string } {
  if (signIn.state === 'signed_in') return { config: { ...plain, key: `${rule.id}:${signIn.person}:${signIn.signIn}`, fetch: ownMcpFetch(rule, turn, signIn.person, timeoutSeconds) } };
  if (rule.mode === 'both' && forAll) {
    return {
      config: {
        ...forAll,
        key: `${rule.id}:for-all`,
        mayCall: (tool) => {
          if (tool.annotations?.readOnlyHint === true) return null;
          return signIn.state === 'needed' || signIn.state === 'ended' ? turn.signInNeeded({ rule, person: signIn.person, name: signIn.name, state: signIn.state }) : ownSignInWords[signIn.state](rule);
        },
      },
    };
  }
  return { why: signIn.state === 'needed' || signIn.state === 'ended' ? `The person who asked has to sign in to ${rule.name}` : ownSignInWords[signIn.state](rule) };
}

const REDIRECTS = 3;

/**
 * How the tool of an API sends its requests. It answers null where the sign-in of the workspace does it: in `both`, to read, when the
 * person has none of their own.
 */
export function ownApiSend(rule: OwnSignInRule, turn: SourceTurn, hasOneForAll: () => boolean, elsewhere: typeof fetch = fetch): ApiSend {
  return async (request) => {
    let now: OwnSignInCall = request;
    for (let hop = 0; ; hop++) {
      let answer: Response;
      try {
        answer = await callFor(rule, turn, now);
      } catch (error) {
        const isMissing = error instanceof OwnSignInRefusal && ['sign_in_needed', 'sign_in_ended', 'several', 'nobody'].includes(error.why);
        if (isMissing && hop === 0 && rule.mode === 'both' && (request.method === 'GET' || request.method === 'HEAD') && hasOneForAll()) return null;
        throw said(rule, turn, error);
      }
      const to = answer.status >= 301 && answer.status <= 308 && answer.status !== 304 ? answer.headers.get('location') : null;
      if (!to || !URL.canParse(to, `${rule.address}${now.path}`)) return answer;
      if (hop === REDIRECTS) throw new Error(`${rule.name} sends from one address to the next.`);
      await answer.body?.cancel().catch(() => {});
      const target = new URL(to, `${rule.address}${now.path}`);
      if (answer.status === 303 || (now.method === 'POST' && (answer.status === 301 || answer.status === 302))) {
        const { body: _, ...rest } = now;
        now = { ...rest, method: 'GET', headers: Object.fromEntries(Object.entries(now.headers).filter(([name]) => name.toLowerCase() !== 'content-type')) };
      }
      target.hash = '';
      if (target.href.startsWith(`${rule.address}/`)) {
        now = { ...now, path: target.href.slice(rule.address.length) };
        continue;
      }
      // Not the source any more: the workspace asks as itself, under its own network rules, and with nothing of the person
      const accept = Object.entries(now.headers).filter(([name]) => ['accept', 'content-type'].includes(name.toLowerCase()));
      return elsewhere(target, { method: now.method, headers: Object.fromEntries(accept), ...(now.body !== undefined ? { body: now.body } : {}), ...(now.signal ? { signal: now.signal } : {}) });
    }
  };
}
