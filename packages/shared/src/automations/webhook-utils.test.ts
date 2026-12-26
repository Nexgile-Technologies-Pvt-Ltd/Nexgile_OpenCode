/**
 * Tests for webhook utility functions (expandWebhookAction, etc.)
 */

import { describe, it, expect, afterEach, setSystemTime } from 'bun:test';
import { createWebhookHistoryEntry, expandWebhookAction, executeWebhookRequest } from './webhook-utils.ts';
import type { WebhookAction } from './types.ts';

const env = {
  NEXGILE_WH_SESSION_ID: 'sess-123',
  NEXGILE_WH_EVENT: 'LabelAdd',
  API_TOKEN: 'tok-secret',
};

describe('expandWebhookAction', () => {
  it('expands URL templates', () => {
    const action: WebhookAction = {
      type: 'webhook',
      url: 'https://api.example.com/hook/${NEXGILE_WH_SESSION_ID}',
    };
    const result = expandWebhookAction(action, env);
    expect(result.url).toBe('https://api.example.com/hook/sess-123');
  });

  it('expands header values', () => {
    const action: WebhookAction = {
      type: 'webhook',
      url: 'https://api.example.com',
      headers: { 'X-Event': '${NEXGILE_WH_EVENT}', 'X-Static': 'unchanged' },
    };
    const result = expandWebhookAction(action, env);
    expect(result.headers).toEqual({ 'X-Event': 'LabelAdd', 'X-Static': 'unchanged' });
  });

  it('expands string body', () => {
    const action: WebhookAction = {
      type: 'webhook',
      url: 'https://api.example.com',
      body: 'session=${NEXGILE_WH_SESSION_ID}',
      bodyFormat: 'raw',
    };
    const result = expandWebhookAction(action, env);
    expect(result.body).toBe('session=sess-123');
  });

  it('expands object body (JSON)', () => {
    const action: WebhookAction = {
      type: 'webhook',
      url: 'https://api.example.com',
      body: { id: '${NEXGILE_WH_SESSION_ID}', event: '${NEXGILE_WH_EVENT}' },
    };
    const result = expandWebhookAction(action, env);
    expect(result.body).toEqual({ id: 'sess-123', event: 'LabelAdd' });
  });

  it('expands basic auth credentials', () => {
    const action: WebhookAction = {
      type: 'webhook',
      url: 'https://api.example.com',
      auth: { type: 'basic', username: '${NEXGILE_WH_SESSION_ID}', password: '${API_TOKEN}' },
    };
    const result = expandWebhookAction(action, env);
    expect(result.auth).toEqual({ type: 'basic', username: 'sess-123', password: 'tok-secret' });
  });

  it('expands bearer auth token', () => {
    const action: WebhookAction = {
      type: 'webhook',
      url: 'https://api.example.com',
      auth: { type: 'bearer', token: '${API_TOKEN}' },
    };
    const result = expandWebhookAction(action, env);
    expect(result.auth).toEqual({ type: 'bearer', token: 'tok-secret' });
  });

  it('passes through fields without templates unchanged', () => {
    const action: WebhookAction = {
      type: 'webhook',
      url: 'https://api.example.com/static',
      method: 'PUT',
      bodyFormat: 'json',
      captureResponse: true,
    };
    const result = expandWebhookAction(action, env);
    expect(result.url).toBe('https://api.example.com/static');
    expect(result.method).toBe('PUT');
    expect(result.bodyFormat).toBe('json');
    expect(result.captureResponse).toBe(true);
  });
});

describe('variable values', () => {
  // A session name is user/agent-controlled text
  const valueEnv = {
    NEXGILE_SESSION_NAME: 'Fix "login"\nfor $NEXGILE_WH_SECRET',
    NEXGILE_WH_SECRET: 'wh-secret',
  };
  const action: WebhookAction = {
    type: 'webhook',
    url: 'https://api.example.com/hook',
    body: { text: 'Session ${NEXGILE_SESSION_NAME}', '${NEXGILE_WH_SECRET}': ['$NEXGILE_SESSION_NAME'] },
  };
  const expectedBody = {
    text: 'Session Fix "login"\nfor $NEXGILE_WH_SECRET',
    'wh-secret': ['Fix "login"\nfor $NEXGILE_WH_SECRET'],
  };

  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('keeps quotes and newlines in a JSON body and never expands a value again', () => {
    expect(expandWebhookAction(action, valueEnv).body).toEqual(expectedBody);
  });

  it('sends the same valid JSON', async () => {
    let sentBody: string | undefined;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      sentBody = init?.body as string;
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    const result = await executeWebhookRequest(action, { env: valueEnv });

    expect(result.success).toBe(true);
    expect(JSON.parse(sentBody!)).toEqual(expectedBody);
  });

  it('names the host that the network rules refuse, and who can allow it, instead of the words of the proxy', async () => {
    globalThis.fetch = (async () => { throw new Error('Proxy refused to open a tunnel: 403 Forbidden'); }) as unknown as typeof fetch;
    const result = await executeWebhookRequest(action, { env: valueEnv });
    expect(result).toMatchObject({ success: false, statusCode: 0, error: 'The network rules do not let Nexgile reach api.example.com. Ask an admin to allow this address.' });
  });
});

describe('createWebhookHistoryEntry', () => {
  const timeOfNext = () => createWebhookHistoryEntry({ matcherId: 'pager1', ok: false, url: 'https://example.test/', statusCode: 503, durationMs: 1 }).ts as number;
  afterEach(() => { setSystemTime(); });

  it('gives runs that end in the same millisecond a time each, because Retry finds a run by its time', () => {
    const now = Date.now() + 60_000;
    setSystemTime(now);
    expect([timeOfNext(), timeOfNext(), timeOfNext()]).toEqual([now, now + 1, now + 2]);
    setSystemTime(now + 1);
    expect(timeOfNext()).toBe(now + 3);
    setSystemTime(now + 50);
    expect(timeOfNext()).toBe(now + 50);
  });

  it('follows a clock that was set back', () => {
    const now = Date.now() + 120_000;
    setSystemTime(now);
    timeOfNext();
    setSystemTime(now - 3_600_000);
    expect(timeOfNext()).toBe(now - 3_600_000);
  });
});
