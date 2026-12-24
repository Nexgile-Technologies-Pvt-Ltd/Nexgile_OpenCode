/**
 * Small helpers that turn what the app knows into hook payload fields (MSH-12).
 */

/** The StopFailure subject of a failed request: Claude Code's error types. */
export type StopFailureKind =
  | 'rate_limit'
  | 'overloaded'
  | 'authentication_failed'
  | 'billing_error'
  | 'invalid_request'
  | 'model_not_found'
  | 'server_error'
  | 'max_output_tokens'
  | 'unknown';

/**
 * Classify an error the chat shows: by its HTTP status when one is named
 * (`HTTP 429`, `status 529`, `(401)`), else by its words.
 */
export function classifyStopFailure(message: string, code?: string): { error: StopFailureKind; details?: string } {
  const text = `${code ?? ''} ${message}`;
  const status = /\b(?:HTTP|status|code)?\s*\(?\b(4\d\d|5\d\d)\b\)?/i.exec(text)?.[1];
  const details = status ? `HTTP ${status}` : undefined;
  if (code === 'output_limit') return { error: 'max_output_tokens' };
  const withDetails = (error: StopFailureKind) => ({ error, ...(details ? { details } : {}) });
  if (status === '429' || /rate.?limit|too many requests/i.test(text)) return withDetails('rate_limit');
  if (status === '529' || /overloaded/i.test(text)) return withDetails('overloaded');
  if (status === '401' || status === '403' || /unauthori[sz]ed|authentication|invalid api key|forbidden|auth_required|token expired/i.test(text)) return withDetails('authentication_failed');
  if (status === '402' || /billing|credit balance|quota|spend limit|payment/i.test(text)) return withDetails('billing_error');
  if (status === '404' || /model[_ ]not[_ ]found|unknown model|no such model/i.test(text)) return withDetails('model_not_found');
  if (status === '400' || status === '413' || status === '422' || /invalid.?request|prompt is too long|too large/i.test(text)) return withDetails('invalid_request');
  if (status && status.startsWith('5')) return withDetails('server_error');
  if (/max.?output.?tokens|max_tokens/i.test(text)) return withDetails('max_output_tokens');
  return withDetails('unknown');
}
