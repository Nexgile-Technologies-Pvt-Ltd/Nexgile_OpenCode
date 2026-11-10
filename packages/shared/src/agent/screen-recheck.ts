/**
 * Fix what a screenshot shows, then look again (`SCREEN_FIX_RULE`, BRW-15): the check that holds
 * the agent to the "look again" of its mode's "Check UI changes in the browser" section.
 *
 * Ported from the Nexgile Coding Agent (src/core/tools/helpers/screenRecheck.ts at f23a485). The
 * prompt asks for a new screenshot after each fix, and the agent's own words cannot show it took
 * one, so this reads what the agent did instead (`ScreenCheckRecorder`, fed every event of the
 * session): a file a page shows that was written after the last screenshot means the page as it is
 * now was never looked at.
 *
 * Which page a file shows is not known here, so the check is the last change against the last
 * screenshot: one fix to a stylesheet after the last picture is enough to send the agent back. A
 * session that never opened the browser is left alone, since the prompt lets it say in one line why
 * it could not check (the app does not run here, say); and so is a change that no page shows (a
 * test, a server file, a README).
 *
 * Used at the end of a turn (BaseAgent.chat) in Code, Debug, Dev and UI Designer when their
 * browser check is in force for a model that sees images. The agent is sent back once per change
 * and at most `SCREEN_FIX_ROUNDS` times a session, so a wrong guess costs a turn, never the task.
 *
 * Pure: no Node imports.
 */

import type { AgentEvent } from '@nexgile/core/types';
import { SCREEN_FIX_ROUNDS } from '../modes/prompts/screen-fix-rule.ts';

/** Tools that write a file the model names (Claude's and Pi's names, compared lowercased). */
const WRITE_TOOLS = new Set(['write', 'edit', 'multiedit', 'notebookedit', 'write_file', 'edit_file', 'apply_patch']);

/**
 * A file a page shows: markup, styles, a component or a template. A plain `.ts` or `.js` file is a
 * server's as often as a page's, and is left out, but an Angular component's class file is a page's.
 */
export const PAGE_FILE =
  /\.(?:html?|css|scss|sass|less|styl|jsx|tsx|vue|svelte|astro|erb|ejs|hbs|handlebars|mustache|pug|jade|njk|liquid|twig|jinja2?|j2|cshtml|razor|aspx|ascx|php|mdx)$|\.component\.[cm]?[jt]s$/i;

/** The tool's own name, without an MCP or session prefix, lowercased. */
function bareToolName(name: string): string {
  return name.replace(/^mcp__(?:session|workspace)__/, '').replace(/^session__/, '').toLowerCase();
}

/** The paths a write tool's input names. */
function writtenPaths(input: unknown): string[] {
  if (!input || typeof input !== 'object') return [];
  const record = input as Record<string, unknown>;
  const out: string[] = [];
  for (const key of ['file_path', 'path', 'notebook_path', 'filePath']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) out.push(value.trim());
  }
  if (Array.isArray(record.edits)) {
    for (const edit of record.edits) {
      const value = edit && typeof edit === 'object' ? ((edit as Record<string, unknown>).file_path ?? (edit as Record<string, unknown>).path) : undefined;
      if (typeof value === 'string' && value.trim()) out.push(value.trim());
    }
  }
  return [...new Set(out)];
}

/** The commands of a browser_tool call (a batch is split at `;`, array mode is one command). */
function browserCommands(input: unknown): string[] {
  const command = input && typeof input === 'object' ? (input as Record<string, unknown>).command : undefined;
  if (Array.isArray(command)) return typeof command[0] === 'string' ? [command[0].toLowerCase()] : [];
  if (typeof command !== 'string') return [];
  return command.split(';').map(part => part.trim().split(/\s+/)[0]?.toLowerCase() ?? '').filter(Boolean);
}

/** Whether a browser_tool call took a screenshot of the page (a viewport, region or full page). */
function takesScreenshot(input: unknown): boolean {
  return browserCommands(input).some(name => name === 'screenshot' || name === 'screenshot-region');
}

