/** One recovery opportunity per external failure class per user turn. Errors remain visible.
 * Repeated failures still count toward the configured limit; other modes are unchanged.
 */
const recovery = new WeakMap<object, { turn: string; seen: Set<string> }>();
export function allowInvestigatorRecovery(session: object, mode: string | undefined, turn: string,
  tool: string, output: string): boolean {
  if (mode !== 'issue-investigator') return false;
  const name = tool.toLowerCase().replace(/_/g, '');
  const kind = name === 'websearch' && /Search failed/.test(output)
    && /DuckDuckGo endpoints failed|HTTP (429|50[0234])|rate.?limit|provider.*unavailable/i.test(output)
    ? 'search-unavailable'
    : name === 'webfetch' && /Failed to fetch[^\n]*HTTP 404/.test(output) ? 'source-unavailable' : null;
  if (!kind) return false;
  let state = recovery.get(session);
  if (!state || state.turn !== turn) {
    state = { turn, seen: new Set() };
    recovery.set(session, state);
  }
  if (state.seen.has(kind)) return false;
  state.seen.add(kind);
  return true;
}
