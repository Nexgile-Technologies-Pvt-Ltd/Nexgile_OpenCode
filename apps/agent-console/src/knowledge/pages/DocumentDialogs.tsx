/** What somebody says about a document beside its text: its title, where the original is, what is known about it, and who may read it. */
import { useId, useRef, useState } from 'react'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import type { Saw } from '../../ui/use-saw.ts'
import { fieldsOf, LONGEST_LIST, LONGEST_NAME, MOST_FIELDS, saidFields, type WrittenField } from '../fields.ts'
import { readerName } from '../words.ts'
import type { OfDocument } from './BaseDocumentPage.tsx'
import { Refused } from './Refused.tsx'
import { RolesField } from './SettingsFields.tsx'

const isAddress = (text: string): boolean => {
  try {
    return /^https?:$/.test(new URL(text).protocol)
  } catch {
    return false
  }
}

/** `send`: with the version of the base in which the person has seen the document. */
export function AboutDocument({ area, base, document, at, refresh, onOpen, onClose, send, isMine, onSaved }: OfDocument & { onOpen(): void; onClose(): void; send: Saw<number>['send']; isMine(): boolean; onSaved(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { name, fields, said } = document
  const [title, setTitle] = useState(document.title)
  const [address, setAddress] = useState(document.address ?? '')
  const [written, setWritten] = useState<readonly WrittenField[]>([])
  const [wrong, setWrong] = useState<{ title?: boolean; address?: boolean; field?: number | null }>({})
  const form = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const ofFile = Object.entries(fields).filter(([field]) => !said.includes(field))
  const change = (index: number, more: Partial<WrittenField>): void => setWritten(written.map((one, at) => (at === index ? { ...one, ...more } : one)))
  return (
    <ReasonDialog
      label={t('bases.about.change')}
      title={t('bases.about.title', { title: visible(document.title) })}
      confirm={t('bases.change.go')}
      confirmLook="main"
      reasonLabel={null}
      isForm
      onOpen={() => {
        onOpen()
        setTitle(document.title)
        setAddress(document.address ?? '')
        setWritten(saidFields(document))
        setWrong({})
      }}
      isReady={() => {
        const found = { title: title.trim() === '', address: address.trim() !== '' && !isAddress(address.trim()), field: fieldsOf(written).lacks }
        setWrong(found)
        const place = found.title ? '[data-field="title"] input' : found.address ? '[data-field="address"] input' : found.field !== null ? `[data-line="${found.field}"] input` : null
        if (place) focusOn(() => form.current?.querySelector<HTMLElement>(place))
        return place === null
      }}
      send={() => send((seen) => client('knowledge_bases.change', { params: { area: area.id, base: base.id }, query: { wait: 15 }, body: { put: [{ name, title: title.trim(), address: address.trim() || null, fields: fieldsOf(written).fields }], seen } }, { timeoutMs: 60_000 }))}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void refresh()}
      at={at}
      onClose={onClose}
      hasArrived={isMine}
      said={() => t('bases.about.said')}
      onDone={onSaved}
    >
      <div ref={form} className="space-y-4">
        <Field field="title" label={t('bases.about.name')} error={wrong.title ? t('bases.form.missing') : null}>
          {(shared) => <input {...shared} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />}
        </Field>
        <Field field="address" label={t('bases.about.address')} hint={t('bases.about.address.more')} error={wrong.address ? t('bases.about.address.wrong') : null}>
          {(shared) => <input {...shared} inputMode="url" autoCapitalize="none" spellCheck={false} value={address} maxLength={2000} onChange={(event) => setAddress(event.target.value)} />}
        </Field>
        <Choices field="fields" label={t('bases.about.fields')} hint={t('bases.about.fields.more')} error={wrong.field === null || wrong.field === undefined ? null : t('bases.about.fields.wrong', { number: wrong.field + 1 })}>
          {written.map((one, index) => (
            <div key={index} data-line={index} className="mb-2 flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 basis-32 text-label">
                <span className="mb-1 block text-secondary">{t('bases.about.field')}</span>
                <input value={one.name} maxLength={LONGEST_NAME} onChange={(event) => change(index, { name: event.target.value })} className={FIELD} />
              </label>
              <label className="min-w-0 flex-2 basis-40 text-label">
                <span className="mb-1 block text-secondary">{t('bases.about.values')}</span>
                <input value={one.values} maxLength={LONGEST_LIST} onChange={(event) => change(index, { values: event.target.value })} className={FIELD} />
              </label>
              <Button aria-label={t('bases.about.remove', { number: index + 1 })} onClick={() => setWritten(written.filter((_, at) => at !== index))}>
                {t('sending.takeOut')}
              </Button>
            </div>
          ))}
          {written.length < MOST_FIELDS && (
            <Button
              onClick={() => {
                setWritten([...written, { name: '', values: '' }])
                focusOn(() => form.current?.querySelector<HTMLElement>(`[data-line="${written.length}"] input`))
              }}
            >
              {t('bases.about.add')}
            </Button>
          )}
        </Choices>
        {ofFile.length > 0 && <p className="text-label text-secondary wrap-anywhere">{t('bases.about.ofFile', { fields: ofFile.map(([field, values]) => `${visible(field)}: ${values.map(visible).join(', ')}`).join(' · ') })}</p>}
      </div>
    </ReasonDialog>
  )
}

export function ReadersOfDocument({ area, base, document, at, refresh }: OfDocument) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { name, readers = null, people: named = [] } = document
  const [isForAll, setForAll] = useState(true)
  const [roles, setRoles] = useState<readonly string[]>([])
  const [people, setPeople] = useState<ReadonlyArray<{ id: string; name: string | null }>>([])
  const [isEmpty, setEmpty] = useState(false)
  // what the person saw when the window opened: the page under it can hear of a change of somebody else meanwhile
  const [was, setWas] = useState(readers)
  const chosen = isForAll ? null : [...roles.map((role) => `role:${role}`), ...people.map(({ id }) => `person:${id}`)]
  return (
    <ReasonDialog
      label={t('bases.readers.change')}
      title={t('bases.readers.title', { title: visible(document.title) })}
      confirm={t('bases.change.go')}
      confirmLook="main"
      reasonLabel={null}
      isForm
      onOpen={() => {
        setWas(readers)
        setForAll(readers === null)
        setRoles((readers ?? []).flatMap((one) => (one.startsWith('role:') ? [one.slice(5)] : [])))
        setPeople(named)
        setEmpty(false)
      }}
      isReady={() => {
        setEmpty(chosen?.length === 0)
        return chosen?.length !== 0
      }}
      send={() => client('knowledge_bases.set_readers', { params: { area: area.id, base: base.id }, query: { name }, body: { readers: chosen, was } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void refresh()}
      at={at}
      hasArrived={() => JSON.stringify(readers?.toSorted() ?? null) === JSON.stringify(chosen?.toSorted() ?? null)}
      said={() => t('bases.readers.said')}
      onDone={() => void refresh()}
    >
      <p className="text-label">{t('bases.readers.more')}</p>
      <div className="space-y-1">
        {([true, false] as const).map((every) => (
          <label key={String(every)} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
            <input type="radio" name="readers" checked={isForAll === every} onChange={() => setForAll(every)} className="size-4 shrink-0" />
            {t(every ? 'bases.readers.everybody' : 'bases.readers.only')}
          </label>
        ))}
      </div>
      {!isForAll && (
        <>
          <KnownRoles of={base} area={area.id} roles={roles} onChoose={setRoles} />
          {(people.length > 0 || area.roles.includes('administrator')) && <People area={area.id} mayFind={area.roles.includes('administrator')} people={people} onChange={setPeople} />}
        </>
      )}
      {isEmpty && !isForAll && (
        <p role="alert" className="text-label font-medium text-destructive">
          {t('bases.readers.nobody')}
        </p>
      )}
      {people.length === 0 && chosen !== null && <p className="text-label text-secondary">{t('bases.readers.right', { reader: readerName(texts, `role:${base.owner}`) })}</p>}
    </ReasonDialog>
  )
}

/** Whoever looks after the base chooses from all roles of the area. The others see those of the base, and can write another one. */
function KnownRoles({ of: { owner, editors, searchers, may }, area, roles, onChoose }: { of: OfDocument['base']; area: string; roles: readonly string[]; onChoose(roles: string[]): void }) {
  const { t } = useTexts()
  const own = [...new Set([owner, ...editors, ...searchers])].map((role) => ({ role, people: null }))
  const shared = { field: 'roles', label: t('bases.readers.roles'), hint: t('bases.readers.roles.more'), chosen: roles, without: '', onChoose }
  return may.set ? <AllRoles area={area} {...shared} /> : <RolesField {...shared} choices={{ roles: own }} />
}
function AllRoles({ area, ...shared }: { area: string } & Omit<Parameters<typeof RolesField>[0], 'choices'>) {
  const { data } = useAnswer('knowledge_bases.choices', { params: { area } })
  return <RolesField {...shared} choices={{ roles: data?.roles ?? [] }} />
}

function People({ area, mayFind, people, onChange }: { area: string; mayFind: boolean; people: ReadonlyArray<{ id: string; name: string | null }>; onChange(people: ReadonlyArray<{ id: string; name: string | null }>): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [email, setEmail] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | 'nobody' | 'failed'>('idle')
  const find = async (): Promise<void> => {
    if (email.trim() === '' || state === 'busy') return
    setState('busy')
    try {
      const { people: found } = await client('people.find', { params: { area }, query: { email: email.trim() } })
      if (found.length === 0) return setState('nobody')
      onChange([...people, ...found.filter((one) => !people.some((other) => other.id === one.id))])
      setEmail('')
      setState('idle')
    } catch {
      setState('failed')
    }
  }
  return (
    <Choices field="people" label={t('bases.readers.people')} error={null}>
      {people.length > 0 && (
        <ul className="mb-2 space-y-1">
          {people.map(({ id: person, name }) => (
            <li key={person} className="flex items-center justify-between gap-2 text-label">
              <span className="min-w-0 wrap-anywhere">{visible(name ?? t('bases.reader.person', { id: person }))}</span>
              <Button aria-label={t('sending.takeOut.of', { title: visible(name ?? person) })} onClick={() => onChange(people.filter((one) => one.id !== person))}>
                {t('sending.takeOut')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {mayFind && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-48 text-label">
            <span className="mb-1 block text-secondary">{t('bases.readers.email')}</span>
            <input
              type="email"
              enterKeyHint="search"
              value={email}
              maxLength={300}
              aria-describedby={state === 'nobody' || state === 'failed' ? id : undefined}
              onChange={(event) => setEmail(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || email.trim() === '') return
                event.preventDefault()
                void find()
              }}
              className={FIELD}
            />
          </label>
          <Button disabled={state === 'busy'} onClick={() => void find()}>
            {t('bases.readers.find')}
          </Button>
        </div>
      )}
      {(state === 'nobody' || state === 'failed') && (
        <p id={id} role="alert" className="mt-1 text-label font-medium text-destructive">
          {t(state === 'nobody' ? 'bases.readers.unknown' : 'bases.unsure')}
        </p>
      )}
    </Choices>
  )
}
