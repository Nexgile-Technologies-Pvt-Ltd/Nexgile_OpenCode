/** The two forms for what stands about a secret: a new one, with its value or without, and the change of one that is there. */
import { useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { aboutOf, type Draft, draftOf, EMPTY, nameOfDraft } from '../draft.ts'
import { type OneSecret, titleOf } from '../words.ts'
import { AboutFields } from './AboutFields.tsx'
import { Refused } from './Refused.tsx'
import { useAbout } from './use-about.ts'
import { VALUE, ValueFields } from './ValueFields.tsx'

export function NewSecret({ area, known, open }: { area: string; known: Shown<Answer<'secrets.list'>>; open(name: string): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isOpen, setOpen] = useState(false)
  const [given, setGiven] = useState<Readonly<Record<string, string>>>({})
  const about = useAbout(area, EMPTY, { isNew: true, isOpen })
  const made = useRef<Answer<'secrets.make'> | null>(null)
  const { draft } = about
  const value = draft.place === 'stored' ? (given[VALUE] ?? '') : ''
  return (
    <ReasonDialog
      label={t('secrets.new')}
      look="main"
      title={t('secrets.new.title')}
      confirm={t('secrets.new.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        setOpen(true)
        about.begin(EMPTY)
        setGiven({})
        made.current = null
      }}
      onClose={() => {
        setOpen(false)
        // nothing of it stays in the memory of the page
        setGiven({})
      }}
      isReady={() => about.isReady()}
      send={(reason) => about.sending(async () => void (made.current = await client('secrets.make', { params: { area }, body: { name: nameOfDraft(draft), ...aboutOf(draft), ...(value !== '' && { value }), reason } })))}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => known.data?.secrets.some(({ name }) => name === nameOfDraft(draft)) ?? false}
      said={() => (made.current?.proposal ? t(value === '' ? 'changes.said.waits' : 'secrets.said.waits.value') : t('secrets.said.made'))}
      onDone={() => {
        void known.refresh()
        if (!made.current?.proposal) open(made.current?.name ?? nameOfDraft(draft))
      }}
    >
      <AboutFields draft={draft} change={about.change} wrong={about.wrong} choices={about.choices} isNew />
      {draft.place === 'stored' && <ValueFields label={t('secrets.value')} hint={t('secrets.value.later')} fields={null} given={given} change={(field, text) => setGiven({ [field]: text })} wrong={about.wrong} />}
    </ReasonDialog>
  )
}

export function ChangeSecret({ area, one, at, refresh }: { area: string; one: OneSecret; at: number | null; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isOpen, setOpen] = useState(false)
  const about = useAbout(area, draftOf(one), { isNew: false, isOpen })
  /** The change that the person has before them: a newer one does not take its place while they write. */
  const seen = useRef(one)
  const done = useRef<Answer<'secrets.change'> | null>(null)
  const holds = (draft: Draft): boolean => JSON.stringify(aboutOf(draftOf(one))) === JSON.stringify(aboutOf(draft))
  return (
    <ReasonDialog
      label={t('secrets.change')}
      confirmLook="main"
      title={t('secrets.change.title', { name: titleOf(one) })}
      confirm={t('changes.change.now')}
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        setOpen(true)
        seen.current = one
        about.begin(draftOf(one))
        done.current = null
      }}
      onClose={() => setOpen(false)}
      isReady={() => about.isReady()}
      send={(reason) => about.sending(async () => void (done.current = await client('secrets.change', { params: { area, secret: one.name }, body: { ...aboutOf(about.draft), replaces: seen.current.change, reason } })))}
      failed={(failure) => {
        // whoever sends once more after "somebody else has changed it" has read that
        if (failure.error?.reason === 'behind') seen.current = one
        return <Refused failure={failure} />
      }}
      refresh={() => void refresh()}
      at={at}
      hasArrived={() => holds(about.draft)}
      said={() => t(done.current?.proposal ? 'changes.said.waits' : 'changes.said.changed')}
      onDone={() => void refresh()}
    >
      <AboutFields draft={about.draft} change={about.change} wrong={about.wrong} choices={about.choices} isNew={false} />
    </ReasonDialog>
  )
}
