/**
 * DSI-6 step 6: what a comment or a question holds, said before it is sent, by the organisation's policy: kinds it
 * refuses (the server would answer 422), kinds it asks about, and kinds it hides on its own. **Hide personal data** puts a marker
 * in place of each value. The text is looked at in the browser half a second after the last key; nothing is sent.
 *
 * The policy is read once per organisation and page. Without it (offline, or the check turned off) there is no hint.
 */
import { createContext, useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import type { PersonalDataPolicy } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { findPersonalData, hidePersonalData } from './finder'
import { foundWords, hintOf } from './model'

const WAIT_MS = 500
/** A shorter text holds no value the finder knows. */
const MIN_CHARS = 7

const policies = new Map<string, Promise<PersonalDataPolicy | null>>()

/** The organisation's policy, or null while nothing is looked for. A failed read is tried again next time. */
function policyOf(orgId: string): Promise<PersonalDataPolicy | null> {
  let pending = policies.get(orgId)
  if (!pending) {
    pending = platform.call('orgs.personalData.get', { params: { orgId } }).then((s) => (s.checking ? s.policy : null))
    policies.set(orgId, pending)
    pending.catch(() => policies.delete(orgId))
  }
  return pending
}

/** After the policy was changed on this page. */
export function forgetPersonalDataPolicy(orgId: string): void {
  policies.delete(orgId)
}

type Hint = NonNullable<ReturnType<typeof hintOf>>

/** SGN-2: the organisation whose document a guest reads, on a page outside `OrgRoute`. */
export const GuestOfOrg = createContext<string | null>(null)

const WORDS: Readonly<Record<Hint['rule'], string>> = {
  refuse: 'specs.personalData.hint.refuse',
  ask: 'specs.personalData.hint.ask',
  mask: 'specs.personalData.hint.mask',
}

export interface PersonalDataHintViewProps {
  hint: Hint | null
  onHide(): void
}

export function PersonalDataHintView({ hint, onHide }: PersonalDataHintViewProps) {
  const { t, i18n } = useTranslation()
  return (
    // the live region is there before its words, so that they are read out
    <div role="status" className={hint ? 'flex min-w-0 flex-wrap items-start gap-2 rounded-md border border-info/40 bg-foreground/[0.03] px-2 py-1.5 text-label-sm' : 'sr-only'} data-personal-data-hint={hint?.rule ?? ''}>
      {hint && (
        <>
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
          <span className="min-w-0 flex-1 basis-48 break-words">{t(WORDS[hint.rule], { found: foundWords(t, hint.found, i18n.language || 'en') })}</span>
          <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onHide} data-personal-data-hide="">
            {t('specs.personalData.hint.hide')}
          </SecondaryButton>
        </>
      )}
    </div>
  )
}

export function PersonalDataHint({ text, onHide }: { text: string; onHide(text: string): void }) {
  const guestOf = useContext(GuestOfOrg)
  const orgId = useOptionalCurrentOrg()?.orgId ?? guestOf
  const [hint, setHint] = useState<Hint | null>(null)
  useEffect(() => {
    if (orgId === null || text.trim().length < MIN_CHARS) {
      setHint(null)
      return
    }
    let live = true
    const timer = setTimeout(() => {
      policyOf(orgId)
        .then(async (policy) => (policy ? hintOf(await findPersonalData(text), policy) : null))
        .then(
          (next) => live && setHint(next),
          () => live && setHint(null),
        )
    }, WAIT_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [orgId, text])

  async function hide() {
    if (!hint) return
    onHide(await hidePersonalData(text, hint.found.map((f) => f.kind)))
  }
  return <PersonalDataHintView hint={hint} onHide={() => void hide()} />
}
