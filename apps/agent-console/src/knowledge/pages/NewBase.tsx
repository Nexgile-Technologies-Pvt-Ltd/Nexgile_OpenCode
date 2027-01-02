/** "New knowledge base": its name and who answers for it. All the rest has a usual value, and can be changed later. */
import { useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { basePath } from '../address.ts'
import type { SavedBase } from '../saved-base.ts'
import { askedBase, firstWritten, idOf, settingsOf, type Written, type Wrong, writtenFrom, wrongIn } from '../settings.ts'
import { giveTo } from '../taking-in.ts'
import { noteWanted } from '../wanted-by.ts'
import type { Base } from '../words.ts'
import { Refused } from './Refused.tsx'
import { AccessFields, ApprovalField, AsOneFields, NameFields, OwnerField, RuleFields, useChoices, WritersField, wrongText } from './SettingsFields.tsx'

/** Out of a base that somebody has saved as a file. */
const FROM_FILE = { path: 'knowledge-bases/from-file', load: async () => (await import('./ReadSaved.tsx')).ReadSaved }

export interface NewBaseProps {
  area: AreaOfMe
  /** Those that are there, and when the page heard of them. */
  bases: readonly Base[]
  at: number | null
  refresh(): void
}

export function NewBase({ area, bases, at, refresh }: NewBaseProps) {
  const { t, language } = useTexts()
  const { client, address } = useConsole()
  const leadOn = useWayOn()
  // the page of a release leads here with the name of the base that it lacks, and with those who will ask its agents
  const [wanted] = useState(() => askedBase(address.query()))
  const asked = wanted !== null && bases.every(({ id }) => id !== wanted.id) ? wanted : null
  const first = (): Written => ({ ...firstWritten(area.roles), ...(asked && { title: asked.title, searchers: asked.searchers }) })
  const [written, setWritten] = useState<Written>(first)
  /** Null: the one that the title gives. */
  const [ownId, setOwnId] = useState<string | null>(asked?.id ?? null)
  const [wrong, setWrong] = useState<Wrong>({})
  const [round, setRound] = useState(0)
  const [saved, setSaved] = useState<SavedBase | null>(null)
  const form = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const id = ownId ?? idOf(written.title)
  const isOff = [wrong.id, wrong.labels, wrong.examples, wrong.keepDays].some((one) => one !== undefined)
  const look = (): Wrong => {
    const found = wrongIn(written, id)
    // a title with no letter that can stand in the name gives none, so somebody has to write it
    return found.id === undefined && bases.some((base) => base.id === id) ? { ...found, id: 'taken' } : written.title.trim() === '' && ownId === null ? { ...found, id: undefined } : found
  }
  const change = (more: Partial<Written>): void => setWritten({ ...written, ...more })
  const fields = { written, wrong, onChange: change }
  return (
    <ReasonDialog
      label={`+ ${t('bases.new')}`}
      look="main"
      title={t('bases.new')}
      confirm={t('bases.new.go')}
      reasonLabel={null}
      isForm
      isAsked={asked !== null}
      onOpen={() => {
        setWritten(first())
        setOwnId(asked?.id ?? null)
        setWrong({})
        setSaved(null)
        setRound(round + 1)
      }}
      isReady={() => {
        const found = look()
        setWrong(found)
        const first = (['title', 'owner', 'id', 'labels', 'examples', 'keepDays'] as const).find((field) => found[field] !== undefined)
        if (first) focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${first}"] :is(input, select, textarea)`))
        return first === undefined
      }}
      send={() => client('knowledge_bases.make', { params: { area: area.id }, body: { id, ...settingsOf(written) } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={refresh}
      at={at}
      hasArrived={() => bases.some((base) => base.id === id && base.title === written.title.trim() && base.owner === written.owner)}
      said={() => t('bases.new.said')}
      onDone={() => {
        if (saved) giveTo(area.id, id, saved)
        if (asked?.release && asked.id === id) noteWanted(area.id, id, asked.release)
        leadOn(basePath(area.id, id))
      }}
    >
      <div key={round} ref={form} className="space-y-4">
        {asked && <Notice>{t(asked.searchers.length > 0 ? 'bases.new.asked.for' : 'bases.new.asked', { id: asked.id, roles: new Intl.ListFormat(language).format(asked.searchers) })}</Notice>}
        {saved ? (
          <Notice>{t('bases.new.filled', { title: visible(saved.base.title) })}</Notice>
        ) : (
          <OpenPage
            page={FROM_FILE} isQuiet
            onRead={(one) => {
              setSaved(one)
              setWrong({})
              setWritten({ ...written, ...writtenFrom(one.base) })
              // packages know it by this name, also in the other area
              if (asked === null && /^[a-z][a-z0-9-]{0,62}$/.test(one.base.id)) setOwnId(one.base.id)
            }}
          />
        )}
        <NameFields {...fields} choices={NO_CHOICES} />
        <Rest area={area} id={id} isOpen={isOff} onId={setOwnId} {...fields} />
      </div>
    </ReasonDialog>
  )
}

const NO_CHOICES = { roles: [], packages: [] }

/** What the Runtime is asked for as soon as the dialog opens, and not before. */
function Rest({ area, id, isOpen, onId, ...fields }: { area: AreaOfMe; id: string; isOpen: boolean; onId(id: string): void; written: Written; wrong: Wrong; onChange(more: Partial<Written>): void }) {
  const { t } = useTexts()
  const choices = useChoices(area.id)
  const [isMore, setMore] = useState(false)
  const { owner, editors } = fields.written
  const mayBring = area.roles.some((role) => role === 'administrator' || role === owner || editors.includes(role))
  const all = { ...fields, choices }
  return (
    <>
      <OwnerField {...all} />
      {owner !== '' && !mayBring && <Notice>{t('bases.new.notYours')}</Notice>}
      <ApprovalField {...all} />
      <details open={isMore || isOpen} onToggle={(event) => setMore(event.currentTarget.open)}>
        <summary className="min-h-8 cursor-pointer text-label font-medium pointer-coarse:min-h-11">{t('bases.new.more')}</summary>
        <div className="mt-3 space-y-4">
          <Field field="id" label={t('bases.form.id')} hint={t('bases.form.id.more')} error={wrongText(t, fields.wrong.id)}>
            {(shared) => <input {...shared} value={id} maxLength={63} spellCheck={false} autoCapitalize="none" onChange={(event) => onId(event.target.value)} />}
          </Field>
          <AsOneFields area={area.id} {...all} />
          <AccessFields {...all} />
          <WritersField {...all} />
          <RuleFields {...all} />
        </div>
      </details>
    </>
  )
}
