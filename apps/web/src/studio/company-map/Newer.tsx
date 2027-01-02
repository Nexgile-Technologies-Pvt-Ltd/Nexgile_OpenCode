/** What a newer version of the company map would do to a project, in a sentence, and the two ways on (CMP-5): look at the difference, or take it. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { CompanyMapVersionMark, StudioSharedKey, StudioTakeEffect } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useKeptAnswer, useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { Refused } from '../skills/parts'
import { NOTHING_SAID, useTake } from './use-project-map'
import { companyMapProblem, takeWords, testWords, TOUCH } from './words'

/** Nobody has to say anything: no place that both changed, no name for a source, nobody who would read about a source that they may not ask, and no thing that they see only a part of. Then the press takes it. */
export const asksNothing = ({ entries, conflicts, refused, sources, rows, readers, withoutPaper }: StudioTakeEffect): boolean =>
  conflicts.length === 0 && refused.length === 0 && rows.tables === 0 && readers.closed.length === 0 && withoutPaper === 0 && sources.every(({ is }) => is === 'there') && entries.some(({ becomes }) => becomes !== 'same' && becomes !== 'kept') && entries.every(({ inPart }) => !inPart)

export interface NewerProps {
  client: StudioClient
  projectId: string
  /** The version of the project, and that of the map: with another one the effect is another one. */
  version: number
  map: CompanyMapVersionMark
  /** Null: every newer text. */
  keys: readonly StudioSharedKey[] | null
  mayTake: boolean
  /** Opens the dialog with the whole difference. */
  onLook(): void
  onTaken(effect: StudioTakeEffect): void
  /** The sentence and the buttons stand in different places of a page. */
  children(parts: { tests: string; buttons: JSX.Element; refused: JSX.Element | null }): JSX.Element
}

export function Newer({ client, projectId, version, map, keys, mayTake, onLook, onTaken, children }: NewerProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const entries = JSON.stringify(keys ?? [])
  const read = useRead(useCallback((signal: AbortSignal) => client.call('studio.companyMap.effect', { params: { orgId, projectId }, body: { entries: JSON.parse(entries) } }, { signal }), [client, orgId, projectId, entries, version, map.at])) // eslint-disable-line react-hooks/exhaustive-deps -- another version has another effect
  const { value: effect } = useKeptAnswer(read)
  const { busy, error, take } = useTake(client, { orgId, projectId }, (_saved, taken) => onTaken(taken), read.again)
  const press = () => {
    if (busy) return
    // without the effect, or with something that only a person can say, they see it first
    if (effect !== null && !read.reading && asksNothing(effect)) take(effect, NOTHING_SAID, keys === null)
    else onLook()
  }
  return children({
    tests: effect === null ? '' : testWords(t, effect.tests),
    buttons: (
      <>
        <SecondaryButton className={TOUCH} onClick={onLook} disabled={busy} data-map-difference="" data-ready={effect === null ? undefined : ''}>{t('studio.companyMap.difference')}</SecondaryButton>
        {mayTake && <PrimaryButton className={TOUCH} onClick={press} disabled={busy} data-map-newer="">{busy ? t('studio.companyMap.take.taking') : takeWords(t, map)}</PrimaryButton>}
      </>
    ),
    refused: error === null ? null : <Refused error={error} problemOf={companyMapProblem} />,
  })
}
