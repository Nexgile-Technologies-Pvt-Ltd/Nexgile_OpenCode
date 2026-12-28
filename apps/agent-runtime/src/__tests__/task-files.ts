/** A package that works with the made-up Todoist (CNX-3): the workflow `note` writes a task down, and there is nothing in it that a model does. */
const head = (id: string) => `id: ${id}
title: A task of the team
connection: to-dos
state: approved
source: { kind: service, ref: todoist }
owner: role:shop-lead
valid: { from: 2026-01-01, until: null }
`
export const TASK_FILES: Record<string, string> = {
  'workflows/note.yaml': `id: note
title: Write a task down
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - { id: add, title: Write it down, kind: action, action: add-task, with: { title: "\${input.order}" }, on_failure: stop }
  - { id: done, title: Done, kind: end, result: taken }
deadline: 1d
`,
  'connections.yaml': 'connections:\n  to-dos: { kind: app, app: todoist, title: Tasks of the team, access: itself }\n',
  'ontology/objects/task.yaml': `${head('task').replace('connection: to-dos\n', '')}description: Something to do.
key: [task]
fields: { task: { type: string }, title: { type: string } }
`,
  'ontology/reads/open-tasks.yaml': `${head('open-tasks')}object: task
call: { action: find-tasks, version: "1", values: { filter: "search: \${input.title}" }, limit: 10 }
input: { type: object, properties: { title: { type: string, maxLength: 100 } }, required: [title] }
output: { type: array, items: { type: object, properties: { task: { type: string }, title: { type: string } }, required: [task, title] } }
`,
  'ontology/actions/add-task.yaml': `${head('add-task')}object: task
call: { action: make-task, version: "1" }
input: { type: object, properties: { title: { type: string, maxLength: 100 } }, required: [title] }
output: { type: object, properties: { task: { type: string } }, required: [task] }
effect: final
undo: null
key: ["\${input.title}"]
key_sent_as: connection
check: { read: open-tasks, expect: "len(\${output}) > 0" }
limit: { max: none, reason: The team counts them itself }
approval: { when: never, reason: Everybody may write one down }
`,
  'policies/tasks.cedar': 'permit (principal is Workflow, action, resource);\n',
}
