/**
 * The Coding Agent's `update_todo_list` tool for Pi sessions (Claude has `TodoWrite`).
 *
 * Description, parameter and answers come from `shared/src/agent/core/todo-checklist.ts`.
 * The list itself reaches the transcript through the event adapter, which shows the call as a
 * `TodoWrite` list (`PI_TOOL_NAME_MAP`, `checklistInputAsTodoWrite`).
 */

import { Type } from '@earendil-works/pi-ai';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import {
  UPDATE_TODO_LIST_DESCRIPTION,
  UPDATE_TODO_LIST_TODOS_DESCRIPTION,
  UPDATE_TODO_LIST_TOOL_NAME,
  updateTodoListResult,
} from '../../../../shared/src/agent/core/todo-checklist.ts';

const schema = Type.Object({
  todos: Type.String({ description: UPDATE_TODO_LIST_TODOS_DESCRIPTION }),
});

export function createUpdateTodoListTool(): ToolDefinition<typeof schema> {
  return {
    name: UPDATE_TODO_LIST_TOOL_NAME,
    label: 'Update Todos',
    description: UPDATE_TODO_LIST_DESCRIPTION,
    promptSnippet: 'Use update_todo_list to keep a step-by-step checklist of a multi-step task, sending the whole list each time.',
    parameters: schema,
    async execute(_toolCallId, params) {
      const { text, isError } = updateTodoListResult((params as { todos?: unknown }).todos);
      return { content: [{ type: 'text' as const, text }], details: {}, ...(isError ? { isError: true } : {}) };
    },
  };
}
