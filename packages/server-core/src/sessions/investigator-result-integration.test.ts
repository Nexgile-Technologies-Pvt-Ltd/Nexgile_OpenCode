import { expect, it } from 'bun:test';
import { SessionManager, createManagedSession } from './SessionManager';

// Real event processing; no agent, shell, network, or session file writes.
function harness(modeSlug = 'issue-investigator') {
  const manager = Object.create(SessionManager.prototype) as any;
  const events: any[] = [];
  manager.sendEvent = (e: any) => events.push(e);
  manager.persistSession = () => {};
  manager.decisionFeatureActive = () => false;
  manager.monotonic = () => Date.now();
  manager.sessionActivityListeners = new Map();
  const session = createManagedSession({ id: 'investigator-results' }, {
    id: 'ws', slug: 'ws', name: 'test', rootPath: '/unused-investigator-result', createdAt: 0,
  });
  session.modeSlug = modeSlug;
  session.messages.push({ id: 'user', role: 'user', content: 'Investigate', timestamp: 0 });
  let n = 0;
  const fire = async (toolName: string, result: string, command = '') => {
    const toolUseId = `tool-${++n}`;
    session.messages.push({ id: toolUseId, role: 'tool', content: '', timestamp: n,
      toolName, toolUseId, toolInput: { command }, toolStatus: 'executing' });
    await manager.processEvent(session, { type: 'tool_result', toolName, toolUseId, result, isError: true });
    return session.messages.find(m => m.toolUseId === toolUseId)!;
  };
  return { session, events, fire };
}
it('empty searches reach persistence, UI events, and the failure counter consistently', async () => {
  const { session, events, fire } = harness();
  session.consecutiveToolErrors = 3;
  const result = await fire('Bash', '(no output)\n\nCommand exited with code 1', 'git grep -n absent HEAD -- src');
  expect(result.isError).toBe(false);
  expect(events.at(-1).isError).toBe(false);
  expect(session.consecutiveToolErrors).toBe(0);
  await fire('Bash', 'fatal: invalid reference\n\nCommand exited with code 128', 'git show missing:file');
  expect(session.consecutiveToolErrors).toBe(1);
});
it('external failures stay visible and repeated failures still count', async () => {
  const { session, fire } = harness();
  const outage = 'Search failed: All DuckDuckGo endpoints failed';
  session.consecutiveToolErrors = 2;
  expect((await fire('WebSearch', outage)).isError).toBe(true);
  expect(session.consecutiveToolErrors).toBe(2);
  await fire('WebSearch', outage);
  expect(session.consecutiveToolErrors).toBe(3);
  const other = harness('code');
  await other.fire('WebSearch', outage);
  expect(other.session.consecutiveToolErrors).toBe(1);
});
