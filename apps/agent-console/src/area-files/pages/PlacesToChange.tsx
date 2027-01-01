/** The places for links with the ways to make, change and take away one. Each is a setting of the area, so every change has a reason, and one that leads elsewhere a second administrator. */
import { type ReactNode, type RefObject, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { GoBack, Rules, type SettingButtonProps, useSending, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { Refused } from '../../settings/pages/Refused.tsx'
import type { Proposal, Setting } from '../../settings/words.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed } from '../../ui/Page.tsx'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { draftOf, emptyDraft, type LinkPlace, type LinkWay, missingIn, nameOfPlace, type PlaceDraft, type PlaceField, valueOf } from '../link-places.ts'
import type { Space } from '../look.ts'

const settingOf = (place: string): string => `linkPlaces.${place}`

interface PlacesToChangeProps {
  area: string
  /** Of the person who is signed in. */
  me: string
  links: Space['links']
  refresh(): void
}

export function PlacesToChange({ area, me, links: { places, over }, refresh }: PlacesToChangeProps) {
  const { t } = useTexts()
  const params = { area }
  const settings = useAnswer('settings.list', { params })
  const proposals = useAnswer('settings.proposals', { params })
  const refreshAll = (): void => void Promise.all([settings.refresh(), proposals.refresh()]).then(refresh)
  const rest = { area, me, proposals: proposals.data?.proposals ?? [], at: settings.at, refresh: refreshAll }
  const all = settings.data?.settings ?? []
  // one that waits for a second administrator is no place yet
  const waiting = rest.proposals.filter(({ name }) => name.startsWith('linkPlaces.') && !places.some(({ place }) => settingOf(place) === name))
  return (
    <div className="space-y-3">
      {places.length === 0 && <p className="text-label">{t('areaFiles.byLink.none')}</p>}
      {places.length > 0 && (
        <ul className="space-y-3">
          {places.map((place) => (
            <OnePlace key={place.place} place={place} over={over} setting={all.find(({ name }) => name === settingOf(place.place)) ?? null} rest={rest} />
          ))}
        </ul>
      )}
      {waiting.length > 0 && <p className="text-label">{t('areaFiles.links.waits', { count: waiting.length })}</p>}
      {!settings.data && <Failed error={settings.error} />}
      {over.length === 0 ? <p className="text-label text-secondary">{t('areaFiles.links.noWay')}</p> : settings.data && <NewPlace over={over} settings={all} rest={rest} />}
    </div>
  )
}

type Rest = Omit<SettingButtonProps, 'setting'>

function OnePlace({ place, over, setting, rest }: { place: LinkPlace; over: readonly LinkWay[]; setting: Setting | null; rest: Rest }) {
  const { t } = useTexts()
  const title = visible(place.title)
  const waits = setting !== null && rest.proposals.some(({ name }) => name === setting.name)
  return (
    <li className="rounded-lg border border-subtle px-3 py-2">
      <p className="font-medium wrap-anywhere">{title}</p>
      <p className="text-label wrap-anywhere text-secondary">
        {t('areaFiles.links.over', { connection: visible(place.connection) })}
        {place.below !== null && (
          <>
            {' · '}
            {t('areaFiles.links.folder')} <bdi dir="ltr">{visible(place.below)}</bdi>
          </>
        )}
      </p>
      {place.looksItself && <p className="text-label text-secondary">{t('areaFiles.links.looksItself.is')}</p>}
      <p className="text-label text-secondary">
        {t('areaFiles.links.name')} <code className="font-mono text-mono-ui wrap-anywhere">{place.place}</code>
      </p>
      {waits && (
        <p id={waitsId(setting.name)} className="mt-1 text-label">
          {t('changes.waits')}
        </p>
      )}
      {setting && ['free', 'stricter'].includes(setting.may) && (
        <div className="mt-2 flex flex-wrap gap-2">
          <ChangePlace place={place} over={over} setting={setting} rest={rest} />
          {(setting.file === null || setting.change !== null) && (
            <GoBack
              {...rest}
              setting={setting}
              to={0}
              {...(setting.file === null && {
                words: { label: t('areaFiles.links.takeAway'), title: t('areaFiles.links.takeAway.title', { title }), confirm: t('areaFiles.links.takeAway.now'), more: <p className="text-label">{t('areaFiles.links.takeAway.more')}</p>, said: t('areaFiles.links.takeAway.done') },
              })}
            />
          )}
        </div>
      )}
    </li>
  )
}

function ChangePlace({ place, over, setting, rest }: { place: LinkPlace; over: readonly LinkWay[]; setting: Setting; rest: Rest }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const sending = useSending({ ...rest, setting })
  const form = usePlace(() => draftOf(place), over)
  return (
    <ReasonDialog
      label={t('changes.change')}
      named={t('areaFiles.links.change.title', { title: visible(place.title) })}
      title={t('areaFiles.links.change.title', { title: visible(place.title) })}
      confirm={t('changes.change.now')}
      offBecause={sending.offBecause}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        form.begin()
        sending.open()
      }}
      isReady={form.isReady}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area: rest.area, name: setting.name }, body: { value: valueOf(form.draft), replaces, reason, ...sending.knows() } }))}
      failed={sending.failed}
      refresh={rest.refresh}
      at={rest.at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={rest.refresh}
    >
      <PlaceFields form={form} over={over}>
        <Rules setting={setting} />
      </PlaceFields>
    </ReasonDialog>
  )
}