export interface UncheckedScreens {
  /** The files a page shows written after the last screenshot (or with none taken), first written first. */
  files: string[];
  /** Where the last of them was written, as a count of tool results: a new change is a new key. */
  lastChange: number;
  /** Whether any screenshot was taken in the session, before those changes. */
  screenshotted: boolean;
}

/**
 * What the session's events show of its browser and its page files, in the order they happened.
 * Sub-agent events count too: a page file a sub-agent changed is a page nobody looked at.
 */
export class ScreenCheckRecorder {
  private calls = new Map<string, { name: string; input: unknown }>();
  private position = 0;
  private usedBrowser = false;
  private lastScreenshot = -1;
  private changes: Array<{ position: number; files: string[] }> = [];
  /** The changes the agent was sent back for (`mayRefuse`). */
  private told = new Set<number>();
  /** Whether it was sent back once for a defect its words left alone. */
  private leftDefect = false;

  observe(event: AgentEvent): void {
    if (event.type === 'tool_start') {
      this.calls.set(event.toolUseId, { name: event.toolName, input: event.input });
      return;
    }
    if (event.type !== 'tool_result') return;
    const call = this.calls.get(event.toolUseId);
    if (!call) return;
    this.calls.delete(event.toolUseId);
    this.position++;
    if (event.isError) return;
    const name = bareToolName(call.name);
    if (name.startsWith('browser_')) {
      this.usedBrowser = true;
      if (name === 'browser_tool' && takesScreenshot(call.input)) this.lastScreenshot = this.position;
      return;
    }
    if (WRITE_TOOLS.has(name)) {
      const files = writtenPaths(call.input).filter(file => PAGE_FILE.test(file));
      if (files.length > 0) this.changes.push({ position: this.position, files });
    }
  }

  /** The page files written after the last screenshot, or undefined when there are none or the browser was never used. */
  uncheckedScreens(): UncheckedScreens | undefined {
    if (!this.usedBrowser) return undefined;
    const after = this.changes.filter(change => change.position > this.lastScreenshot);
    if (after.length === 0) return undefined;
    return {
      files: [...new Set(after.flatMap(change => change.files))],
      lastChange: after[after.length - 1]!.position,
      screenshotted: this.lastScreenshot >= 0,
    };
  }

  tookScreenshot(): boolean {
    return this.lastScreenshot >= 0;
  }

  /** Whether the agent may be sent back for these screens: once per change and at most `SCREEN_FIX_ROUNDS` times. */
  mayRefuse(unchecked: UncheckedScreens): boolean {
    if (this.told.has(unchecked.lastChange) || this.told.size >= SCREEN_FIX_ROUNDS) return false;
    this.told.add(unchecked.lastChange);
    return true;
  }

  /**
   * Why the agent may not finish yet, or undefined: a page file changed after its last screenshot,
   * or its words name a defect a screenshot showed and leave it. `words` is its final reply.
   */
  sendBack(words: string): string | undefined {
    const unchecked = this.uncheckedScreens();
    if (unchecked) return this.mayRefuse(unchecked) ? describeUncheckedScreens(unchecked) : undefined;
    if (this.leftDefect || !this.tookScreenshot()) return undefined;
    // A defect the words name and leave alone: the agent changed nothing after its screenshot, so
    // only its words show it did not fix what it saw.
    const left = findDefectLeftAlone(words);
    if (!left) return undefined;
    this.leftDefect = true;
    return describeDefectLeftAlone(left);
  }
}

/**
 * Words a result describes a defect on a page with: text cut off, one thing over another, a page
 * wider than its window, text too faint, an image that does not show.
 */
const DEFECT_WORDS =
  /\b(?:defects?|cut off|clipped|truncated|cropped|covers|covered|covering|overlap\w*|overlay|obscur\w+|hidden behind|wider than|sideways|horizontal(?:ly)? scroll\w*|overflow\w*|too faint|low contrast|hard to read|broken image|missing image|image (?:does not|doesn't|did not|didn't) (?:show|load))\b/i;

