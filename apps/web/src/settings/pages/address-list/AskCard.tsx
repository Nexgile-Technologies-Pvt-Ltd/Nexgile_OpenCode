/** Whom somebody asks who is refused (CTL-4), in the words of the organisation, and the page that they then read. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageCircleQuestion } from 'lucide-react'
import { ADDRESS_LIST_LIMITS } from '@nexgile/platform-client'
import { PrimaryButton } from '../../../pages/page-parts'
import { RefusedWords } from '../../../shell/RefusedWords'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import type { SettingsProblem } from '../../settings-errors'
import type { ListActions } from './AddressListCard'
import { withAsk } from './model'
import { listProblem } from './problems'

export function AskCard({ orgName, list, save }: { orgName: string } & ListActions) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(list.ask)
  const [base, setBase] = useState(list.ask)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const typed = useRef(text)
  typed.current = text
  // somebody else changed it: theirs, unless something is being typed here
  if (list.ask !== base) {
    setBase(list.ask)
    if (text === base) setText(list.ask)
  }
  const isChanged = text.trim() !== list.ask

  async function submit() {
    if (isBusy || !isChanged) return
    const sent = text
    setBusy(true)
    setProblem(null)
    setSaid(null)
    try {
      await save(withAsk(sent.trim()))
      if (typed.current === sent) setText(sent.trim())
      setSaid(t('web.settings.addresses.said.saved'))
    } catch (error) {
      setProblem(listProblem(error, t))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <SettingsCard id="settings-address-ask" icon={MessageCircleQuestion} title={t('web.settings.addresses.askTitle')} subtitle={t('web.settings.addresses.askHint')}>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-ask`} className="text-label-sm font-medium">{t('web.settings.addresses.ask')}</label>
          <textarea
            id={`${id}-ask`} rows={3} dir="auto" value={text} disabled={isBusy} maxLength={ADDRESS_LIST_LIMITS.askChars} placeholder={t('web.settings.addresses.askExample')}
            onChange={(event) => { setText(event.target.value); setSaid(null); setProblem(null) }}
            className="rounded-md border border-[color:var(--border-control)] bg-background px-3 py-2 text-label-sm text-foreground outline-none placeholder:text-tertiary focus-visible:ring-2 focus-visible:ring-accent" data-address-ask=""
          />
        </div>
        <ProblemNotice problem={problem} inline />
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton type="submit" className="max-sm:min-h-11 pointer-coarse:min-h-11" disabled={isBusy || !isChanged} data-address-ask-save="">{t(isBusy ? 'web.settings.network.saving' : 'web.settings.network.save')}</PrimaryButton>
          <span role="status" data-press-result="" className="text-label-sm text-secondary" data-address-ask-said="">{said ?? ''}</span>
        </div>
        <figure className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-example`}>
          <figcaption id={`${id}-example`} className="text-label-sm font-medium">{t('web.settings.addresses.askPreview')}</figcaption>
          <div className="rounded-lg border border-border bg-sunken px-4 py-4 text-center" data-address-ask-preview="">
            {/* an address of the range that is kept for examples (RFC 5737) */}
            <RefusedWords organisation={orgName} address="203.0.113.80" ask={text.trim()} heading={(words) => <p className="text-label font-semibold wrap-anywhere">{words}</p>} />
          </div>
        </figure>
      </SettingsCard>
    </form>
  )
}
