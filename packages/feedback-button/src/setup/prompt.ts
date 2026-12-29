/**
 * What an agent needs to add the button to an application (BTN-3), so that it has nothing to ask: which lines, where they go, what the
 * application should tell, what a picture must not show, the content security policy, how to try it, and when it is done.
 * The work item for Cowork and **Copy the prompt** say the same: the item has it in its description and its criteria.
 *
 * It is written for an agent and in English, whatever language the page has. The names that people typed stand in it as names.
 */
import { linesOf, oneLine, type LinesInput } from './lines.ts'

export interface PromptInput extends LinesInput {
  /** The project's name in Nexgile. */
  project: string
  /** What the sender is called: where the button will stand, such as "Shop". */
  name: string
  /** Where the button may send from, as the sender lists it. */
  addresses: readonly string[]
}

export interface AgentTask {
  title: string
  /** Markdown. */
  purpose: string
  /** One line each. */
  acceptance: string[]
}

/** A name somebody typed, in one line and as a quotation. */
const named = (value: string): string => `"${oneLine(value.replace(/["`]+/g, ' '))}"`
const isLocal = (address: string): boolean => /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(address)

/** A fence that no text in it can close. */
function fenced(language: string, text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${language}\n${text}\n${fence}`
}

/** Where the button may send from, as the task says it: the line that is written again when an address was added since. */
export const ADDRESSES_LINE = /^3\. Messages are taken from these addresses only: .*$/m
export function addressesLine(addresses: readonly string[]): string {
  const local = addresses.filter(isLocal)
  const list = addresses.length > 0 ? addresses.map((address) => `\`${address}\``).join(', ') : 'none yet'
  return `3. Messages are taken from these addresses only: ${list}. ${
    local.length > 0
      ? `So you can send one from ${local.map((address) => `\`${address}\``).join(' or ')}: give the element the attribute \`test\` for that, and take it out again. Such a message is marked as a test and deleted after a day.`
      : 'From another address the window says "Cannot be sent now". That is right, and no reason to change anything: try it up to **Send**, not further.'
  }`
}

export function agentTask(input: PromptInput): AgentTask {
  const origin = input.origin.replace(/\/+$/, '')
  const hidden = oneLine(input.settings?.private ?? '')
  const withPictures = input.settings?.picture !== 'off'
  const purpose = `People who use this application can then say what went wrong at the place where it happened: a small button in a corner of each page opens a window for a few words and, if they like, a picture of the page. What they send arrives in the project ${named(input.project)} in Nexgile.

## The two lines

${fenced('html', linesOf(input))}

Take them as they are. The version in the file's name and \`integrity\` belong together: the browser refuses the script when one of them is changed. The key in \`form\` is public. It stands in the page and can do nothing but send feedback, so it needs no environment variable and no secret.

## Where they go

- Once on each page, just before \`</body>\`: in the layout or the HTML template that all pages share. In a single-page application that is \`index.html\`, or the script in \`index.html\` and the element in the root component.
- React takes \`<nexgile-feedback>\` as it is; with TypeScript, declare it in \`JSX.IntrinsicElements\`. Vue needs \`compilerOptions.isCustomElement: (tag) => tag === 'nexgile-feedback'\`, Angular \`CUSTOM_ELEMENTS_SCHEMA\`.
- Not in emails, printed pages or pages that others show in a frame.
- Add no package, no style sheet and no cookie notice. The button stores nothing, and sends nothing before somebody presses **Send**.
- If this repository has no web pages, change nothing and say so.

## What the application should tell

Add these attributes to \`<nexgile-feedback>\` where the application knows the answer. Leave out what it does not know.

- \`version\`: the version of the application that is running, from where the build or the server already has it.
- \`person\`: your own id of the person who is signed in. Never a name, an email address or anything else that says who they are.

## What a picture must not show

${
  withPictures
    ? `People can add a picture of the page and see it before they send it. The button covers these by itself: fields for passwords, cards and codes, card numbers in texts, and frames. Look through the pages for what it cannot know: other people's names and addresses, account numbers, salaries, health, keys. Mark each such element with \`data-private\`${hidden ? '' : `, or list them as CSS selectors in \`private="…"\``}.${hidden ? ` \`private\` covers ${fencedInline(hidden)} already: check that these selectors are right, and add to them.` : ''}`
    : 'Pictures are switched off (`picture="off"`), so nothing has to be covered.'
}

## The content security policy

If the application sends one (a header, a \`<meta>\` tag, or the configuration of its web server), add to what is there:

${fenced('', `script-src ${origin}/button/\nconnect-src ${origin}`)}

Only if it has \`require-trusted-types-for 'script'\`, add \`nexgile-feedback\` to \`trusted-types\`. If scripts have a nonce, give this one the nonce as well. If there is no policy, add none.

## How to try it

1. Start the application and open a page. The button stands in the corner, nothing on the page moved, and the browser's console shows no new error.
2. Press it. The window opens above everything. ${withPictures ? '**Picture of this page** shows the page with everything private covered. ' : ''}**See it** lists what would be sent: the page, the device, and the version if you gave one.
${addressesLine(input.addresses)}
4. If the application has browser tests, add one: the element is on the page, and the window opens. An automatic test sends nothing.

Describe in the pull request where the lines stand, what you marked as private, and what you tried.`

  return {
    title: `Add the feedback button to ${oneLine(input.name) || 'the application'}`,
    purpose,
    acceptance: [
      'Each page that people see has the button once, from the layout that all pages share.',
      'The script line has the version and the integrity value of this task, unchanged, and the element has the key of this task.',
      'Pressing the button opens the window, and the browser\'s console shows no new error or blocked request.',
      ...(withPictures ? ['A picture of a page shows nothing private: what the button cannot know is marked with `data-private` or listed in `private`.'] : []),
      'The application\'s content security policy, if it has one, allows the script and the sending, and nothing more than that was opened.',
      '`version` is set where the application knows its version, and `person` is an id and never a name or an address.',
      'No package, style sheet, cookie or environment variable was added, and the tests that were there pass.',
    ],
  }
}

/** A short text of code within a sentence. */
function fencedInline(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  return longest > 0 ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

/** The same text for any other agent: what the work item has, in one piece. */
export function agentPrompt(input: PromptInput): string {
  const { title, purpose, acceptance } = agentTask(input)
  return `# ${title}\n\n${purpose}\n\n## It is done when\n\n${acceptance.map((line) => `- ${line}`).join('\n')}\n`
}
