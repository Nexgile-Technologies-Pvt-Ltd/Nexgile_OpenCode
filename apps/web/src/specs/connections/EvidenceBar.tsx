/**
 * What is shown as a file to give away (LNK-4), at the lower end of the map: its one sentence, which is also the first of the file,
 * **Download as evidence**, and a menu with the paper, whether the lines of code go with it, and **Check a file…**. The file is made by the server, from what this person may
 * read; that file itself is checked here, by its sum, and stays in the browser.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, Download, FileCheck, MoreHorizontal } from 'lucide-react'
import { EVIDENCE_PAPERS, type Connections, type EvidenceCode, type EvidencePaper, type PlatformClient } from '@nexgile/platform-client'
import { connectionsSummary } from '@nexgile/shared/specs/connections-summary'
import { browserTimeZone, formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { SpecsProblemNotice } from '../components/parts'
import { focusMenuButton, menuRow } from '../components/SpecMenu'
import { fileNameOf } from '../file-name'
import { useOneAction } from '../hooks/useOneAction'
import { CheckEvidenceDialog } from './CheckEvidenceDialog'
import { evidenceProblem, keepCode, keepPaper, keptCode, keptPaper } from './evidence'

/** What reads the connections, and saves them as a file. */
export type ConnectionsClient = Pick<PlatformClient, 'call' | 'download'>

export interface EvidenceBarProps {
  orgId: string
  projectId: string
  client: ConnectionsClient
  /** What is shown, whose `of` is a page, a requirement or a criterion (`canBeEvidence`). */
  answer: Connections
  locale: string
}

export function EvidenceBar({ orgId, projectId, client, answer, locale }: EvidenceBarProps) {
  const { t } = useTranslation()
  const { busy, problem, run } = useOneAction(evidenceProblem)
  const [paper, setPaper] = useState<EvidencePaper>(() => keptPaper())
  const [code, setCode] = useState<EvidenceCode>(() => keptCode())
  const [said, setSaid] = useState('')
  const [isChecking, setChecking] = useState(false)
  const { of } = answer
  const download = () => {
    setSaid('')
    void run(async () => {
      const res = await client.download('specs.connections.evidence', { params: { orgId, projectId }, query: { of, paper, code, timeZone: browserTimeZone() ?? 'UTC' } })
      const name = fileNameOf(res.headers.get('content-disposition'), 'evidence.pdf')
      saveBlobAs(await res.blob(), name)
      setSaid(t('specs.connections.evidence.saved', { name }))
    })
  }
  return (
    <section className="connections-evidence" aria-label={t('specs.connections.evidence.label')} data-print-hide="" data-connections-evidence="">
      <p className="connections-evidence-words" data-evidence-summary="">
        <strong>{t('specs.connections.evidence.asked')}</strong> {connectionsSummary(answer, { t, locale, day: (at) => formatDate(at, { locale }) })}
      </p>
      <div className="connections-evidence-buttons">
        <SecondaryButton className="gap-1.5" onClick={download} aria-disabled={busy || undefined} aria-busy={busy} data-evidence-download="">
          <Download aria-hidden="true" className="size-4 shrink-0" />
          {t(busy ? 'specs.connections.evidence.making' : 'specs.connections.evidence.download')}
        </SecondaryButton>
        <Menu.Root modal={false}>
          <Menu.Trigger className="connections-evidence-more" aria-label={t('specs.connections.evidence.more')} data-evidence-more="">
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content align="end" sideOffset={6} collisionPadding={12} className="z-dropdown min-w-48 max-w-[calc(100vw-1.5rem)] rounded-lg border border-border bg-background py-1 shadow-elev-2" data-evidence-menu="">
              <Menu.Label className="px-3 pt-1.5 pb-1 text-label-sm text-muted-foreground">{t('specs.connections.evidence.paper.label')}</Menu.Label>
              <Menu.RadioGroup
                value={paper}
                onValueChange={(next) => {
                  setPaper(next as EvidencePaper)
                  keepPaper(next as EvidencePaper)
                }}
              >
                {EVIDENCE_PAPERS.map((one) => (
                  <Menu.RadioItem key={one} value={one} className={menuRow} data-evidence-paper={one}>
                    <Check aria-hidden="true" className={`size-4 shrink-0 ${paper === one ? '' : 'invisible'}`} />
                    {t(one === 'a4' ? 'specs.connections.evidence.paper.a4' : 'specs.connections.evidence.paper.letter')}
                  </Menu.RadioItem>
                ))}
              </Menu.RadioGroup>
              <Menu.Separator className="my-1 h-px bg-border" />
              <Menu.CheckboxItem
                checked={code === 'lines'}
                onCheckedChange={(on) => {
                  const next = on === true ? 'lines' : 'place'
                  setCode(next)
                  keepCode(next)
                }}
                className={menuRow}
                data-evidence-code=""
              >
                <Check aria-hidden="true" className={`size-4 shrink-0 ${code === 'lines' ? '' : 'invisible'}`} />
                {t('specs.connections.evidence.code.with')}
              </Menu.CheckboxItem>
              <Menu.Separator className="my-1 h-px bg-border" />
              <Menu.Item
                className={menuRow}
                onSelect={(event) => {
                  focusMenuButton(event)
                  setChecking(true)
                }}
                data-evidence-check=""
              >
                <FileCheck aria-hidden="true" className="size-4 shrink-0" />
                {t('specs.connections.evidence.check.open')}
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
      <p role="status" data-press-result="" className={said ? 'connections-evidence-said' : 'sr-only'} data-evidence-said="">{said}</p>
      {problem && <div className="connections-evidence-said"><SpecsProblemNotice problem={problem} /></div>}
      {isChecking && (
        <CheckEvidenceDialog
          intro={t('specs.connections.evidence.check.intro')}
          otherWords={name => t('specs.connections.evidence.check.other', { name })}
          ask={async (sha256) => (await client.call('specs.connections.checkEvidence', { params: { orgId, projectId }, query: { sha256 } })).made}
          locale={locale}
          onClose={() => setChecking(false)}
        />
      )}
    </section>
  )
}
