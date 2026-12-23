/**
 * SRC-13 (#916): what the person sees in Slack: a dialog that asks for the project, and one that says what became of the thread
 * (https://docs.slack.dev/surfaces/modals). Slack keeps the words that are ours to plain text and to its own few signs.
 */
import { SLACK_SHORTCUT } from '@nexgile/platform-client'
import type { Json } from '../../connectors/connection-reader.ts'
import type { Offer, Saved, SaveRefusal } from '../save.ts'

/** What the dialog has of the thread while the person picks a project; Slack gives it back with the answer. */
export interface Carried {
  connectionId: string
  channel: string
  ts: string
  url: string | null
}

const TITLE = 'Save to Specs'
const [BLOCK, ACTION] = ['project', 'project']
/** Slack's most: options in a group, letters of an option, of a group's name and of a text. */
const [OPTIONS, OPTION_CHARS, TEXT_CHARS] = [100, 75, 3000]

const plain = (text: string, max = TEXT_CHARS) => {
  const letters = Array.from(text.replace(/\s+/g, ' ').trim())
  return { type: 'plain_text', text: letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : letters.join('') || '-', emoji: false }
}
/** Slack's own form reads `&`, `<` and `>`; our names must not. */
const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const section = (text: string) => ({ type: 'section', text: { type: 'mrkdwn', text: text.slice(0, TEXT_CHARS) } })

const message = (text: string): Json => ({ type: 'modal', title: plain(TITLE), close: plain('Close'), blocks: [section(text)] })

export function projectDialog(offer: Offer, carried: Carried): Json {
  const optionOf = (p: Offer['projects'][number]) => ({ text: plain(`${p.name} (${p.key})`, OPTION_CHARS), value: p.id })
  const options = offer.projects.map(optionOf)
  const last = offer.projects.find((p) => p.id === offer.last) ?? (offer.projects.length === 1 ? offer.projects[0] : undefined)
  const groups: Json[] = []
  for (let at = 0; at < options.length; at += OPTIONS) groups.push({ label: plain(`Projects ${at + 1} to ${Math.min(at + OPTIONS, options.length)}`, OPTION_CHARS), options: options.slice(at, at + OPTIONS) })
  return {
    type: 'modal',
    callback_id: SLACK_SHORTCUT,
    title: plain(TITLE),
    submit: plain('Save'),
    close: plain('Cancel'),
    private_metadata: JSON.stringify(carried),
    blocks: [
      section('The thread becomes a file in the project: every message in order, with people named by their initials, and a link back to it here.'),
      {
        type: 'input',
        block_id: BLOCK,
        label: plain('Project'),
        element: { type: 'static_select', action_id: ACTION, placeholder: plain('Choose a project'), ...(options.length > OPTIONS ? { option_groups: groups } : { options }), ...(last ? { initial_option: optionOf(last) } : {}) },
      },
      { type: 'context', elements: [{ type: 'mrkdwn', text: `Who sees this channel and is in the project can read the file. What is changed or deleted here changes there too, within about an hour.${offer.more ? ` The newest ${offer.projects.length} projects are listed.` : ''}` }] },
    ],
  }
}

/** The project that was picked, and what the dialog carried; null for a dialog that is not ours. */
export function pickedIn(view: Json): { projectId: string; carried: Carried } | null {
  try {
    const values = (view.state as { values: Record<string, Record<string, { selected_option?: { value?: unknown } }>> }).values
    const projectId = values[BLOCK]?.[ACTION]?.selected_option?.value
    const carried = JSON.parse(String(view.private_metadata)) as Carried
    return typeof projectId === 'string' && typeof carried.connectionId === 'string' ? { projectId, carried } : null
  } catch {
    return null
  }
}

/** Why a thread cannot be saved: before a project was asked for, or after. */
export type DialogProblem = SaveRefusal | 'switched_off' | 'no_address' | 'other_workspace' | 'no_project' | 'direct_message' | 'not_in_channel' | 'thread_gone' | 'failed'

const PROBLEMS: Readonly<Record<DialogProblem, string>> = {
  switched_off: 'Saving threads is turned off for now. Nothing was saved.',
  not_a_member: 'There is no account in Specs with the email address of your Slack account, or that address was not confirmed there. Nothing was saved.',
  no_address: 'Slack does not tell us your email address, so we cannot find your account in Specs. Nothing was saved.',
  other_workspace: 'Only people of the workspace that is connected to Specs can save a thread. Nothing was saved.',
  no_project: 'There is no project in Specs that you may add files to. An Admin of a project can make you an Editor. Nothing was saved.',
  may_not_add: 'You may not add files to this project any more. Nothing was saved.',
  direct_message: 'Direct messages and group messages are private, and Specs does not take them. Nothing was saved.',
  not_in_channel: 'The app is not in this channel, so it cannot read the thread. Add it to the channel, for example with `/invite` and its name, and choose *Save to Specs* once more.',
  thread_gone: 'This message is not there any more. Nothing was saved.',
  connection_paused: 'The connection between Slack and Specs is paused. An Owner or Admin can resume it in the settings of Specs. Nothing was saved.',
  connection_gone: 'The connection between Slack and Specs was removed. Nothing was saved.',
  over_day: 'You saved as many threads as one person can in a day. Try again tomorrow.',
  project_full: 'This project has as many files or sources as it can have. Nothing was saved.',
  chat_full: 'This project has as many threads from Slack as it can have. Nothing was saved.',
  deleted_for_good: 'This thread was deleted in Specs for legal reasons and does not come back. Nothing was saved.',
  failed: 'Something went wrong, and nothing was saved. Try again in a moment.',
}
export const problemDialog = (problem: DialogProblem): Json => message(PROBLEMS[problem])

export function savedDialog(saved: Exclude<Saved, { refused: unknown }>, filesUrl: string): Json {
  const project = `*${escaped(saved.project.name)}*`
  const what = saved.waits
    ? `The thread is saved in ${project}. Copying from Slack is paused there, so the file comes when it goes on.`
    : saved.again
      ? `This thread is in ${project} already. It is read again now.`
      : `Saved in ${project}. The file is there in about a minute.`
  return message(`${what}\n<${filesUrl}|Open the project's files>`)
}
