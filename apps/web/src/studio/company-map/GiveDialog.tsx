/**
 * Gives entries of a project to the company map (CMP-5). First somebody chooses them, then the page says what the map would get: a draft, or a proposal beside what it says already. Nothing counts
 * there before somebody approves it, who did not write it here.
 */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_COMPANY_MAP_LIMITS as L, type StudioGiveEffect, type StudioGiven, type StudioMapGive, type StudioSharedKey } from '@nexgile/platform-client'
import { lowerCase } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { Problem, Reading } from '../changes/parts'
import { useKeptAnswer, useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { FIELD, useStep } from '../release/parts'
import { Badge, Refused } from '../skills/parts'
import { useUnsentText } from '../unsent'
import { Changed, Entry, useFolded } from './parts'
import { companyMapProblem, counted, isOld, nameOfKey } from './words'

export interface GiveDialogProps {
  client: StudioClient
  project: { id: string; title: string }
  /** The entry that somebody came with. Null: they choose. */
  keys: readonly StudioSharedKey[] | null
  onClose(): void
  onGiven(given: StudioGiven): void
}

export function GiveDialog({ client, project, keys, onClose, onGiven }: GiveDialogProps) {
  const [chosen, setChosen] = useState<readonly StudioSharedKey[]>(keys ?? [])
  const [isChoosing, setChoosing] = useState(keys === null)
  return isChoosing
    ? <Choose client={client} project={project} chosen={chosen} onChosen={setChosen} onClose={onClose} onGoOn={() => setChoosing(false)} />
    : <Look client={client} project={project} keys={chosen} onClose={onClose} onBack={keys === null ? () => setChoosing(true) : undefined} onGiven={onGiven} />
}

/** More than these can be searched. */
const FEW = 8
function Choose({ client, project, chosen, onChosen, onClose, onGoOn }: Pick<GiveDialogProps, 'client' | 'project' | 'onClose'> & { chosen: readonly StudioSharedKey[]; onChosen(next: readonly StudioSharedKey[]): void; onGoOn(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [words, setWords] = useState('')
  const read = useRead(useCallback((signal: AbortSignal) => client.call('studio.companyMap.ofProject', { params: { orgId, projectId: project.id } }, { signal }), [client, orgId, project.id]))
  const { value, error } = useKeptAnswer(read)
  // a copy that says the same as the map has nothing to give
  const all = value ? [...value.own.map((one) => ({ ...one, is: one.inMap ? 'beside' as const : 'own' as const })), ...value.copies.filter(({ changed }) => changed).map((one) => ({ ...one, is: 'changed' as const }))] : []
  const asked = lowerCase(words.normalize('NFKC')).split(/\s+/).filter(Boolean)
  const found = all.filter(({ title, id }) => asked.every((word) => lowerCase(`${title} ${id}`.normalize('NFKC')).includes(word)))
  const [shown, more, list] = useFolded(found)
  const names = new Set(chosen.map(nameOfKey))
  return (
    <SettingsDialog
      name="choose-for-map" title={t('studio.companyMap.give.title')} wide="lg" scrollBody steady onClose={onClose} onSubmit={() => { if (chosen.length > 0) onGoOn() }}
      description={<p>{t('studio.companyMap.give.about')}</p>}
      actions={
        <>
          <span role="status" className="me-auto self-center text-label-sm" data-chosen={chosen.length}>{chosen.length > 0 && t('studio.companyMap.choose.chosen', counted(chosen.length))}</span>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={chosen.length === 0} data-give-look="">{t('studio.companyMap.give.look')}</PrimaryButton>
        </>
      }
    >
      {error !== null && <Problem error={error} reading={read.reading} onRetry={read.again} />}
      {!value && error === null && <Reading text={t('studio.companyMap.give.readingOwn')} />}
      {value && all.length === 0 && <p className="text-label-sm" data-give-none="">{t('studio.companyMap.give.none')}</p>}
      {all.length > FEW && (
        <input
          type="search" dir="auto" value={words} maxLength={L.search} aria-label={t('studio.companyMap.choose.search')} placeholder={t('studio.companyMap.choose.search')} className={`${FIELD} h-9 w-full pointer-coarse:h-11`} data-give-search=""
          onChange={({ target }) => setWords(target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }}
        />
      )}
      <ul ref={list} role="list" className="flex min-w-0 flex-col divide-y divide-border" data-give-list={found.length}>
        {shown.map((one) => (
          <li key={nameOfKey(one)} className="min-w-0">
            <label className="flex min-h-9 min-w-0 cursor-pointer items-start gap-3 px-1 py-2.5 hover:bg-sunken">
              <input
                type="checkbox" checked={names.has(nameOfKey(one))} className="mt-1 size-4 shrink-0 accent-[var(--accent-solid)]" data-give={nameOfKey(one)}
                onChange={({ target }) => onChosen(target.checked ? [...chosen, { kind: one.kind, id: one.id }].slice(0, L.chosen) : chosen.filter((key) => nameOfKey(key) !== nameOfKey(one)))}
              />
              <Entry of={one}>{one.is !== 'own' && <Badge look="plain" data-give-is={one.is}>{t(one.is === 'changed' ? 'studio.companyMap.give.changed' : 'studio.companyMap.give.inMap')}</Badge>}</Entry>
            </label>
          </li>
        ))}
      </ul>
      {more}
    </SettingsDialog>
  )
}

const LOOK = { new: 'good', beside: 'wait', same: 'plain', taken: 'bad', source: 'bad', missing: 'bad', broken: 'bad' } as const
type Becomes = StudioGiveEffect['entries'][number]['becomes']
const IN: ReadonlySet<Becomes> = new Set(['new', 'beside', 'same'])

function Look({ client, project, keys, onClose, onBack, onGiven }: Pick<GiveDialogProps, 'client' | 'project' | 'onClose' | 'onGiven'> & { keys: readonly StudioSharedKey[]; onBack: (() => void) | undefined }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [sources, setSources] = useState<Readonly<Record<string, string>>>({})
  const [note, setNote] = useUnsentText(`company-map.give.${project.id}`)
  const [old, setOld] = useState<StudioGiveEffect | null>(null)
  const asked = JSON.stringify({ entries: keys, ...(Object.keys(sources).length > 0 && { sources }) })
  const read = useRead(useCallback((signal: AbortSignal) => client.call('studio.companyMap.given', { params: { orgId, projectId: project.id }, body: JSON.parse(asked) }, { signal }), [client, orgId, project.id, asked]))
  const { value: effect, error } = useKeptAnswer(read)
  const once = useOnce()
  const { busy, error: refused, run } = useStep(undefined, companyMapProblem)
  const entries = effect?.entries ?? []
  const [shown, more, list] = useFolded(entries)
  const canGive = effect !== null && effect !== old && !read.reading && entries.every(({ becomes }) => IN.has(becomes)) && entries.some(({ becomes }) => becomes !== 'same')
  const give = () => {
    if (!canGive) return
    const body: StudioMapGive = { entries: [...keys], base: effect.projectVersion, note: note.trim(), ...(Object.keys(sources).length > 0 && { sources: { ...sources } }) }
    void run('give', async () => {
      try {
        const given = await once({ give: keys.map(nameOfKey), note: body.note, sources }, (idempotencyKey, sent: StudioMapGive) => client.call('studio.companyMap.give', { params: { orgId, projectId: project.id }, body: sent }, { idempotencyKey }), body)
        setNote('')
        onGiven(given)
      } catch (caught) {
        if (isOld(caught)) { setOld(effect); read.again() }
        throw caught
      }
    })
  }
  return (
    <SettingsDialog
      name="give-to-map" title={t('studio.companyMap.give.title')} wide="lg" scrollBody busy={busy !== null} onClose={onClose} onSubmit={give} description={<p>{t('studio.companyMap.give.approve')}</p>}
      actions={
        <>
          {onBack && <SecondaryButton onClick={onBack} disabled={busy !== null} className="me-auto" data-give-back="">{t('studio.companyMap.back')}</SecondaryButton>}
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null || !canGive} data-give-to-map="">{t(busy !== null ? 'studio.companyMap.give.giving' : 'studio.companyMap.give.button')}</PrimaryButton>
        </>
      }
    >
      {!effect && error === null && <Reading text={t('studio.companyMap.give.reading')} />}
      {error !== null && (companyMapProblem(t, error).isRefusal ? <Refused error={error} problemOf={companyMapProblem} /> : <Problem error={error} reading={read.reading} onRetry={read.again} />)}
      {effect && (
        <div className="flex min-w-0 flex-col gap-5" data-give-effect={entries.length} data-ready={read.reading ? undefined : ''}>
          <section className="flex min-w-0 flex-col gap-2" aria-label={t('studio.companyMap.give.gets')}>
            <h3 className="text-label font-semibold">{t('studio.companyMap.give.gets')}</h3>
            <ul ref={list} role="list" className="flex min-w-0 flex-col divide-y divide-border">
              {shown.map((entry) => (
                <li key={nameOfKey(entry)} className="flex min-w-0 flex-col gap-1.5 py-3" data-given-entry={nameOfKey(entry)} data-given-becomes={entry.becomes}>
                  <Entry of={entry}><Badge look={LOOK[entry.becomes]}>{t(`studio.companyMap.given.${entry.becomes}`)}</Badge></Entry>
                  <p className="text-label-sm text-secondary">{t(`studio.companyMap.givenAbout.${entry.becomes}`)}{!entry.chosen && ` ${t('studio.companyMap.give.along')}`}</p>
                  {entry.becomes === 'beside' && entry.changes.length > 0 && <Changed of={entry} />}
                </li>
              ))}
            </ul>
            {more}
          </section>
          {effect.connections.length > 0 && (
            <section className="flex min-w-0 flex-col gap-2" aria-label={t('studio.companyMap.give.sources')} data-give-sources={effect.connections.length}>
              <h3 className="text-label font-semibold">{t('studio.companyMap.give.sources')}</h3>
              <p className="text-label-sm text-secondary">{t('studio.companyMap.give.sourcesAbout')}</p>
              {effect.connections.map(({ name, source }, place) => (
                <div key={name} className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={`${id}-${place}`} className="text-label-sm font-medium wrap-anywhere">{t('studio.companyMap.give.source', { name: written(name) })}</label>
                  <select
                    id={`${id}-${place}`} value={sources[name] ?? source?.key ?? ''} disabled={busy !== null} className={`${FIELD} min-h-9 max-w-full self-start pointer-coarse:min-h-11`} data-give-source={name}
                    onChange={({ target: { value } }) => setSources((now) => { const { [name]: _was, ...others } = now; return value === '' ? others : { ...others, [name]: value } })}
                  >
                    <option value="">{t('studio.companyMap.give.sayWhich')}</option>
                    {effect.sources.map(({ key, name: one }) => <option key={key} value={key}>{written(one)}</option>)}
                  </select>
                </div>
              ))}
            </section>
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-note`} className="text-label-sm font-medium">{t('studio.companyMap.give.note')}</label>
            <p id={`${id}-note-hint`} className="text-label-sm text-secondary">{t('studio.companyMap.give.noteHint')}</p>
            <textarea
              id={`${id}-note`} dir="auto" rows={2} value={note} maxLength={L.note} disabled={busy !== null} aria-describedby={`${id}-note-hint`} className={`${FIELD} w-full py-1.5`} data-give-note=""
              onChange={({ target }) => setNote(target.value)}
            />
          </div>
        </div>
      )}
      <Refused error={refused} problemOf={companyMapProblem} />
    </SettingsDialog>
  )
}
