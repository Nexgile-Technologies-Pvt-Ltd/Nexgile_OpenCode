/**
 * Memory guidance for the agent: the `<memory_policy>` block pinned in the system prompt
 * and the per-turn notice sent when the policy changed mid-session (the system prompt is
 * pinned for prompt caching, so a change rides the user-message tail instead).
 */

import type { SessionMemoryPolicy } from '@nexgile/session-tools-core';

const SENSITIVE_LIST = 'health, religion or beliefs, sexual orientation or gender identity, political views, ethnicity, finances, or criminal records';

function modeLines(policy: SessionMemoryPolicy): string[] {
  if (policy.mode === 'off') {
    return [
      policy.reason === 'session'
        ? 'Memory is turned off for this session.'
        : 'Memory is turned off in the app settings.',
      'Do not use or save memories: no account or project memory is provided, the memory tools are unavailable, and you must not write memory files (MEMORY.md, preferences.json) yourself.',
      'When the user asks you to remember something, say in your answer that it was not saved and why.',
    ];
  }
  const lines: string[] = [];
  if (policy.mode === 'read') {
    lines.push(policy.reason === 'subagent'
      ? 'You are a sub-agent: you can read the memory of the session that spawned you (in this prompt, and fresh with memory_read), but it is read-only. Do not save memories or write memory files.'
      : 'Memory is set to "Use only": use the memories provided, but do not save new ones or write memory files.');
    lines.push('When the user asks you to remember something, say in your answer that it was not saved and why.');
  } else {
    lines.push('Memory is set to "Use and learn": use the memories provided, and save durable, useful knowledge with the memory tools when you learn it.');
    if (policy.includeSensitive) {
      lines.push(`The user allows sensitive topics in memory (${SENSITIVE_LIST}). Save them only when the user shares them and they will help later.`);
    } else {
      lines.push(`Never save sensitive personal topics to memory (${SENSITIVE_LIST}); writes that contain them are rejected.`);
    }
    lines.push('Never save secrets (passwords, keys, tokens) to memory.');
    // Said outright: asked to remember a thing and a question in one message, a model answered the question only
    lines.push('When the user asks you to remember something, that is a task of this turn: save it, and say in your answer that it was saved or why it was not.');
    // A coordinator has no update_user_preferences; asked for it, it named the memory page, where nothing can be written
    if (policy.accountMemory) {
      lines.push('What is about the user themselves and holds in every workstream goes to the account memory, with update_user_preferences. Without that tool, say that you cannot save it for every workstream, and that they can write it themselves in Settings > Preferences, under Notes (Settings > Memory shows and deletes memories, it does not add any).');
    }
    if (!policy.projectMemory) {
      lines.push('This session is in no workstream, so nothing can be remembered for the project: only what is about the user themselves can be saved, with update_user_preferences. Asked to remember something about the project or the team, say that it was not remembered, that a session started in a workstream remembers it, and offer to add it to AGENTS.md or the steering files.');
    }
  }
  if (policy.projectMemory && !policy.accountMemory) {
    lines.push('This project does not use account memory: what is known about the user is not shared with it. Keep what you learn in the project memory.');
  }
  lines.push('memory_read returns the current memories (the ones above are a snapshot from when the session started).');
  return lines;
}

/** The `<memory_policy>` block for the system prompt. */
export function formatMemoryPolicyForPrompt(policy: SessionMemoryPolicy): string {
  return ['', '<memory_policy>', ...modeLines(policy), '</memory_policy>', ''].join('\n');
}

/** Whether two policies differ in anything the agent is told about. */
export function memoryPolicyChanged(a: SessionMemoryPolicy, b: SessionMemoryPolicy): boolean {
  return a.mode !== b.mode
    || a.accountMemory !== b.accountMemory
    || a.projectMemory !== b.projectMemory
    || a.includeSensitive !== b.includeSensitive
    || a.reason !== b.reason;
}

/**
 * Per-turn notice when the memory policy changed since the system prompt was pinned.
 * Returns null when nothing changed.
 */
export function formatMemoryPolicyChangeNotice(
  pinned: SessionMemoryPolicy | null | undefined,
  current: SessionMemoryPolicy,
): string | null {
  if (!pinned || !memoryPolicyChanged(pinned, current)) return null;
  const lines = ['<memory_policy_update>', 'The memory settings changed during this session. This replaces <memory_policy>:'];
  lines.push(...modeLines(current));
  if (current.mode === 'off') {
    lines.push('Disregard the <user_preferences> notes and <project_memory> in the system prompt from now on.');
  } else if (pinned.mode === 'off') {
    lines.push('No memory was loaded when this session started; call memory_read to see it.');
  }
  if (pinned.accountMemory && !current.accountMemory && current.mode !== 'off') {
    lines.push('Disregard what <user_preferences> says about the user (name, location, notes) from now on.');
  }
  lines.push('</memory_policy_update>');
  return lines.join('\n');
}
