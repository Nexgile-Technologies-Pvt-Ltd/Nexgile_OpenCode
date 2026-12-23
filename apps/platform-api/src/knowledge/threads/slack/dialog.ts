/**
 * SRC-13 (#916): what the person sees in Slack: a dialog that asks for the project, and one that says what became of the thread
 * (https://docs.slack.dev/surfaces/modals). Slack keeps the words that are ours to plain text and to its own few signs.
 */
import { SLACK_SHORTCUT } from '@nexgile/platform-client'
import type { Json } from '../../connectors/connection-reader.ts'
import type { Offer, Saved } from '../save.ts'
import { ABOUT_SAVING, aboutReaders, DIALOG_TITLE, OPEN_FILES, problemWords, savedWords, type DialogProblem } from '../words.ts'

/** What the dialog has of the thread while the person picks a project; Slack gives it back with the answer. */
export interface Carried {
  connectionId: string
  channel: string
  ts: string
  url: string | null
}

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

const message = (text: string): Json => ({ type: 'modal', title: plain(DIALOG_TITLE), close: plain('Close'), blocks: [section(text)] })

export function projectDialog(offer: Offer, carried: Carried): Json {
  const optionOf = (p: Offer['projects'][number]) => ({ text: plain(`${p.name} (${p.key})`, OPTION_CHARS), value: p.id })
  const options = offer.projects.map(optionOf)
  const last = offer.projects.find((p) => p.id === offer.last) ?? (offer.projects.length === 1 ? offer.projects[0] : undefined)
  const groups: Json[] = []
  for (let at = 0; at < options.length; at += OPTIONS) groups.push({ label: plain(`Projects ${at + 1} to ${Math.min(at + OPTIONS, options.length)}`, OPTION_CHARS), options: options.slice(at, at + OPTIONS) })
  return {
    type: 'modal',
    callback_id: SLACK_SHORTCUT,
    title: plain(DIALOG_TITLE),
    submit: plain('Save'),
    close: plain('Cancel'),
    private_metadata: JSON.stringify(carried),
    blocks: [
      section(ABOUT_SAVING),
      {
        type: 'input',
        block_id: BLOCK,
        label: plain('Project'),
        element: { type: 'static_select', action_id: ACTION, placeholder: plain('Choose a project'), ...(options.length > OPTIONS ? { option_groups: groups } : { options }), ...(last ? { initial_option: optionOf(last) } : {}) },
      },
      { type: 'context', elements: [{ type: 'mrkdwn', text: aboutReaders(offer) }] },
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

export const problemDialog = (problem: DialogProblem): Json => message(problemWords('Slack', problem))

export function savedDialog(saved: Exclude<Saved, { refused: unknown }>, filesUrl: string): Json {
  const [before, after] = savedWords('Slack', saved)
  return message(`${before}*${escaped(saved.project.name)}*${after}\n<${filesUrl}|${OPEN_FILES}>`)
}
