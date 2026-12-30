/** packages/agent-spec/fixtures/v1/data-delivery in TypeScript: an agent repairs files at a workbench, and another one counts again with a shell of its own. */
import { agent, agentPackage, file, integer, money, not, optional, role, testCase, text, workflow } from '@nexgile/adk'

const TEAM = role('data-team')
const archive = file({ title: 'The delivery' })
const files = integer({ title: 'Files in the delivery', minimum: 0 })

const clerk = agent('data-clerk', {
  title: 'Data clerk',
  description: 'Works on deliveries of files with a shell and small scripts.',
  role: 'You work in the data team. You are exact, and you look before you change something.',
  instructions: `The delivery is an archive with many tables. Unpack it into a folder of its own and look at a few files first, until you know what a right one looks like.
Then find every file that does not fit: another encoding, another separator, a missing column or a number that is none.
Write one script that repairs all of them, run it, and check every file again afterwards. Change no file by hand.
Hand out a table with one line for each repaired file (file, what was wrong, what the script did), and the script.
When a file cannot be repaired without a guess, leave it as it is and name it in the note.
`,
  model: 'main',
  mode: 'act',
  tools: [],
  input: { archive },
  output: {
    files,
    repaired: integer({ title: 'Files that were repaired', minimum: 0 }),
    table: file({ title: 'What was wrong and what was done' }),
    script: file({ title: 'The script that repairs' }),
    note: optional(text({ title: 'What somebody has to know', maxLength: 2000 })),
  },
  budget: { money: money('2.00', 'USD') },
  maxModelCalls: 80,
  maxToolCalls: 200,
})

const counter = agent('counter', {
  title: 'Counter',
  description: 'Counts the files of a delivery once more, without knowing what the first one has found.',
  role: 'You check the work of others. You trust no number that you have not counted yourself.',
  instructions: 'Count the files in the archive with a command, and say how many there are. Do not repair anything.\n',
  model: 'main',
  mode: 'read',
  tools: [],
  // the same as in a step `workbench`, for every step in which this agent works. It begins with the first command
  workbench: { image: 'general', commands: 20, commandSeconds: 60, memoryMb: 512, diskMb: 512, keep: '1d' },
  input: { archive },
  output: { files },
  budget: { money: money('0.20', 'USD') },
  maxModelCalls: 15,
})

const checkDelivery = workflow('check-delivery', {
  title: 'Check a delivery of files',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.number, keep: '90d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-store', kind: 'api' }],
  input: { number: text({ title: 'Number of the delivery', minLength: 1, maxLength: 60 }), archive: file({ title: 'The delivery', types: ['application/zip'] }) },
  deadline: '2d',
}, (w) => {
  const repair = w.workbench('repair', clerk, { archive: w.input.archive }, {
    title: 'Repair the files',
    goal: 'Unpack the delivery, find the files that do not fit, repair them with a script, and hand out a table of them and the script.',
    workbench: {
      image: 'python',
      network: { connection: 'computers', packages: { pypi: ['charset-normalizer'] } },
      commands: 200, commandSeconds: 300, processors: 2, memoryMb: 2048, diskMb: 1024,
      // until then, people can open the folder at the case
      keep: '14d',
      // another package than the one above needs a yes, for this one run
      ask: { to: TEAM, deadline: '4h', standIn: role('data-head') },
    },
    budget: { money: money('2.00', 'USD') },
    timeout: '30m',
  })
  const count = w.agent('count', counter, { archive: w.input.archive }, { title: 'Count again' })
  const { result } = repair.output
  w.choose('same', {
    title: 'Is it the same number?',
    branches: {
      differs: {
        title: 'Another number',
        when: count.output.files.isNot(result.files),
        steps: (other) => other.end('unsure', { title: 'Somebody has to look', state: 'failed', message: `One counted ${result.files} files and the other one ${count.output.files}.` }),
      },
    },
    otherwise: { steps: () => {} },
  })
  w.end('ready', { title: 'The delivery fits' })
  return { repaired: result.repaired, table: result.table, script: result.script }
})

const oneOfThree = testCase('one-of-three', {
  title: 'One of three files does not fit',
  workflow: checkDelivery,
  at: '2027-02-01T09:00:00Z',
  input: {
    number: 'D-1',
    archive: {
      name: 'delivery.zip',
      files: [
        { name: 'delivery/north.csv', text: 'article,place,price\nA-1,North,12.50\nA-2,North,3.10\n' },
        { name: 'delivery/south.csv', text: 'article;place;price\nA-1;South;12.50\nA-2;South;3.10\n' },
        { name: 'delivery/west.csv', text: 'article,place,price\nA-1,West,11.90\nA-2,West,2.95\n' },
      ],
    },
  },
  expect: { result: 'ready', output: [({ output }) => output.repaired.is(1)] },
})

export default agentPackage({
  name: 'data-delivery',
  version: '1.0.0',
  title: 'Check a delivery of files',
  description: 'Unpacks a delivery of many files, finds those that do not fit, repairs them with a script, and hands out a table and the script. A second agent counts again.',
  owner: TEAM,
  connections: { computers: { kind: 'web', sites: ['files.example.test'], title: 'What a workbench may reach', access: 'itself' } },
  models: { main: { description: 'Works with a shell. It reads what a command prints and decides what comes next.' } },
  contents: [checkDelivery, oneOfThree],
})
