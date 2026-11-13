/**
 * Pi's update_todo_list (the Coding Agent's to-do tool) reaches the transcript as a TodoWrite
 * list, which the turn card's to-do list reads (`todos: [{ content, status, activeForm }]`).
 */
import { describe, it, expect } from 'bun:test';
import { PiEventAdapter } from './event-adapter.ts';

describe('PiEventAdapter — update_todo_list', () => {
  it('shows the checklist as TodoWrite with parsed todos', () => {
    const adapter = new PiEventAdapter();
    adapter.startTurn();
    const events = [...adapter.adaptEvent({
      type: 'tool_execution_start',
      toolCallId: 'call_t',
      toolName: 'update_todo_list',
      args: { todos: '[x] Read the bug\n[-] Add debug logs | Adding debug logs\n[ ] Remove debug logs' },
    } as any)];
    expect(events).toHaveLength(1);
    const start = events[0] as any;
    expect(start.type).toBe('tool_start');
    expect(start.toolName).toBe('TodoWrite');
    expect(start.input.todos).toEqual([
      { content: 'Read the bug', status: 'completed' },
      { content: 'Add debug logs', status: 'in_progress', activeForm: 'Adding debug logs' },
      { content: 'Remove debug logs', status: 'pending' },
    ]);
  });
});
