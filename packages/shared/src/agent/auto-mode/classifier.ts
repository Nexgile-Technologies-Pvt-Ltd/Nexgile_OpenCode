import { AUTO_MODE_REPLY_INSTRUCTION, AUTO_MODE_RETRY_PROMPT, parseAutoModeVerdict } from './classifier-prompt.ts';
import { defang } from './transcript.ts';
import type { AutoModeVerdict } from './types.ts';

/**
 * One call to auto mode's reviewer, on a model the caller reaches.
 *
 * The pure part of the Nexgile Coding Agent's `classifier.ts`: the reply
 * instruction after the input, one retry after a reply that does not parse,
 * the time limit, stopping the moment the caller aborts, and the latency. The
 * provider call, its pricing and its usage ledger stay with the caller, which
 * passes `ask`: one request to the reviewer model with no tools, resolving to
 * the reply's text.
 *
 * Never throws. Anything short of a verdict — a timeout, an error, a second
 * unparseable reply, an abort because the person answered first — comes back
 * as a `failure`, and the caller leaves the prompt with the person.
 */

/** One request to the reviewer: its instructions, the prompt, and a signal that stops it. */
export type AutoModeAsk = (system: string, prompt: string, signal: AbortSignal) => Promise<string>;

export interface AutoModeClassification {
  verdict?: AutoModeVerdict;
  /**
   * Why there is no verdict. `error` covers a failed request and a check the
   * caller stopped (its `signal` aborted): the caller knows which it was.
   */
  failure?: 'timeout' | 'error' | 'unparseable';
  /** The failed request's error, for the log. Never shown in the chat. */
  error?: string;
  /** How long the check took, retry included. */
  latencyMs: number;
}

/** How much of a malformed reply is sent back with the request to try again. */
const RETRY_ECHO_MAX_CHARS = 2_000;

class ReviewerStopped extends Error {}

/** `promise`, or a rejection the moment `signal` aborts: a provider can stall without ever answering. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new ReviewerStopped('The check was stopped.'));
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new ReviewerStopped('The check was stopped.'));

    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/**
 * The retry's prompt. The source sent the reviewer its malformed reply back as
 * an assistant turn and then `AUTO_MODE_RETRY_PROMPT`; `ask` takes one prompt,
 * so the reply follows the first prompt inside an element of its own,
 * defanged like every other part of the input.
 */
function retryPrompt(firstPrompt: string, reply: string): string {
  const echo = reply.trim().slice(0, RETRY_ECHO_MAX_CHARS) || '(empty reply)';

  return `${firstPrompt}\n\n<your_previous_reply>\n${defang(echo)}\n</your_previous_reply>\n\n${AUTO_MODE_RETRY_PROMPT}`;
}

/**
 * Ask the reviewer about one action: `system` is its instructions
 * (`AUTO_MODE_SYSTEM_PROMPT` for an action's check), `input` what
 * `buildReviewInput` built. See the module comment; never throws.
 */
export async function classifyWithModel(
  ask: AutoModeAsk,
  system: string,
  input: string,
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<AutoModeClassification> {
  const started = Date.now();
  const latency = () => Math.max(0, Date.now() - started);
  const controller = new AbortController();
  const forward = () => controller.abort();
  let timedOut = false;

  options.signal?.addEventListener('abort', forward, { once: true });

  if (options.signal?.aborted) {
    controller.abort();
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);

  try {
    const firstPrompt = `${input}\n\n${AUTO_MODE_REPLY_INSTRUCTION}`;
    let prompt = firstPrompt;

    // A second malformed reply means the reviewer cannot follow the contract.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (controller.signal.aborted) {
        throw new ReviewerStopped('The check was stopped.');
      }

      const reply = await untilAborted(
        Promise.resolve().then(() => ask(system, prompt, controller.signal)),
        controller.signal,
      );
      const verdict = parseAutoModeVerdict(typeof reply === 'string' ? reply : '');

      if (verdict) {
        return { verdict, latencyMs: latency() };
      }

      prompt = retryPrompt(firstPrompt, typeof reply === 'string' ? reply : '');
    }

    return { failure: 'unparseable', latencyMs: latency() };
  } catch (error) {
    return {
      failure: timedOut ? 'timeout' : 'error',
      ...(timedOut ? {} : { error: error instanceof Error ? error.message : String(error) }),
      latencyMs: latency(),
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forward);
    controller.abort();
  }
}
