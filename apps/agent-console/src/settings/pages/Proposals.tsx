/** What waits for another administrator: what it would make different, and the buttons to agree, to refuse and to take one's own back. */
import { useRef } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { NobodyElse } from '../../people/NobodyElse.tsx'
import type { Times } from '../../runs/times.ts'
import { nameInQuotes, personName, type Proposal, type Setting, settingName } from '../words.ts'
import { Differences } from './Differences.tsx'
import { useKnown } from './known.tsx'
import { Refused } from './Refused.tsx'

export interface ProposalsProps {
  area: string
  me: string
  proposals: readonly Proposal[]
  settingsNow(): readonly Setting[]
  times: Times
  mayChange: boolean
  at: number | null
  refresh(): void
}

export function Proposals({ proposals, ...rest }: ProposalsProps) {
  const texts = useTexts()
  const { t } = texts
  return (
    <section aria-labelledby="changes-wait" className="min-w-0">
      <h2 id="changes-wait" className="mb-2 text-title">
        {t('changes.waiting')}
      </h2>
      <ul className="space-y-3">
        {proposals.map((proposal) => (
          <li key={proposal.id} aria-labelledby={`wait-${proposal.id}`} className="min-w-0 rounded-lg border border-info/40 bg-paper p-4">
            <One proposal={proposal} {...rest} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function One({ proposal, area, me, settingsNow, times, mayChange, at, refresh }: Omit<ProposalsProps, 'proposals'> & { proposal: Proposal }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const { id, name, by, reason, backTo, digest, differences, more } = proposal
  const params = { area, proposal: id }
  const isMine = by.id === me
  const isDone = useRef(false)
  const known = useKnown()
  /** Who agreed, when a change came of it. */
  const agreed = (): string | undefined => {
    const change = settingsNow().find((one) => one.name === name)?.change
    return change?.reason === reason && change.by.id === by.id ? change.approvedBy?.id : undefined
  }
  const send = async (sent: Promise<unknown>): Promise<void> => {
    await sent
    isDone.current = true
  }
  const shared = { failed: (failure: Parameters<typeof Refused>[0]['failure']) => known.asks(failure) ?? <Refused failure={failure} />, refresh, at, onDone: refresh, goesAway: true }
  return (
    <>
      <h3 id={`wait-${id}`} className="font-semibold wrap-anywhere">
        {settingName(texts, name)}
      </h3>
      <p className="text-label wrap-anywhere text-secondary">{t(isMine ? 'changes.waiting.mine' : 'changes.waiting.by', { who: personName(texts, by), at: times.moment(proposal.at) })}</p>
      <p className="text-label wrap-anywhere">{t('changes.reason.is', { reason: visible(reason) })}</p>
      {backTo !== null && <p className="text-label">{backTo === 0 ? t('changes.wentBack.file') : t('changes.wentBack', { number: String(backTo) })}</p>}
      <div className="mt-2">
        <Differences name={name} differences={differences} isCut={more} isAhead />
      </div>
      {mayChange && (
        <div className="mt-3 flex flex-wrap gap-3">
          {!isMine && (
            <ReasonDialog
              label={t('changes.agree')}
              of={`wait-${id}`}
              look="main"
              title={t('changes.agree.title', { name: nameInQuotes(texts, name) })}
              confirm={t('changes.agree.now')}
              reasonLabel={null}
              send={() => send(client('settings.approve', { params, body: { digest, ...known.knows() } }))}
              onOpen={known.begin}
              said={() => t(isDone.current || agreed() === me ? 'changes.said.agreed' : 'changes.proposal.gone')}
              {...shared}
            >
              <p className="text-label">{t('changes.agree.more', { who: personName(texts, by) })}</p>
              <Differences name={name} differences={differences} isCut={more} isAhead />
            </ReasonDialog>
          )}
          <ReasonDialog
            label={t(isMine ? 'changes.withdraw' : 'changes.refuse')}
            of={`wait-${id}`}
            title={t(isMine ? 'changes.withdraw.title' : 'changes.refuse.title', { name: nameInQuotes(texts, name) })}
            confirm={t(isMine ? 'changes.withdraw.now' : 'changes.refuse.now')}
            confirmLook="main"
            reasonLabel={t('changes.reason')}
            send={(why) => send(client('settings.refuse', { params, body: { reason: why } }))}
            said={() => t(!isDone.current && agreed() !== undefined ? 'changes.proposal.gone' : isMine ? 'changes.said.withdrawn' : 'changes.said.refused')}
            {...shared}
          >
            <p className="text-label">{t('changes.refuse.more')}</p>
          </ReasonDialog>
        </div>
      )}
      {isMine && (
        <div className="mt-2 space-y-2">
          <p className="text-label text-secondary">{t('changes.waiting.notYou')}</p>
          <NobodyElse area={area} role="administrator" />
        </div>
      )}
    </>
  )
}
