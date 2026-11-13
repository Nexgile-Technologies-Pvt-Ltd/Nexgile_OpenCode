import { describe, expect, it } from 'bun:test';
import { createUpdateTodoListTool } from './update-todo-list.ts';
import { UPDATE_TODO_LIST_DESCRIPTION } from '../../../../shared/src/agent/core/todo-checklist.ts';

describe('Pi update_todo_list (the Coding Agent\'s to-do tool)', () => {
  const tool = createUpdateTodoListTool();

  it('is a valid tool with the Coding Agent\'s name, description and one string parameter', () => {
    expect(tool.name).toBe('update_todo_list');
    expect(tool.description).toBe(UPDATE_TODO_LIST_DESCRIPTION);
    expect(typeof tool.promptSnippet).toBe('string');
    const parameters = tool.parameters as unknown as { properties: Record<string, { type: string }>; required: string[] };
    expect(Object.keys(parameters.properties)).toEqual(['todos']);
    expect(parameters.properties.todos!.type).toBe('string');
    expect(parameters.required).toEqual(['todos']);
  });

  it('answers as the Coding Agent does', async () => {
    const ok = await tool.execute('c1', { todos: '[x] A\n[-] B | Doing B\n[ ] C' }, undefined, undefined, undefined as never);
    expect(ok.content).toEqual([{ type: 'text', text: 'Todo list updated successfully.' }]);
    expect((ok as { isError?: boolean }).isError).toBeUndefined();
    const bad = await tool.execute('c2', { todos: 42 } as never, undefined, undefined, undefined as never);
    expect((bad as { isError?: boolean }).isError).toBe(true);
    expect(JSON.parse((bad.content[0] as { text: string }).text)).toEqual({
      status: 'error', message: 'The tool execution failed', error: 'The todos parameter is not valid markdown checklist or JSON',
    });
  });
});
