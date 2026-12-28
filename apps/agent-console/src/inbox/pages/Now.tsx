/** What the business system says today about the data behind an approval: one sentence about all of it, and at each source what is different. */
import { type Fields, insideOf, nameOf } from '@nexgile/agent-spec/values'
import { useState } from 'react'
import { useAnswer, useTexts } from '../../state/console.tsx'
import type { Times } from '../../runs/times.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Now, NowChange } from '../words.ts'
import type { InboxPlace } from './parts.tsx'
import { Values } from './Values.tsx'

/** It asks a business system each time, so not as often as the rest of the page. */
const EVERY_MS = 60_000

/** Asks while the approval is open. `null`: there is nothing to ask. */
export function useNowOf(place: InboxPlace, id: string) {
  return useAnswer('approvals.now', { params: { area: place.area.id, approval: id } }, { every: EVERY_MS })
}

export function NowOfAll({ now, times }: { now: ReturnType<typeof useNowOf>; times: Times }) {
  const { t } = useTexts()
  const { data, error, refresh } = now
  /** How often this person has asked. Without that, only a new answer is read out, and not each minute that it is still the same. */
  const [asked, setAsked] = useState(0)
  const askNow = async (): Promise<void> => {
    await refresh()
    setAsked((before) => before + 1)
  }
  return (
    <div className="mb-3">
      <Said when={JSON.stringify([asked, data?.kind, data?.why, data?.changes])}>
        {data === undefined ? (
          <p className="text-label text-secondary">{t(error ? 'inbox.now.cannot_tell.unavailable' : 'inbox.now.asking')}</p>
        ) : data.kind === 'same' ? (
          <p className="text-label">{t('inbox.now.same', { at: times.moment(data.at) })}</p>
        ) : (
          <Notice kind={data.kind === 'changed' ? 'bad' : 'info'} title={t(data.kind === 'changed' ? 'inbox.now.changed' : 'inbox.now.cannot_tell')}>
            <p>{t(data.kind === 'changed' ? 'inbox.now.changed.more' : `inbox.now.cannot_tell.${data.why ?? 'unavailable'}`)}</p>
            {data.isCut && <p>{t('inbox.now.cut')}</p>}
            <p className="text-secondary">{t('inbox.now.at', { at: times.moment(data.at) })}</p>
          </Notice>
        )}
      </Said>
      {(data !== undefined || error) && (
        <Button className="mt-2" onClick={() => void askNow()}>
          {t('inbox.now.again')}
        </Button>
      )}
    </div>
  )
}

/** In the box of the source that it came from. */
export function NowOfOne({ now, receipt, fields, times }: { now: Now | undefined; receipt: string; fields: Fields; times: Times }) {
  const { t } = useTexts()
  const changes = now?.changes.filter((change) => change.receipt === receipt) ?? []
  if (changes.length === 0) return null
  return (
    <div className="mb-2 rounded-md border border-destructive/40 bg-destructive-tint px-3 py-2">
      <p className="font-semibold">{t('inbox.now.here')}</p>
      <ul className="divide-y divide-subtle">
        {changes.map((change, index) => (
          <li key={index} className="py-1">
            <Change change={change} fields={fields} times={times} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function Change({ change, fields, times }: { change: NowChange; fields: Fields; times: Times }) {
  const { t } = useTexts()
  if (change.values === 'other_person') return <p>{t('inbox.now.other_person')}</p>
  const name = [change.record, change.field === null ? null : nameOf([change.field], fields)].filter((part) => part !== null).map(visible).join(': ')
  const inside = change.field === null ? fields : insideOf([change.field], fields)
  return (
    <>
      <p className="break-words">
        <bdi className="font-medium">{name || t('inbox.now.whole')}</bdi>
      </p>
      {change.isGone ? (
        <p>{t('inbox.now.gone')}</p>
      ) : change.values === 'too_large' ? (
        <p>{t('inbox.data.too_large')}</p>
      ) : (
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          <Side title={t('inbox.now.then')} value={change.before} fields={inside} times={times} />
          <Side title={t('inbox.changes.now')} value={change.now} fields={inside} times={times} isNow />
        </dl>
      )}
    </>
  )
}

function Side({ title, value, fields, times, isNow = false }: { title: string; value: unknown; fields: Fields; times: Times; isNow?: boolean }) {
  const { t } = useTexts()
  return (
    <div className="min-w-0">
      <dt className="text-secondary">{title}</dt>
      <dd className={isNow ? 'font-medium' : ''}>{value === undefined ? t('inbox.changes.notThere') : <Values value={value} fields={fields} times={times} />}</dd>
    </div>
  )
}
