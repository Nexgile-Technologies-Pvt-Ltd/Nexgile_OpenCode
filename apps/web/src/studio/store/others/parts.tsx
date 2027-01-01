/** Small pieces that the pages about projects for other organisations share (LIB-4). */
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_GIVEN_LIMITS, type StudioGivenLicence, type StudioGivenNote, type StudioGivenStop, type StudioGiving, type StudioGivingProject } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import { useReadBack } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { usePress } from '../../meanwhile'
import { useOnce } from '../../once'
import { textOf } from '../../project/name'
import { useStep, WordsField } from '../../release/parts'
import { Refused } from '../parts'
import { BESIDE_WORDS, givenProblem, LICENCE_WORDS } from './given-words'

/** A place in the files of a project, in words. Nobody repeats a secret. */
export function Found<Code extends string>({ places, total, words, hrefOf, name }: { places: ReadonlyArray<{ code: Code; file: string; line: number | null; text: string | null }>; total: number; words: Readonly<Record<Code, string>>; hrefOf?: ((file: string, line: number | null) => string) | undefined; name: string }) {
  const { t } = useTranslation()
  return (
    <>
      <ul role="list" className="mt-2 flex min-w-0 flex-col gap-2 text-label-sm" data-given-places={total} data-given-places-of={name}>
        {places.map(({ code, file, line, text }, index) => {
          const beside = BESIDE_WORDS[file]
          const place = beside ? t(beside) : line === null ? file : t('studio.canvas.place', { file, line: formatNumber(line) })
          return (
            <li key={index} className="min-w-0" data-given-place={code}>
              {/* A folder, such as that of the tests, has no page */}
              {!beside && hrefOf && !file.endsWith('/') ? <ShellLink href={hrefOf(file, line)} className={`font-mono wrap-anywhere ${LINK}`}>{place}</ShellLink> : <span className={`font-medium wrap-anywhere ${beside ? '' : 'font-mono'}`}>{place}</span>}
              <span dir="auto" className="block wrap-anywhere">{t(words[code], { text: written(text ?? '') })}</span>
            </li>
          )
        })}
      </ul>
      {total > places.length && <p className="mt-2 text-label-sm">{t('studio.store.place.first', { shown: formatNumber(places.length), all: formatNumber(total) })}</p>}
    </>
  )
}
export type { StudioGivenNote, StudioGivenStop }

export function LicenceLine({ licence }: { licence: StudioGivenLicence }) {
  const { t } = useTranslation()
  const { name, about } = LICENCE_WORDS[licence]
  return <p className="text-label-sm" data-given-licence={licence}><span className="font-medium">{name}</span> <span className="text-secondary">{t(about)}</span></p>
}

/** What the own organisation gives. An action answers with the same, and the page shows that. */
export function useGiving(client: StudioClient, orgId: string, isOn: boolean) {
  const read = useCallback((signal: AbortSignal) => client.call('studio.giving.get', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, reading, again } = useReadBack(isOn ? read : null)
  const [put, setPut] = useState<{ after: unknown; giving: StudioGiving } | null>(null)
  const onChanged = useCallback((giving: StudioGiving) => setPut({ after: value, giving }), [value])
  return { giving: put && put.after === value ? put.giving : value, error, reading, again, onChanged }
}

export type AskedOfGiving = { ask: 'allow' | 'forbid' } | { ask: 'takeBack'; project: StudioGivingProject; /** The version that waits, or the whole project. */ number: number | null }

const ASKS = {
  allow: { title: 'studio.gift.allow.title', about: 'studio.gift.allow.about', button: 'studio.gift.allow.button' },
  forbid: { title: 'studio.gift.forbid.title', about: 'studio.gift.forbid.about', button: 'studio.gift.forbid.button' },
} as const

/** Questions before a step that changes what the others see. */
export function AskGiving({ client, giving, asked, onClose, onChanged }: { client: StudioClient; giving: StudioGiving; asked: AskedOfGiving; onClose(): void; onChanged(giving: StudioGiving): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const press = usePress(givenProblem)
  const once = useOnce()
  const describe = (error: unknown) => givenProblem(null, error)
  if (asked.ask === 'takeBack') {
    const { project, number } = asked
    if (number === null) return <TakeBackDialog client={client} project={project} onClose={onClose} onChanged={onChanged} />
    return (
      <ConfirmDialog
        name="studio-given-take-back" title={t('studio.gift.takeBack.title', { title: written(project.open!.title) })} description={t('studio.gift.takeBack.aboutWaiting', { number: formatNumber(number) })} danger
        confirmLabel={t('studio.gift.takeBack.button')} busyLabel={t('studio.gift.takeBack.busy')} describe={describe} onClose={onClose}
        onConfirm={() => press().watch((async () => { onChanged(await once(number, (idempotencyKey) => client.call('studio.giving.takeBack', { params: { orgId, givenId: project.id }, body: { number } }, { idempotencyKey }))); onClose() })())}
      />
    )
  }
  const isAllow = asked.ask === 'allow'
  const words = ASKS[asked.ask]
  return (
    <ConfirmDialog
      name={`studio-given-${asked.ask}`} title={t(words.title)} description={t(words.about, { name: written(giving.maker) })}
      confirmLabel={t(words.button)} busyLabel={t('studio.gift.allow.busy')} describe={describe} onClose={onClose}
      onConfirm={() => press().watch((async () => { onChanged(await client.call('studio.giving.allow', { params: { orgId }, body: { allowed: isAllow } })); onClose() })())}
    />
  )
}

function TakeBackDialog({ client, project, onClose, onChanged }: { client: StudioClient; project: StudioGivingProject; onClose(): void; onChanged(giving: StudioGiving): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [reason, setReason] = useState('')
  const { busy, error, run } = useStep(undefined, givenProblem)
  const once = useOnce()
  const send = () => void run('takeBack', async () => {
    const body = { reason: textOf(reason) }
    onChanged(await once(body, (idempotencyKey) => client.call('studio.giving.takeBack', { params: { orgId, givenId: project.id }, body }, { idempotencyKey })))
    onClose()
  })
  return (
    <SettingsDialog
      name="studio-given-end" title={t('studio.gift.takeBack.title', { title: written(project.newest!.title) })} wide busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{busy ? t('studio.gift.takeBack.busy') : t('studio.gift.takeBack.button')}</PrimaryButton></>}
    >
      <p className="text-label-sm">{t('studio.gift.takeBack.aboutAll')}</p>
      {project.uses > 0 && <p className="text-label-sm font-medium" data-given-uses={project.uses}>{t('studio.gift.uses', { count: project.uses, number: formatNumber(project.uses) })}</p>}
      <WordsField name="given-reason" label={t('studio.gift.takeBack.reason')} hint={t('studio.gift.takeBack.reasonHint')} value={reason} maxLength={STUDIO_GIVEN_LIMITS.reason} disabled={busy !== null} onChange={setReason} />
      <GivenRefused error={error} />
    </SettingsDialog>
  )
}

/** Why something was refused, in the words of this part of the store. */
export const GivenRefused = ({ error, children }: { error: unknown; children?: ReactNode }) => <Refused error={error} problemOf={givenProblem}>{children}</Refused>
