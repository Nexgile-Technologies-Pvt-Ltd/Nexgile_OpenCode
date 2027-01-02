/** What a page says about the files of an approval and of a run. */
import { kindName } from '../files/words.ts'
import type { Texts } from '../i18n/index.ts'
import { nameIn } from '../runs/types.ts'
import { visible } from '../ui/outside.ts'
import { sizeOf } from '../ui/size.ts'
import type { Approval, PackageNames } from './words.ts'

/** `given by Mia`, `made by a program of the agent "analyst"`, `written by the agent "clerk"`, `made by a model for the agent "clerk", and marked as such`, `written by the workflow from the template "claim.docx"`. `agentOf`: how an agent is called, where its title is known. */
export const fromWhom = ({ t }: Pick<Texts, 't'>, { givenBy, madeBy, version }: Pick<Approval['files'][number], 'givenBy' | 'madeBy' | 'version'>, agentOf: (id: string) => string = (id) => t('runs.quoted', { text: visible(id) })): string => {
  if (madeBy === null) return t('inbox.files.by', { who: visible(givenBy ?? '') || t('inbox.somebody') })
  const { agent, template, drawn } = madeBy
  // a copy of the server from before says nothing of pictures while the installation is updated
  if (drawn && agent !== null) return t('inbox.files.drawnFor', { agent: agentOf(agent) })
  // only what the Runtime has written has a version. What a program of the agent has made has none
  if (agent !== null && version === null) return t('inbox.files.madeBy', { agent: agentOf(agent) })
  const who = agent === null ? t('inbox.files.written') : t('inbox.files.writtenBy', { agent: agentOf(agent) })
  return template === null ? who : t('inbox.files.writtenFrom', { who, template: t('runs.quoted', { text: visible(template) }) })
}

/** What files stand above them: those with which the run began, or also some that an agent or the workflow has made. */
export const titleOfFiles = ({ t }: Pick<Texts, 't'>, files: Approval['files']): string => t(files.some(({ madeBy }) => madeBy !== null) ? 'inbox.files.ofCase' : 'inbox.files')

/** `PDF · 1.8 MB · given by Mia · nobody looked for viruses in it`: what a person knows of a file before opening it. */
export const aboutFile = ({ t, language }: Texts, { type, size, lookedBy, ...from }: Approval['files'][number], agents: PackageNames['agents'] = {}): string =>
  [
    kindName(t, type),
    sizeOf(language, size),
    fromWhom({ t }, from, (id) => t('runs.quoted', { text: visible(nameIn(agents, id) ?? id) })),
    lookedBy === null ? t('inbox.files.notLooked') : t('inbox.files.clean', { program: visible(lookedBy) }),
  ].join(' · ')
