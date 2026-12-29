/**
 * The package of a help desk (CNX-7): a mail in Gmail becomes an issue in Jira, a bug when something is broken and a task otherwise, and whoever wrote
 * the mail gets an answer when the issue is done.
 */
import { entry, FREE, MIA, officeFiles } from './google-office.ts'

const TEXT = { type: 'string', maxLength: 400 }
export const deskFiles = (project = 'PAY'): Record<string, string> => {
  const make = (id: string, kind: string) => ({ id, title: `Open a ${kind.toLowerCase()}`, kind: 'action', action: 'open-issue', with: { kind, title: '${input.subject}', text: 'From ${input.from}:\n\n${input.text}' }, on_failure: 'stop' })
  return {
    ...officeFiles(
      entry('issues', { app: 'jira', action: 'find-issues', title: 'Issues with this title', takes: ['words'], values: { project: [project] } }),
      entry('mails', { action: 'find-mails', title: 'Mails with this subject', takes: ['subject'] }),
      entry('answers', { action: 'find-mails', title: 'Answers of the desk with these words', takes: ['words'], values: { person: MIA, from: MIA } }),
      entry('open-issue', { app: 'jira', action: 'make-issue', title: 'Open an issue', takes: ['project', 'kind', 'title', 'text'], values: { project }, decides: { effect: 'final', undo: null, key: ['${input.title}'], check: { read: 'issues', with: { words: '${input.title}' }, expect: 'len(${output}) == 1', late: '2m' }, ...FREE } }),
      entry('answer', { action: 'answer-mail', title: 'Answer a mail', takes: ['mail', 'to', 'text'], decides: { effect: 'final', undo: null, key: ['${input.mail}'], check: { read: 'answers', with: { words: '${input.text}' }, expect: 'len(${output}) == 1', late: '2m' }, ...FREE } }),
      ['workflows/open.yaml', JSON.stringify({
        id: 'open', title: 'A mail becomes an issue', time_zone: 'Europe/Berlin', case: { key: '${input.subject}' },
        triggers: [{ id: 'mail-came', kind: 'app', connection: 'office', start: 'mail-came', version: '1', with: { person: MIA }, input: { subject: '${output.subject}', from: '${output.from}', text: '${output.text}' } }],
        input: { type: 'object', properties: { subject: { ...TEXT, title: 'Subject' }, from: { ...TEXT, title: 'From' }, text: { type: 'string', maxLength: 100_000, title: 'Text' } }, required: ['subject', 'from', 'text'] },
        steps: [
          {
            id: 'kind', title: 'Is something broken?', kind: 'choose',
            branches: [{ id: 'bug', title: 'Something is broken', when: 'contains(lower(${input.text}), "error") or contains(lower(${input.text}), "broken")', steps: [make('open-bug', 'Bug')] }],
            otherwise: { title: 'A wish or a question', steps: [make('open-task', 'Task')] },
          },
          { id: 'done', title: 'Opened', kind: 'end', result: 'opened' },
        ],
        deadline: '1d',
      })],
      ['workflows/close.yaml', JSON.stringify({
        id: 'close', title: 'Whoever wrote gets an answer', time_zone: 'Europe/Berlin', case: { key: '${input.title}' },
        triggers: [{ id: 'issue-done', kind: 'app', connection: 'jira', start: 'issue-moved', version: '1', with: { project, state: 'Done' }, input: { issue: '${output.issue}', title: '${output.title}' } }],
        input: { type: 'object', properties: { issue: { ...TEXT, title: 'Issue' }, title: { ...TEXT, title: 'Title' } }, required: ['issue', 'title'] },
        steps: [
          { id: 'find', title: 'Find the mail', kind: 'read', read: 'mails', with: { subject: '${input.title}' } },
          {
            id: 'answer', title: 'Answer it', kind: 'each', items: 'first(${steps.find.output}, 1)', at_once: 1, max: 1,
            steps: [{ id: 'write', title: 'Write the answer', kind: 'action', action: 'answer', with: { mail: '${item.mail}', to: ['${item.from}'], text: '${input.issue} is done.' }, on_failure: 'stop' }],
          },
          { id: 'done', title: 'Answered', kind: 'end', result: 'answered' },
        ],
        deadline: '1d',
      })],
    ),
    'connections.yaml': JSON.stringify({ connections: { office: { kind: 'app', app: 'google-workspace', title: 'The mails of the desk', access: 'itself' }, jira: { kind: 'app', app: 'jira', title: 'Jira', access: 'itself' } } }),
    'tests/comes-back.yaml': JSON.stringify({ id: 'comes-back', title: 'A mail becomes a bug', workflow: 'open', input: { subject: 'It is broken', from: 'nora@example.test', text: 'An error.' }, must: true, expect: { actions: [{ action: 'open-issue', times: 1 }] } }),
  }
}
