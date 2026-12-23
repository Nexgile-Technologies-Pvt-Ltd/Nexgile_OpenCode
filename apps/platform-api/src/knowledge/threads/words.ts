/** SRC-13 (#916): what a person is told in the chat when they save a thread. The chat's own form of it is in its dialog. */
import type { Offer, Saved, SaveRefusal } from './save.ts'

export const DIALOG_TITLE = 'Save to Specs'
export const ABOUT_SAVING = 'The thread becomes a file in the project: every message in order, with people named by their initials, and a link back to it here.'
export const aboutReaders = (offer: Pick<Offer, 'more' | 'projects'>): string =>
  `Who sees this channel and is in the project can read the file. What is changed or deleted here changes there too, within about an hour.${offer.more ? ` The newest ${offer.projects.length} projects are listed.` : ''}`

/** Why a thread cannot be saved: before a project was asked for, or after. */
export type DialogProblem = SaveRefusal | 'switched_off' | 'no_address' | 'other_workspace' | 'no_project' | 'direct_message' | 'not_in_channel' | 'thread_gone' | 'failed'

export type ChatApp = 'Slack' | 'Microsoft Teams'

/** What each chat calls its things. */
const OF_THE_CHAT: Readonly<Record<ChatApp, Readonly<Record<'other_workspace' | 'direct_message' | 'not_in_channel', string>>>> = {
  Slack: {
    other_workspace: 'Only people of the workspace that is connected to Specs can save a thread. Nothing was saved.',
    direct_message: 'Direct messages and group messages are private, and Specs does not take them. Nothing was saved.',
    not_in_channel: 'The app is not in this channel, so it cannot read the thread. Add it to the channel, for example with `/invite` and its name, and choose *Save to Specs* once more.',
  },
  'Microsoft Teams': {
    other_workspace: 'Only people of the company that is connected to Specs can save a thread. Nothing was saved.',
    direct_message: 'Chats are private, and Specs does not take them. Only threads in the channel of a team can be saved. Nothing was saved.',
    not_in_channel: 'The app was not added to this channel, so it cannot read the thread. An owner of the team can add it to the team, and to a private or shared channel by itself. Then choose Save to Specs once more.',
  },
}

export function problemWords(app: ChatApp, problem: DialogProblem): string {
  const words: Readonly<Record<DialogProblem, string>> = {
    ...OF_THE_CHAT[app],
    switched_off: 'Saving threads is turned off for now. Nothing was saved.',
    not_a_member: `There is no account in Specs with the email address of your account in ${app}, or that address was not confirmed there. Nothing was saved.`,
    no_address: `${app} does not tell us your email address, so we cannot find your account in Specs. Nothing was saved.`,
    no_project: 'There is no project in Specs that you may add files to. An Admin of a project can make you an Editor. Nothing was saved.',
    may_not_add: 'You may not add files to this project any more. Nothing was saved.',
    thread_gone: 'This message is not there any more. Nothing was saved.',
    connection_paused: `The connection between ${app} and Specs is paused. An Owner or Admin can resume it in the settings of Specs. Nothing was saved.`,
    connection_gone: `The connection between ${app} and Specs was removed. Nothing was saved.`,
    over_day: 'You saved as many threads as one person can in a day. Try again tomorrow.',
    project_full: 'This project has as many files or sources as it can have. Nothing was saved.',
    chat_full: `This project has as many threads from ${app} as it can have. Nothing was saved.`,
    deleted_for_good: 'This thread was deleted in Specs for legal reasons and does not come back. Nothing was saved.',
    failed: 'Something went wrong, and nothing was saved. Try again in a moment.',
  }
  return words[problem]
}

/** What stands before the project's name, and after it. */
export function savedWords(app: ChatApp, saved: Exclude<Saved, { refused: unknown }>): readonly [string, string] {
  if (saved.waits) return ['The thread is saved in ', `. Copying from ${app} is paused there, so the file comes when it goes on.`]
  return saved.again ? ['This thread is in ', ' already. It is read again now.'] : ['Saved in ', '. The file is there in about a minute.']
}
export const OPEN_FILES = "Open the project's files"
