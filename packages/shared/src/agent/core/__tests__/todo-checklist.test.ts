import { describe, expect, it } from 'bun:test';
import { checklistInputAsTodoWrite, parseMarkdownChecklist } from '../todo-checklist.ts';
import { PI_TOOL_NAME_MAP } from '../../backend/pi/constants.ts';
import { getModeBySlug } from '../../../modes/builtin.ts';
import { isToolOfferedInMode, piDisabledToolsForMode } from '../../../modes/tool-groups.ts';
import { shouldAllowToolInMode } from '../../mode-manager.ts';

describe('update_todo_list checklist (the Coding Agent\'s parseMarkdownChecklist)', () => {
  it('reads the three statuses, the active form and skips other lines', () => {
    expect(parseMarkdownChecklist('Plan:\n[x] Analyze\n- [X] Design\n[-] Implement | Implementing\n[~] Review\n[ ] Test `a | b`\n  \nnot an item')).toEqual([
      { content: 'Analyze', status: 'completed' },
      { content: 'Design', status: 'completed' },
      { content: 'Implement', status: 'in_progress', activeForm: 'Implementing' },
      { content: 'Review', status: 'in_progress' },
      { content: 'Test `a | b`', status: 'pending' },
    ]);
  });

  it('splits only the last " | " outside code, and only on the in-progress line', () => {
    expect(parseMarkdownChecklist('[-] Run `x | y` and z | Running it')).toEqual([{ content: 'Run `x | y` and z', status: 'in_progress', activeForm: 'Running it' }]);
    expect(parseMarkdownChecklist('[-] | Running')).toEqual([{ content: '| Running', status: 'in_progress' }]);
    expect(parseMarkdownChecklist('[ ] A | B')).toEqual([{ content: 'A | B', status: 'pending' }]);
    expect(parseMarkdownChecklist(undefined)).toEqual([]);
  });

  it('takes what it is doing off the lines that are not in progress', () => {
    expect(parseMarkdownChecklist('[x] Add the table | Updating the schema\n[-] Run the tests | Running the tests\n[ ] Commit and push | Preparing the commit\n[ ] Choose A | B')).toEqual([
      { content: 'Add the table', status: 'completed' },
      { content: 'Run the tests', status: 'in_progress', activeForm: 'Running the tests' },
      { content: 'Commit and push', status: 'pending' },
      { content: 'Choose A | B', status: 'pending' },
    ]);
  });

  it('becomes TodoWrite input for the transcript\'s to-do list', () => {
    expect(PI_TOOL_NAME_MAP.update_todo_list).toBe('TodoWrite');
    expect(checklistInputAsTodoWrite({ todos: '[-] Fix | Fixing\n[ ] Ship', _intent: 'x' })).toEqual({
      _intent: 'x', todos: [{ content: 'Fix', status: 'in_progress', activeForm: 'Fixing' }, { content: 'Ship', status: 'pending' }],
    });
    const already = { todos: [{ content: 'a', status: 'pending' }] };
    expect(checklistInputAsTodoWrite(already)).toBe(already);
  });

  it('every mode keeps it: Pi never disables it, the mode filter and Explore allow it', () => {
    for (const slug of ['explore', 'plan', 'chat', 'debug', 'code', 'coordinator']) {
      const mode = getModeBySlug(slug)!;
      expect(piDisabledToolsForMode(mode)).not.toContain('update_todo_list');
      expect(isToolOfferedInMode(mode, 'TodoWrite')).toBe(true);
    }
    expect(shouldAllowToolInMode('TodoWrite', { todos: [] }, 'safe').allowed).toBe(true);
  });
});
