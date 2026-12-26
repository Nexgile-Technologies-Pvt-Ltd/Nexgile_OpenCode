import { describe, expect, it } from 'bun:test';
import { readVerifierReply, VERIFIER_CALLS_PER_REPLY, VERIFIER_NOTES_MAX_CHARS } from '../verifier-calls.ts';

const calls = (reply: string) => readVerifierReply(reply).calls;

describe('readVerifierReply', () => {
  it('reads a tool call or a verdict from the JSON in a reply', () => {
    expect(readVerifierReply('Let me look. {"tool": "grep", "pattern": "health", "path": "src/**"}')).toEqual({ calls: [{ tool: 'grep', pattern: 'health', path: 'src/**' }] });
    expect(calls('{"tool": "read", "path": "a.ts", "start": 3, "end": "9"}')).toEqual([{ tool: 'read', path: 'a.ts', start: 3 }]);
    expect(readVerifierReply('```json\n{"ok": true}\n```')).toEqual({ calls: [], verdict: { ok: true } });
    expect(readVerifierReply('{"tool": "verdict", "findings": [{"problem": "a } in a string"}]}').verdict).toEqual({ tool: 'verdict', findings: [{ problem: 'a } in a string' }] });
    for (const none of ['{"tool": "bash", "command": "rm -rf /"}', '{"tool": "glob"}', 'no json', 'a { that opens nothing']) expect(readVerifierReply(none)).toEqual({ calls: [] });
  });

  it('reads a call that the model wrote in tags, its own form', () => {
    expect(calls('<tool_call>\n<tool_calls>\n<invoke name="grep">\n<parameter name="pattern" string="true">object Freeze|fun markReleased</parameter>\n<parameter name="path" string="true">orca</parameter>\n</invoke>\n</tool_calls>'))
      .toEqual([{ tool: 'grep', pattern: 'object Freeze|fun markReleased', path: 'orca' }]);
    expect(calls('<tool_call>\n<read>\n<path>orca/Guard.kt</path>\n<start>1</start>\n<end>260</end>\n</read>')).toEqual([{ tool: 'read', path: 'orca/Guard.kt', start: 1, end: 260 }]);
    expect(calls('<invoke name="bash"><parameter name="command">ls</parameter></invoke>')).toEqual([]);
    expect(calls('<read>everything</read>')).toEqual([]);
  });

  it('reads the forms that DeepSeek mixed in the reviews of one change (#1111)', () => {
    const read = { tool: 'read', path: 'front50/a.yml', start: 1, end: 150 } as const;
    expect(calls('<tool_call>\n{"tool": "read", "path": "front50/a.yml", "start": 1, "end": 150}> </tool_call>')).toEqual([read]);
    expect(calls('<tool_call>\n{"function":"read","path":"front50/a.yml","start":1,"end":150}\n</tool_call>')).toEqual([read]);
    expect(calls('<tool_call> {"function":"read","arguments":{"path":"front50/a.yml","start":1,"end":150}} </tool_call>')).toEqual([read]);
    expect(calls('{"type":"function","function":{"name":"read","arguments":"{\\"path\\":\\"front50/a.yml\\",\\"start\\":1,\\"end\\":150}"}}')).toEqual([read]);
    expect(calls('<tool_call> <tool_reminder> {"call": {"tool": "read", "path": "front50/a.yml", "start": 1, "end": 150}}')).toEqual([read]);
    expect(calls('<tool_call> <tool_call name="read"> <path>front50/a.yml</path> <start>1</start> <end>150</end> </tool_call>')).toEqual([read]);
    expect(calls('<tool_call> <tool_call>{"read", "path": "front50/a.yml", "start": 1, "end": 150}')).toEqual([read]);
    expect(calls('<tool_call> <tool_call name="glob"> {"pattern": "db/**/*.yml"} </tool_call> </invoke>')).toEqual([{ tool: 'glob', pattern: 'db/**/*.yml' }]);
  });

  it('reads tags with the special words that DeepSeek may leave in them', () => {
    const d = '｜｜DSML｜｜ ';
    expect(calls(`<${d}calls> <${d}invoke name="grep"> <${d}parameter name="pattern" string="true">modifySql|append:</${d}parameter> <${d}parameter name="path" string="true">front50</${d}parameter> </${d}invoke>`))
      .toEqual([{ tool: 'grep', pattern: 'modifySql|append:', path: 'front50' }]);
  });

  it('reads the notes beside a call', () => {
    expect(readVerifierReply('{"tool": "read", "path": "a.kt", "notes": " the index is in its own change set "}')).toEqual({ calls: [{ tool: 'read', path: 'a.kt' }], notes: 'the index is in its own change set' });
    expect(readVerifierReply('<invoke name="read"><parameter name="path">a.kt</parameter><parameter name="notes">b holds</parameter></invoke>').notes).toBe('b holds');
    expect(readVerifierReply(`{"tool": "glob", "pattern": "*", "notes": "${'x'.repeat(5_000)}"}`).notes).toHaveLength(VERIFIER_NOTES_MAX_CHARS);
  });

  it('reads a call that names no tool, where its arguments leave no doubt', () => {
    expect(calls('<tool_call> {"pattern": "OfflineConnection", "path": "front50/front50-sql"}</tool_call>')).toEqual([{ tool: 'grep', pattern: 'OfflineConnection', path: 'front50/front50-sql' }]);
    expect(calls('<tool_call> {"path": "a.kt", "start": 1, "end": 20}')).toEqual([{ tool: 'read', path: 'a.kt', start: 1, end: 20 }]);
    expect(readVerifierReply('{"path": "a.kt", "ok": false}')).toEqual({ calls: [], verdict: { path: 'a.kt', ok: false } });
    expect(calls('{"pattern": "*.kt"}')).toEqual([]);
  });

  it('reads several calls of one reply in their order, at most as many as are run', () => {
    expect(calls('{"tool": "read", "path": "a.kt"} {"tool": "grep", "pattern": "fun \\\\w+"}')).toEqual([{ tool: 'read', path: 'a.kt' }, { tool: 'grep', pattern: 'fun \\w+' }]);
    expect(calls('<invoke name="read"><parameter name="path">a.kt</parameter></invoke><invoke name="glob"><parameter name="pattern">*.kt</parameter></invoke>'))
      .toEqual([{ tool: 'read', path: 'a.kt' }, { tool: 'glob', pattern: '*.kt' }]);
    expect(calls(Array.from({ length: 9 }, (_, i) => `{"tool": "read", "path": "${i}.kt"}`).join('\n'))).toHaveLength(VERIFIER_CALLS_PER_REPLY);
  });

  it('keeps a verdict written beside calls apart from them', () => {
    expect(readVerifierReply('{"tool": "read", "path": "a.kt"}\n{"tool": "verdict", "ok": true}')).toEqual({ calls: [{ tool: 'read', path: 'a.kt' }], verdict: { tool: 'verdict', ok: true } });
    expect(readVerifierReply('{"tool": "verdict", "ok": true} where {"a": 1} is an example').verdict).toEqual({ tool: 'verdict', ok: true });
  });
});