/** Words that say the defect was left as it was. */
const LEFT_WORDS =
  /\b(?:did not|didn't|do not|don't|have not|haven't|was not|wasn't|not) (?:touch|fix|change|address|modify|correct)\w*|\buntouched\b|\bleft (?:it |them |those |these )?(?:alone|as (?:it|they) (?:is|are|was|were))|\bpre-?existing\b|\bout of (?:the )?scope\b|\bnot part of (?:the|this|my|your) (?:task|change|request)\b|\boutside (?:the|this|my) (?:task|change|request)\b|\bif you want\b|\bsay the word\b|\bunfixed\b|\bremains? (?:there|visible|in place|as (?:it|they) (?:is|are|was|were))\b|\bstill (?:there|shows?|visible|present)\b|\bleft in place\b|\bknown (?:defects?|issues?|problems?)\b|\bdeliberate(?:ly)?\b|\bintentional(?:ly)?\b/i;

/**
 * Words that say the defect was fixed: such a sentence reports a fix, whatever else it left. Only
 * "fixed" as a verb, never CSS's adjective (`position: fixed`).
 */
const FIXED_WORDS =
  /(?:^\s*|\b(?:I|we|I've|we've|I'd|it's|that's|have|has|had|was|were|been|is|are|got|now|also|and|then|both|so|which)\s+)(?:also\s+|now\s+|then\s+)?(?:fixed|resolved|removed)\b|\bno longer\b|\bnow (?:fits|shows|reads)\b/i;

/** The sentence of a reply that names a defect a screenshot showed and says it was left alone, or undefined. */
export function findDefectLeftAlone(result: string): string | undefined {
  const sentences = result
    .replace(/\r/g, '')
    .split(/(?<=[.!?])\s+(?=[A-Z*_`"(])|\n+/)
    .map(sentence => sentence.trim())
    .filter(sentence => sentence.length > 0);
  return sentences.find(sentence => DEFECT_WORDS.test(sentence) && LEFT_WORDS.test(sentence) && !FIXED_WORDS.test(sentence));
}

/** The files, as the message names them: the first five, then how many more. */
export function namedFiles(files: readonly string[]): string {
  const shown = files.slice(0, 5).map(file => `\`${file}\``);
  return files.length > 5 ? `${shown.join(', ')} and ${files.length - 5} more` : shown.join(', ');
}

/** What the agent is told when it is sent back for pages nobody looked at since they changed. */
export function describeUncheckedScreens(unchecked: UncheckedScreens): string {
  const what = unchecked.screenshotted
    ? `You changed ${namedFiles(unchecked.files)} after your last screenshot, so nobody has looked at those pages as they are now.`
    : `You opened the app in the browser but took no screenshot after changing ${namedFiles(unchecked.files)}.`;
  return `${what} Take a new viewport screenshot (browser_tool \`screenshot\`) of each page those files show, at the same size as before, and look at all of it. Fix every defect it shows and look again, at most ${SCREEN_FIX_ROUNDS} rounds per page, then finish again, naming each defect you fixed and each one still there with why. If the app no longer runs here, say so in one line of your reply instead.`;
}

/** What the agent is told when its reply names a defect a screenshot showed and leaves it. */
export function describeDefectLeftAlone(sentence: string): string {
  const quoted = sentence.length > 300 ? `${sentence.slice(0, 300)}…` : sentence;
  return `Your reply names a defect a screenshot showed and leaves it as it is: "${quoted}" Every defect a screenshot shows is yours to fix, whoever wrote that part of the page and whatever your task was: a task that says to change nothing else, or to leave it, does not make it intended, so fix it without asking. Fix each one, take a new viewport screenshot of that screen at the same size, and look at all of it again, at most ${SCREEN_FIX_ROUNDS} rounds per screen; then finish again, naming each defect you fixed. Leave one only when your task or spec asks for what it shows, or it is still there after ${SCREEN_FIX_ROUNDS} rounds, and say why.`;
}

/**
 * Whether a page is the app as it runs here, for the screenshot note: a file, or a page on this
 * machine or its local network. A screenshot of a site somewhere else shows nothing the agent could fix.
 */
export function isLocalAppUrl(url: string | undefined): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === 'file:') return true;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host === '0.0.0.0'
    || host === '::1'
    || /^127\./.test(host)
    || /^10\./.test(host)
    || /^192\.168\./.test(host)
    || /^172\.(?:1[6-9]|2\d|3[01])\./.test(host)
  );
}
