/**
 * The numbers that a token may ask (USE-9), looked at and chosen anew. Saving puts the whole choice in the name of the person who saves: with their rights the token asks from then on, and they
 * agree with what each number is made of today. That is how a number comes back that somebody made of something else since.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ASK_NUMBERS_SCOPE, type ApiToken } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsTableSkeleton } from '../../settings/components/SettingsLoading'
import { useLoaded } from '../../settings/components/use-loaded'
import { codeOf } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import NumberChoice, { type ChosenNumbers } from './NumberChoice'
import { tokenProblem, type TokenProblem } from './token-form'

export const mayAskNumbers = (token: Pick<ApiToken, 'scopes'>): boolean => token.scopes.includes(ASK_NUMBERS_SCOPE)

export default function TokenNumbersDialog({ orgId, token, onClose }: { orgId: string; token: Pick<ApiToken, 'id' | 'name'>; /** The token was revoked, or has ended, while the page was open. */ onClose(isTokenGone: boolean): void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const params = { orgId, tokenId: token.id }
  const { state, reload } = useLoaded(`token-numbers:${token.id}`, () => platform.call('companyMapNumbers.ofToken', { params }))
  const [changed, setChanged] = useState<ChosenNumbers | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<TokenProblem | null>(null)
  const [isTokenGone, setTokenGone] = useState(false)
  const running = useRef(false)
  const now = state.status === 'ready' ? state.data : null
  const chosen = changed ?? now?.numbers.map(({ id, by }) => ({ id, by })) ?? []
  const lost = now?.numbers.filter(({ why }) => why !== null) ?? []
  const byAnother = now?.chosenBy != null && now.chosenBy.userId !== session?.user.id

  async function save() {
    if (running.current || now === null) return
    if (chosen.length === 0) return setProblem({ key: 'web.apiTokens.numbers.required', field: 'numbers' })
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await platform.call('companyMapNumbers.choose', { params, body: { numbers: [...chosen] } })
      onClose(false)
    } catch (error) {
      const isGone = codeOf(error) === 'not_found'
      const told: TokenProblem = isGone ? { key: 'web.apiTokens.numbers.tokenGone' } : tokenProblem(error)
      setTokenGone(isGone)
      setProblem(told.reauth ? { ...told, key: 'web.apiTokens.numbers.reauth' } : told)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="token-numbers"
      wide="lg"
      scrollBody
      title={t('web.apiTokens.numbers.title', { name: token.name })}
      description={<p>{t('web.apiTokens.numbers.body')}</p>}
      busy={busy}
      onClose={() => onClose(isTokenGone)}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={() => onClose(isTokenGone)} disabled={busy}>{t(isTokenGone ? 'common.close' : 'cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || now === null || isTokenGone} aria-busy={busy} data-token-numbers-save="">{t(busy ? 'web.apiTokens.numbers.saving' : 'web.apiTokens.numbers.save')}</PrimaryButton>
        </>
      }
    >
      {state.status === 'loading' && <SettingsTableSkeleton />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {now !== null && (
        <div className="flex min-w-0 flex-col gap-4">
          {byAnother && <p className="text-label-sm text-secondary wrap-anywhere" data-token-numbers-by="">{now.chosenBy!.displayName === null ? t('web.apiTokens.numbers.takesOver') : t('web.apiTokens.numbers.takesOverFrom', { name: now.chosenBy!.displayName })}</p>}
          {now.numbers.length === 0 && <p className="text-label-sm" data-token-numbers-empty="">{t('web.apiTokens.numbers.nobodyChose')}</p>}
          {lost.length > 0 && (
            <ul className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 text-label-sm" data-token-numbers-lost={lost.length} aria-label={t('web.apiTokens.numbers.lost')}>
              {lost.map(({ id, title, why }) => <li key={id} className="wrap-anywhere"><span dir="auto" className="block font-medium">{title ?? id}</span><span className="text-secondary">{why}</span></li>)}
            </ul>
          )}
          <NumberChoice orgId={orgId} chosen={chosen} onChoose={(next) => { setChanged(next); setProblem(null) }} busy={busy} error={problem?.field === 'numbers' ? t(problem.key, problem.values) : null} />
        </div>
      )}
      {problem && problem.field !== 'numbers' && <Notice>{t(problem.key, problem.values)}</Notice>}
    </SettingsDialog>
  )
}