function NewPlace({ over, settings, rest }: { over: readonly LinkWay[]; settings: readonly Setting[]; rest: Rest }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const form = usePlace(() => emptyDraft(over), over)
  const sent = useRef('')
  const state = useRef<Answer<'settings.set'>['state']>('changed')
  const isMine = (one: { by: { id: string }; reason: string }, reason: string): boolean => one.by.id === rest.me && one.reason === reason
  return (
    <ReasonDialog
      label={t('areaFiles.links.new')}
      title={t('areaFiles.links.new.title')}
      confirm={t('areaFiles.links.new.now')}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={form.begin}
      isReady={form.isReady}
      send={async (reason) => {
        sent.current = nameOfPlace(form.draft.title, new Set([...settings, ...(rest.proposals as readonly Proposal[])].map(({ name }) => name.replace(/^linkPlaces\./, ''))))
        state.current = (await client('settings.set', { params: { area: rest.area, name: settingOf(sent.current) }, body: { value: valueOf(form.draft), replaces: null, reason } })).state
      }}
      failed={(failure) => <Refused failure={failure} />}
      refresh={rest.refresh}
      at={rest.at}
      hasArrived={({ reason }: Failure) => {
        const waits = rest.proposals.some((one) => one.name === settingOf(sent.current) && isMine(one, reason))
        if (waits) state.current = 'waits'
        return waits || settings.some((one) => one.name === settingOf(sent.current) && one.change !== null && isMine(one.change, reason))
      }}
      said={() => (state.current === 'waits' ? t('changes.said.waits') : t('areaFiles.links.new.done'))}
      onDone={rest.refresh}
    >
      <PlaceFields form={form} over={over}>
        <ul className="space-y-1 text-label">
          <li>{t('changes.rule.atOnce')}</li>
          {form.draft.looksItself && <li>{t('changes.rule.second')}</li>}
        </ul>
      </PlaceFields>
    </ReasonDialog>
  )
}

interface PlaceForm {
  draft: PlaceDraft
  missing: readonly PlaceField[]
  box: RefObject<HTMLDivElement>
  change(to: Partial<PlaceDraft>): void
  begin(): void
  /** False, and the first field that says nothing has the focus. */
  isReady(): boolean
}

function usePlace(first: () => PlaceDraft, over: readonly LinkWay[]): PlaceForm {
  const [draft, setDraft] = useState(first)
  const [missing, setMissing] = useState<readonly PlaceField[]>([])
  const box = useRef<HTMLDivElement>(null)
  return {
    draft, missing, box,
    change: (to) => setDraft((before) => ({ ...before, ...to })),
    begin() {
      setDraft(first())
      setMissing([])
    },
    isReady() {
      const found = missingIn(draft, over)
      setMissing(found)
      if (found[0]) box.current?.querySelector<HTMLElement>(`[data-field="${found[0]}"] :is(input, select)`)?.focus()
      return found.length === 0
    },
  }
}

const WRONG = { title: 'areaFiles.links.title.missing', connection: 'areaFiles.links.connection.missing', below: 'areaFiles.links.below.missing' } as const

function PlaceFields({ form: { draft, missing, box, change }, over, children }: { form: PlaceForm; over: readonly LinkWay[]; children: ReactNode }) {
  const { t } = useTexts()
  const wrong = (field: PlaceField): string | null => (missing.includes(field) ? t(WRONG[field]) : null)
  const needsFolder = over.find(({ connection }) => connection === draft.connection)?.needsFolder ?? true
  return (
    <div ref={box} className="space-y-4">
      <p className="text-label">{t('areaFiles.links.who')}</p>
      <Field field="title" label={t('areaFiles.links.title')} hint={t('areaFiles.links.title.hint')} error={wrong('title')}>
        {(shared) => <input {...shared} type="text" maxLength={80} autoComplete="off" value={draft.title} onChange={({ target }) => change({ title: target.value })} />}
      </Field>
      <Field field="connection" label={t('areaFiles.links.connection')} hint={t('areaFiles.links.connection.hint')} error={wrong('connection')}>
        {(shared) => (
          <select {...shared} value={draft.connection} onChange={({ target }) => change({ connection: target.value })}>
            {!over.some(({ connection }) => connection === draft.connection) && <option value={draft.connection}>{draft.connection === '' ? t('areaFiles.links.connection.choose') : visible(draft.connection)}</option>}
            {over.map(({ connection }) => (
              <option key={connection} value={connection}>
                {visible(connection)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field field="below" label={t(needsFolder ? 'areaFiles.links.below' : 'areaFiles.links.below.more')} hint={t(needsFolder ? 'areaFiles.links.below.hint' : 'areaFiles.links.below.more.hint')} error={wrong('below')}>
        {(shared) => <input {...shared} type="text" dir="ltr" maxLength={2000} autoComplete="off" spellCheck={false} value={draft.below} onChange={({ target }) => change({ below: target.value })} />}
      </Field>
      <label className="flex min-h-9 items-start gap-2 pointer-coarse:min-h-11">
        <input type="checkbox" className="mt-1" checked={draft.looksItself} onChange={({ target }) => change({ looksItself: target.checked })} />
        <span>
          <span className="block text-label font-medium">{t('areaFiles.links.looksItself')}</span>
          <span className="block text-label text-secondary">{t('areaFiles.links.looksItself.hint')}</span>
        </span>
      </label>
      {children}
    </div>
  )
}
