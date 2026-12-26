/**
 * The Coding Agent's `update_todo_list` tool, for backends without a to-do tool of their own
 * (Pi: DeepSeek and the other non-Claude models). Claude has `TodoWrite`.
 *
 * The description, the parameter and the parser are the Coding Agent's
 * (`src/core/prompts/tools/native-tools/update_todo_list.ts`, `src/core/tools/UpdateTodoListTool.ts`):
 * the model sends the whole list as a markdown checklist, `[ ]` pending, `[x]` completed,
 * `[-]` in progress, and the in-progress line may end with ` | <what it is doing>`.
 * The app shows the list as a `TodoWrite` list (`todos: [{ content, status, activeForm }]`).
 *
 * Browser-safe: no Node dependencies.
 */

export const UPDATE_TODO_LIST_TOOL_NAME = 'update_todo_list';

export const UPDATE_TODO_LIST_DESCRIPTION = `Replace the entire TODO list with an updated checklist reflecting the current state. Always provide the full list; the system will overwrite the previous one. This tool is designed for step-by-step task tracking, allowing you to confirm completion of each step before updating, update multiple task statuses at once (e.g., mark one as completed and start the next), and dynamically add new todos discovered during long or complex tasks.

Checklist Format:
- Use a single-level markdown checklist (no nesting or subtasks)
- List todos in the intended execution order
- Status options: [ ] (pending), [x] (completed), [-] (in progress)
- On the [-] line only, add " | " and what you are doing, in the present continuous: "[-] Run the tests | Running the tests". The user sees it while that item is in progress

Core Principles:
- Before updating, always confirm which todos have been completed
- You may update multiple statuses in a single update
- Add new actionable items as they're discovered
- Only mark a task as completed when fully accomplished
- Keep all unfinished tasks unless explicitly instructed to remove

Example: Initial task list
{ "todos": "[x] Analyze requirements\\n[x] Design architecture\\n[-] Implement core logic | Implementing core logic\\n[ ] Write tests\\n[ ] Update documentation" }

Example: After completing implementation
{ "todos": "[x] Analyze requirements\\n[x] Design architecture\\n[x] Implement core logic\\n[-] Write tests | Writing tests\\n[ ] Update documentation\\n[ ] Add performance benchmarks" }

When to Use:
- Task involves multiple steps or requires ongoing tracking
- Need to update status of several todos at once
- New actionable items are discovered during execution
- Task is complex and benefits from stepwise progress tracking

When NOT to Use:
- Only a single, trivial task
- Task can be completed in one or two simple steps
- Request is purely conversational or informational`;

export const UPDATE_TODO_LIST_TODOS_DESCRIPTION = `Full markdown checklist in execution order, using [ ] for pending, [x] for completed, and [-] for in progress; the [-] line may end with " | " and what you are doing, e.g. "[-] Run the tests | Running the tests"`;

export type ChecklistStatus = 'pending' | 'in_progress' | 'completed';

/** One item, as `TodoWrite` carries it. */
export interface ChecklistTodo {
  content: string;
  status: ChecklistStatus;
  activeForm?: string;
}

/**
 * Separates an in-progress item's active form (`[-] Run the tests | Running the tests`):
 * the last ` | ` outside an inline code span. A side left empty keeps the text whole.
 */
function splitActiveForm(text: string): { content: string; activeForm?: string } {
  let inCode = false;
  let separator = -1;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '`') {
      inCode = !inCode;
    } else if (!inCode && character === '|' && text[index - 1] === ' ' && text[index + 1] === ' ') {
      separator = index;
    }
  }
  if (separator === -1) return { content: text };
  const content = text.slice(0, separator).trim();
  const activeForm = text.slice(separator + 1).trim();
  return content && activeForm ? { content, activeForm } : { content: text };
}

/** "Running the tests": what the tool's description asks for after the ` | `. */
const PRESENT_CONTINUOUS = /^[A-Za-z]+ing\b/;

/**
 * The model's checklist as items; lines that are no checklist item are skipped (the Coding Agent's `parseMarkdownChecklist`).
 * Some models write ` | <what it is doing>` on every line, not only on the in-progress one: there it is taken off, so
 * that the list does not show it as part of the step. A ` | ` followed by other words stays.
 */
export function parseMarkdownChecklist(md: unknown): ChecklistTodo[] {
  if (typeof md !== 'string') return [];
  const todos: ChecklistTodo[] = [];
  for (const line of md.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const match = line.match(/^(?:-\s*)?\[\s*([ xX\-~])\s*\]\s+(.+)$/);
    if (!match) continue;
    let status: ChecklistStatus = 'pending';
    if (match[1] === 'x' || match[1] === 'X') status = 'completed';
    else if (match[1] === '-' || match[1] === '~') status = 'in_progress';
    const { content, activeForm } = splitActiveForm(match[2]!);
    if (status === 'in_progress') todos.push({ content, status, ...(activeForm ? { activeForm } : {}) });
    else todos.push({ content: activeForm && PRESENT_CONTINUOUS.test(activeForm) ? content : match[2]!, status });
  }
  return todos;
}

/**
 * `update_todo_list` input as `TodoWrite` input (`{ todos: [...] }`), for the transcript's
 * to-do list. Input that already carries an array is returned as it is.
 */
export function checklistInputAsTodoWrite(args: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(args.todos)) return args;
  const { todos, ...rest } = args;
  return { ...rest, todos: parseMarkdownChecklist(todos) };
}

/** The Coding Agent's `formatResponse.toolError`. */
function toolError(error: string): string {
  return JSON.stringify({ status: 'error', message: 'The tool execution failed', error });
}

/** The tool's answer to the model: the Coding Agent's texts. */
export function updateTodoListResult(todosRaw: unknown): { text: string; isError: boolean } {
  if (typeof todosRaw !== 'string') {
    return { text: toolError('The todos parameter is not valid markdown checklist or JSON'), isError: true };
  }
  const todos = parseMarkdownChecklist(todosRaw);
  const missing = todos.findIndex(todo => !todo.content);
  if (missing !== -1) {
    return { text: toolError(`Item ${missing + 1} is missing content`), isError: true };
  }
  return { text: 'Todo list updated successfully.', isError: false };
}
