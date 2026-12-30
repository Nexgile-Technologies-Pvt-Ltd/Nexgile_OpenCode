/** Files and folders are tried in the same way in each store of files. */
import type { Here } from '../round.ts'
import { has, TEXT } from './help.ts'

/** The mail address of somebody to whom a file of the check is shown for a moment. */
export const COLLEAGUE = {
  title: { en: 'The mail address of a colleague. A file of the check is shown to them for a moment, and they may get a mail about it', de: 'Die Mail-Adresse einer Kollegin oder eines Kollegen. Eine Datei der Prüfung wird kurz geteilt, und vielleicht kommt dazu eine Mail' },
  example: 'eddie@example.com', pattern: '^\\S+@\\S+$',
}

/** The same where they are invited too. */
export const GUEST = {
  title: { en: 'The mail address of a colleague. They get what the check shares for a moment: a file, and an invitation that is called off at once', de: 'Die Mail-Adresse einer Kollegin oder eines Kollegen. Dorthin geht kurz, was die Prüfung teilt: eine Datei und eine Einladung, die gleich wieder abgesagt wird' },
  example: 'eddie@example.com', pattern: '^\\S+@\\S+$',
}
/** In whose name a program asks. */
export const MAILBOX = {
  title: { en: 'The mail address in whose name the check works. It writes mails to itself there', de: 'Die Mail-Adresse, in deren Namen die Prüfung arbeitet. Sie schreibt sich dort selbst Mails' },
  example: 'test@example.com', pattern: '^\\S+@\\S+$', isForProgram: true as const,
}

/** The first of these that is the mail address of somebody. */
export const whom = (...all: unknown[]): string | undefined => all.find((one): one is string => typeof one === 'string' && /^\S+@\S+$/.test(one))

/** What each request about a file says too, such as its kind, and how the store differs from the others. */
export interface Store {
  more?: Record<string, any>
  /** What each request says, also about a folder: in whose name it is. */
  who?: Record<string, any>
  /** There is no action that gives a file another content. */
  isKept?: true
  /** After so long the search finds a new file. */
  found: string
  /** Nothing to share with the whole company. */
  company?: Record<string, any>
  /** What brings a file back out of the bin. */
  restore?(file: string, trashed: any): Record<string, any>
}

/** Gives the folder of the check, in which everything else of it lies. */
export async function filesRound(here: Here, { who = {}, more: also = {}, isKept, found, company = {}, restore }: Store): Promise<any> {
  const { given, read, make, change, name, file, part } = here
  const more = { ...who, ...also }
  const { file: folder } = await make('make-folder', { name: name('a folder'), ...who })
  const { file: put } = await make('put-file', { content: file(`${here.mark}.txt`, TEXT, name('a file')), folder, ...who }, { has: { name: `${here.mark}.txt` } })
  await read('read-file-facts', { file: put, ...more }, { has: { name: `${here.mark}.txt` } })
  await read('read-file', { file: put, ...who }, { holds: name('a file') })
  if (!isKept) {
    await change('replace-file', { file: put, content: file(`${here.mark}.txt`, TEXT, name('another text')), ...who })
    await read('read-file', { file: put, ...who }, { holds: name('another text') })
  }
  await part(async () => {
    const { permission } = await change('share-file', { file: put, mail: given('colleague'), may: 'read', ...more })
    await change('unshare-file', { file: put, permission, ...more })
  })
  await part(async () => {
    const { permission } = await change('share-file-with-company', { file: put, ...more, ...company })
    await change('unshare-file', { file: put, permission, ...more })
  })
  if (restore) {
    const trashed = await change('trash-file', { file: put, ...more })
    await change('restore-file', { ...who, ...restore(put, trashed) })
  }
  await read('find-files', { words: here.mark, ...who }, { within: found, has: has('file', put) })
  return folder
}
