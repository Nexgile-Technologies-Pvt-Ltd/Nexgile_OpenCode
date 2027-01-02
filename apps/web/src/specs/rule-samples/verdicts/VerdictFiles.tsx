/** EAS-6: the part of the step **Experts** for people without an account: the rules go out as Excel, and the files that came back. */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, FileUp } from 'lucide-react'
import type { PlatformClient, RuleSample, VerdictFileHead } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { useLoaded } from '../../../settings/components/use-loaded'
import { nameProps } from '../../../shell/display'
import { platform } from '../../../shell/platform'
import { useWayFromHere } from '../../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { SPECS_LINK_WRAP, SPECS_PANEL } from '../../components/specs-styles'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import type { ProjectParams } from '../../old-system/useOldSystem'
import { verdictFilePath } from '../../paths'
import { useVersionTimes } from '../../versions/parts'
import { BringDialog, SendDialog } from './dialogs'
import { namesOf, STATE_KEYS, verdictProblem } from './model'
import './verdicts.css'

export interface VerdictFilesProps {
  client: SpecsClient
  downloads?: Pick<PlatformClient, 'download'>
  params: ProjectParams
  sample: Pick<RuleSample, 'id' | 'number' | 'state' | 'size' | 'graded'>
  at: { orgSlug: string; projectKey: string }
  /** Counts what happened in the project. */
  seq: number
  /** Whoever draws samples brings files back and sees them; whoever grades may get the table. */
  mayBring: boolean
  /** The files that came back are read: also once the project's system was switched off. */
  seesFiles?: boolean
}

const BOX = `${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`

function Title() {
  const { t } = useTranslation()
  return <h3 id="verdict-files-title" className="text-label-lg font-semibold">{t('specs.verdictFiles.files.title')}</h3>
}

const TONES = { read: 'care', taken: 'good', taken_back: 'none' } as const

function FileLine({ file, href }: { file: VerdictFileHead; href: string }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const names = namesOf(file.experts, t)
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3" data-verdict-file={file.id} data-verdict-file-state={file.state}>
      <span className="flex min-w-0 flex-col">
        <ShellLink href={href} className={SPECS_LINK_WRAP}><span {...nameProps(file.name, 120)} /></ShellLink>
        <span className="text-foreground/70 wrap-anywhere">
          {names === null ? t('specs.verdictFiles.files.nobody') : t('specs.verdictFiles.about.by', { names })} · {dateTime(file.takenBackAt ?? file.takenAt ?? file.broughtAt)}
          {file.verdicts > 0 && <> · {t('specs.verdictFiles.files.verdicts', { count: file.verdicts, number: formatNumber(file.verdicts) })}</>}
        </span>
      </span>
      <span className="verdicts-chip" data-tone={TONES[file.state]}>{t(STATE_KEYS[file.state])}</span>
    </li>
  )
}

/** `alone`: nothing else of the part is there, so the list brings its heading along. */
function Files({ client, params, sample, at, seq, alone = false }: Pick<VerdictFilesProps, 'client' | 'params' | 'sample' | 'at' | 'seq'> & { alone?: boolean }) {
  const { t } = useTranslation()
  const { state, reload, refresh } = useLoaded(`verdict-files:${sample.id}`, () => client.call('specs.ruleSamples.files', { params: { ...params, sampleId: sample.id } }))
  const seen = useRef(seq)
  useEffect(() => {
    if (seen.current === seq) return
    seen.current = seq
    refresh()
  }, [refresh, seq])
  if (state.status === 'loading') return <SkeletonRows rows={1} label={t('specs.verdictFiles.files.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={verdictProblem(state.error)} onRetry={reload} />
  const { items } = state.data
  if (items.length === 0) return null
  const list = (
    <ul role="list" className="min-w-0 divide-y divide-border rounded-md border border-border text-label-sm" aria-label={t('specs.verdictFiles.files.list')} data-verdict-files={items.length}>
      {items.map((file) => <FileLine key={file.id} file={file} href={verdictFilePath(at.orgSlug, at.projectKey, sample.id, file.id)} />)}
    </ul>
  )
  return alone ? <section className={BOX} aria-labelledby="verdict-files-title" data-verdicts-excel={sample.state}><Title />{list}</section> : list
}

export function VerdictFiles({ client, downloads = platform, params, sample, at, seq, mayBring, seesFiles = mayBring }: VerdictFilesProps) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const [dialog, setDialog] = useState<'send' | 'bring' | null>(null)
  const [isSent, setSent] = useState(false)
  const isOpen = sample.state === 'open' && (mayBring || !seesFiles)
  if (!isOpen && !mayBring) return seesFiles ? <Files client={client} params={params} sample={sample} at={at} seq={seq} alone /> : null
  const own = { ...params, sampleId: sample.id }
  return (
    <section className={BOX} aria-labelledby="verdict-files-title" data-verdicts-excel={sample.state}>
      <div className="flex min-w-0 flex-col gap-1">
        <Title />
        <p className="max-w-3xl text-label-sm text-foreground/70 wrap-anywhere">{t('specs.verdictFiles.files.text')}</p>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2">
        {isOpen && <SecondaryButton className="gap-2" onClick={() => setDialog('send')} data-verdicts-open="send"><Download aria-hidden="true" className="size-4 shrink-0" />{t('specs.verdictFiles.send.button')}</SecondaryButton>}
        {mayBring && <SecondaryButton className="gap-2" onClick={() => setDialog('bring')} data-verdicts-open="bring"><FileUp aria-hidden="true" className="size-4 shrink-0" />{t('specs.verdictFiles.bring.button')}</SecondaryButton>}
      </div>
      <p role="status" data-press-result="" className="text-label-sm empty:hidden" data-verdicts-sent={isSent ? '' : undefined}>{isSent && t('specs.verdictFiles.send.done')}</p>
      {mayBring && <Files client={client} params={params} sample={sample} at={at} seq={seq} />}
      {dialog === 'send' && <SendDialog client={downloads} params={own} sample={sample} onClose={() => setDialog(null)} onSent={() => {
        setDialog(null)
        setSent(true)
      }} />}
      {dialog === 'bring' && <BringDialog client={client} params={own} orgSlug={at.orgSlug} projectKey={at.projectKey} onClose={() => setDialog(null)} onBrought={(file) => leadOn(verdictFilePath(at.orgSlug, at.projectKey, file.sampleId, file.id))} />}
    </section>
  )
}
