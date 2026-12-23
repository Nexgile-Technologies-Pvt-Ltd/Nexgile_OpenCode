/**
 * SRC-13 (#916): what the person sees in Microsoft Teams: a dialog with a card that asks for the project, and one that says what became
 * of the thread (https://learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/create-task-module).
 * A name of ours stands in a card only where no sign in it means anything (`TextRun`, a choice's title).
 */
import type { TeamsAnswer } from '@nexgile/platform-client'
import { recordOf, textOf, type Json } from '../../connectors/connection-reader.ts'
import type { Offer, Saved } from '../save.ts'
import { ABOUT_SAVING, aboutReaders, DIALOG_TITLE, OPEN_FILES, problemWords, savedWords, type DialogProblem } from '../words.ts'
import { threadIdOf, type TeamsThreadId } from './calls.ts'

/** What the dialog has of the thread while the person picks a project; Teams gives it back with the answer. */
export interface Carried {
  connectionId: string
  id: TeamsThreadId
  url: string | null
}

const PROJECT = 'project'
/** Of the choices together. A card may have 28 KB (https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams). */
const CHOICES_MAX_BYTES = 20_000

const text = (words: string, more: Json = {}): Json => ({ type: 'TextBlock', text: words, wrap: true, ...more })
const dialog = (body: Json[], actions: Json[]): TeamsAnswer => ({
  task: {
    type: 'continue',
    value: { title: DIALOG_TITLE, width: 'medium', height: 'small', card: { contentType: 'application/vnd.microsoft.card.adaptive', content: { $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', body, actions } } },
  },
})

export function projectDialog(offer: Offer, { connectionId, id, url }: Carried): TeamsAnswer {
  const choices: Array<{ title: string; value: string }> = []
  let bytes = 0
  for (const p of offer.projects) {
    const choice = { title: `${p.name} (${p.key})`, value: p.id }
    if ((bytes += Buffer.byteLength(JSON.stringify(choice)) + 1) > CHOICES_MAX_BYTES) break
    choices.push(choice)
  }
  const last = choices.find((c) => c.value === offer.last) ?? (offer.projects.length === 1 ? choices[0] : undefined)
  const listed = { more: offer.more || choices.length < offer.projects.length, projects: offer.projects.slice(0, choices.length) }
  return dialog(
    [
      text(ABOUT_SAVING),
      { type: 'Input.ChoiceSet', id: PROJECT, label: 'Project', style: 'compact', placeholder: 'Choose a project', isRequired: true, errorMessage: 'Choose a project.', choices, ...(last ? { value: last.value } : {}) },
      text(aboutReaders(listed), { isSubtle: true, size: 'Small' }),
    ],
    [{ type: 'Action.Submit', title: 'Save', data: { connectionId, ...id, url } }],
  )
}

/** The project that was picked, and what the dialog carried; null for a dialog that is not ours. */
export function pickedIn(data: Json): { projectId: string; carried: Carried } | null {
  const [projectId, connectionId, id] = [textOf(data[PROJECT]), textOf(data.connectionId), threadIdOf(data.team, data.channel, data.message)]
  return projectId && connectionId && id ? { projectId, carried: { connectionId, id, url: textOf(data.url) } } : null
}

export const problemDialog = (problem: DialogProblem): TeamsAnswer => ({ task: { type: 'message', value: problemWords('Microsoft Teams', problem) } })

export function savedDialog(saved: Exclude<Saved, { refused: unknown }>, filesUrl: string): TeamsAnswer {
  const [before, after] = savedWords('Microsoft Teams', saved)
  const run = (words: string, more: Json = {}): Json => ({ type: 'TextRun', text: words, ...more })
  return dialog([{ type: 'RichTextBlock', inlines: [run(before), run(saved.project.name, { weight: 'Bolder' }), run(after)] }], [{ type: 'Action.OpenUrl', title: OPEN_FILES, url: filesUrl }])
}

/** For tests and the made-up Teams: the card of an answer. */
export const cardOf = (answer: TeamsAnswer): Json => (answer.task?.type === 'continue' ? recordOf(recordOf(answer.task.value.card).content) : {})
