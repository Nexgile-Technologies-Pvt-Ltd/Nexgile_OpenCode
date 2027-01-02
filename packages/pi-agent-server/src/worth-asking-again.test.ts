import { describe, expect, it } from 'bun:test';
import { createAssistantMessageEventStream, isRetryableAssistantError } from '@earendil-works/pi-ai';
import { askAgainAfterPassingFaults, saidSoPiKnows } from './worth-asking-again.ts';

const asksAgain = (text: string) => isRetryableAssistantError({ stopReason: 'error', errorMessage: saidSoPiKnows(text) } as Parameters<typeof isRetryableAssistantError>[0]);

describe('faults in the middle of an answer that are over with the next request (#2305)', () => {
  for (const text of [
    'The server had an error while processing your request',
    'An error occurred while processing your request.',
    'The model produced invalid content. Consider modifying your prompt if you are seeing this error persistently.',
    'Provider finish_reason: insufficient_system_resource',
    'Provider stopped with: MALFORMED_FUNCTION_CALL',
    'Provider stopped with: UNEXPECTED_TOOL_CALL',
    'Provider stopped with: malformed_model_output',
    'Provider stopped with: malformed_tool_use',
    "Claude's output did not match a strict schema (schema_enforcement_failed); the request can be sent again",
    'Response incomplete without a provider reason',
    'DEADLINE_EXCEEDED: Deadline expired before operation could complete.',
    'The service is currently unable to handle the request',
    'Unexpected end of JSON input',
  ]) it(`is asked again: ${text}`, () => {
    expect(asksAgain(text)).toBe(true);
    // the provider's own words stay, and are said once
    expect(saidSoPiKnows(text)).toStartWith(text);
    expect(saidSoPiKnows(saidSoPiKnows(text))).toBe(saidSoPiKnows(text)!);
  });

  for (const text of [
    'Provider finish_reason: content_filter',
    'Provider stopped with: SAFETY',
    'The model refused to complete the request',
    '401 Incorrect API key provided',
    'You exceeded your current quota, please check your plan and billing details',
    '400 Invalid value: messages[2].content',
  ]) it(`is not: ${text}`, () => {
    expect(saidSoPiKnows(text)).toBe(text);
    expect(asksAgain(text)).toBe(false);
  });

  it('says nothing where nothing was said', () => expect(saidSoPiKnows(undefined)).toBeUndefined());
});

describe('a provider that takes the request and never answers (#2305)', () => {
  type Runtime = Parameters<typeof askAgainAfterPassingFaults>[0];
  type Options = NonNullable<Parameters<Runtime['streamSimple']>[2]>;
  const MODEL = { id: 'm1', api: 'openai-completions', provider: 'custom-endpoint' } as Parameters<Runtime['streamSimple']>[0];

  function asked(noAnswerMs: number, own: Options = {}) {
    const stream = createAssistantMessageEventStream();
    let options: Options | undefined;
    const runtime = { streamSimple: (_model: unknown, _context: unknown, given: Options) => { options = given; return stream; } } as unknown as Runtime;
    askAgainAfterPassingFaults(runtime, noAnswerMs);
    const answer = runtime.streamSimple(MODEL, { messages: [] }, own);
    return { stream, answer, respond: (status: number) => options!.onResponse!({ status, headers: {} }, MODEL), signal: options!.signal! };
  }

  it('the answer has failed after one request, and the request ends', async () => {
    const { answer, signal } = asked(20);
    const failed = await answer.result();
    expect(failed).toMatchObject({ stopReason: 'error', errorMessage: 'Request timed out.', model: 'm1', content: [] });
    expect(isRetryableAssistantError(failed)).toBe(true);
    expect(signal.aborted).toBe(true);
  });

  it('one that has begun to answer may think for as long as it likes', async () => {
    const { stream, answer, respond, signal } = asked(30);
    await respond(200);
    await Bun.sleep(80);
    expect(signal.aborted).toBe(false);
    stream.push({ type: 'done', reason: 'stop', message: { role: 'assistant', content: [], stopReason: 'stop' } as never });
    expect((await answer.result()).stopReason).toBe('stop');
  });

  it('a refusal with a time to wait begins the time again, and the host hears each response', async () => {
    const heard: number[] = [];
    const { respond, signal } = asked(60, { onResponse: ({ status }) => { heard.push(status); } });
    await Bun.sleep(40);
    await respond(429);
    await Bun.sleep(40);
    expect(signal.aborted).toBe(false);
    await Bun.sleep(60);
    expect(signal.aborted).toBe(true);
    expect(heard).toEqual([429]);
  });

  it('the person stops it: that is told to the request', () => {
    const person = new AbortController();
    const { signal } = asked(10_000, { signal: person.signal });
    expect(signal.aborted).toBe(false);
    person.abort();
    expect(signal.aborted).toBe(true);
  });
});
