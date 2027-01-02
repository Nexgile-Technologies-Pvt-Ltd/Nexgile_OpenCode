/**
 * **Forwarded emails** (SRC-13): the address of a project, on its Knowledge page, for the people who may add files to it.
 * An email that one of them sends there becomes a file. Whoever may add files makes the first address; the project's Owners
 * and Admins change it or take it away, after a dialog that says what ends with it.
 *
 * The section is there while `specs.knowledge_mail` is on and the deployment takes emails (`available`); otherwise nothing is.
 */
import { useCallback, useEffect, useRef, useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Mail } from 'lucide-react'
import { KNOWLEDGE_MAIL_LIMITS, type KnowledgeMailAddressResult, type PlatformClient } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { useWhoCan } from '../components/only-read'
import { SpecsProblemNotice } from '../components/parts'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const KNOWLEDGE_MAIL_FLAG = 'specs.knowledge_mail'

export interface MailAddressProps {
  orgId: string
  projectId: string
  client: Pick<PlatformClient, 'call'>
}

/** Why the address could not be read or changed. */
export const mailProblem = (error: unknown): SpecsProblem => (codeOf(error) === 'feature_disabled' ? { key: 'specs.knowledge.mail.disabled' } : specsProblem(error))

export function MailAddress({ orgId, projectId, client }: MailAddressProps) {
  const { t } = useTranslation()
  const on = useFlag(KNOWLEDGE_MAIL_FLAG, orgId)
  const [found, setFound] = useState<KnowledgeMailAddressResult | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState({ words: '', times: 0 })
  const [asks, setAsks] = useState<'change' | 'remove' | null>(null)
  const running = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const params = { orgId, projectId }

  const load = useCallback(async () => {
    setProblem(null)
    try {
      setFound(await client.call('specs.knowledgeMail.get', { params: { orgId, projectId } }))
    } catch (error) {
      setProblem(mailProblem(error))
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    if (on) void load()
  }, [on, load])

  const changed = (next: KnowledgeMailAddressResult, words: string) => {
    setFound(next)
    setDone((d) => ({ words, times: d.times + 1 }))
    setAsks(null)
  }
  /** The button that was pressed is gone after a change, and its dialog is closed: the heading gets the focus. */
  useEffect(() => {
    if (done.times > 0) heading.current?.focus()
  }, [done.times])

  async function make() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      changed(await client.call('specs.knowledgeMail.make', { params, body: {} }), t('specs.knowledge.mail.made'))
    } catch (error) {
      setProblem(mailProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  if (!on || (found ? !found.available : problem === null)) return null
  const mail = found?.mail ?? null
  return (
    <>
      <MailAddressCard
        found={found}
        busy={busy}
        said={done.words}
        problem={problem}
        heading={heading}
        onMake={() => void make()}
        onAsk={setAsks}
        {...(found ? {} : { onRetry: () => void load() })}
      />
      {asks === 'change' && mail && (
        <ConfirmDialog
          name="mail-change"
          title={t('specs.knowledge.mail.changeTitle')}
          description={<p>{t('specs.knowledge.mail.changeHelp')}</p>}
          confirmLabel={t('specs.knowledge.mail.change')}
          busyLabel={t('specs.knowledge.mail.changing')}
          describe={mailProblem}
          onClose={() => setAsks(null)}
          onConfirm={async () => changed(await client.call('specs.knowledgeMail.make', { params, body: { replace: mail.address } }), t('specs.knowledge.mail.changed'))}
        />
      )}
      {asks === 'remove' && mail && (
        <ConfirmDialog
          name="mail-remove"
          danger
          title={t('specs.knowledge.mail.removeTitle')}
          description={<p>{t('specs.knowledge.mail.removeHelp')}</p>}
          confirmLabel={t('specs.knowledge.mail.remove')}
          busyLabel={t('specs.knowledge.mail.removing')}
          describe={mailProblem}
          onClose={() => setAsks(null)}
          onConfirm={async () => changed(await client.call('specs.knowledgeMail.remove', { params }), t('specs.knowledge.mail.removed'))}
        />
      )}
    </>
  )
}

export interface MailAddressCardProps {
  found: Omit<KnowledgeMailAddressResult, 'available'> | null
  busy: boolean
  /** What just changed, for a screen reader. */
  said: string
  problem: SpecsProblem | null
  heading?: Ref<HTMLHeadingElement>
  onMake(): void
  onAsk(what: 'change' | 'remove'): void
  onRetry?: () => void
}

export function MailAddressCard({ found, busy, said, problem, heading, onMake, onAsk, onRetry }: MailAddressCardProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const mail = found?.mail ?? null
  return (
    <section aria-labelledby="knowledge-mail" className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-3 sm:p-4" data-knowledge-mail="">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <Mail aria-hidden="true" className="size-5 shrink-0 text-accent" />
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id="knowledge-mail" ref={heading} tabIndex={-1} className="rounded text-label-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {t('specs.knowledge.mail.title')}
            </h2>
            <p className="text-label-sm text-foreground/70">{t(mail ? 'specs.knowledge.mail.intro' : 'specs.knowledge.mail.introNone')}</p>
          </div>
        </div>
        {found && !mail && (
          <SecondaryButton className="min-h-9 max-sm:w-full" disabled={busy} onClick={onMake} data-knowledge-mail-make="">
            {t(busy ? 'specs.knowledge.mail.making' : 'specs.knowledge.mail.make')}
          </SecondaryButton>
        )}
      </div>
      <p role="status" className="sr-only" data-knowledge-mail-said="">
        {said}
      </p>
      {mail && (
        <>
          <ToldValues>
            <ToldValue name="mail" label={t('specs.knowledge.mail.address')} value={mail.address} copy />
          </ToldValues>
          <ul className="flex min-w-0 list-disc flex-col gap-1 pl-5 text-label-sm text-foreground/70">
            <li>{t('specs.knowledge.mail.who')}</li>
            <li>{t('specs.knowledge.mail.counts', { max: KNOWLEDGE_MAIL_LIMITS.perPersonDay })}</li>
            {!found?.canChange && <li>{who('specs.knowledge.mail.whoChanges')}</li>}
          </ul>
          {found?.canChange && (
            <div className="flex min-w-0 flex-wrap gap-2">
              <SecondaryButton className="min-h-9 max-sm:w-full" onClick={() => onAsk('change')} data-knowledge-mail-change="">
                {t('specs.knowledge.mail.change')}
              </SecondaryButton>
              <SecondaryButton className="min-h-9 max-sm:w-full" onClick={() => onAsk('remove')} data-knowledge-mail-remove="">
                {t('specs.knowledge.mail.remove')}
              </SecondaryButton>
            </div>
          )}
        </>
      )}
      <SpecsProblemNotice problem={problem} {...(onRetry ? { onRetry } : {})} />
    </section>
  )
}
