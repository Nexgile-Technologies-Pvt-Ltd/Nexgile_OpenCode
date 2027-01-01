/** What the customer enters in their cloud, step by step, with the exact text (CTL-9). The names that are known already stand in it. */
import { useTranslation } from 'react-i18next'
import type { CustomerKeyPage, KeyCloud } from '@nexgile/platform-client'
import { CopyIt, Told } from '../cloud-sign-in/parts'
import { STEP_TEXTS } from './model'
import { AWS_AUDIENCE, hasKeyBlanks, type KeyText, keyTexts, type KeyValues } from './steps'

const NAMES: Record<KeyText['id'], string> = {
  trust: 'web.settings.ownKey.steps.trust',
  rights: 'web.settings.ownKey.steps.rights',
  commands: 'web.settings.ownKey.steps.commands',
}

export function KeySteps({ cloud, values, page }: { cloud: KeyCloud; values: KeyValues; page: Pick<CustomerKeyPage, 'organizationId' | 'issuer' | 'subject'> }) {
  const { t } = useTranslation()
  const texts = keyTexts(cloud, values, page)
  const text = (one: KeyText) => <Text key={one.id} name={t(NAMES[one.id])} text={one} />
  const [first, second, third] = STEP_TEXTS[cloud]
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm" data-key-steps={cloud}>
      <ol className="flex min-w-0 list-decimal flex-col gap-4 ps-5 marker:font-semibold marker:text-secondary">
        <li className="min-w-0">
          <div className="flex min-w-0 flex-col gap-2">
            <span>{t(first!)}</span>
            {cloud === 'aws' && (
              <>
                <Told id="issuer" name={t('web.settings.cloudSignIn.steps.issuerName')} value={page.issuer} />
                <Told id="audience" name={t('web.settings.cloudSignIn.audienceLabel')} value={AWS_AUDIENCE} />
              </>
            )}
            {cloud === 'google' && texts.map(text)}
          </div>
        </li>
        {second && (
          <li className="min-w-0">
            <div className="flex min-w-0 flex-col gap-2">
              <span>{t(second)}</span>
              {text(texts[0]!)}
            </div>
          </li>
        )}
        {third && (
          <li className="min-w-0">
            <div className="flex min-w-0 flex-col gap-2">
              <span>{t(third)}</span>
              {text(texts[1]!)}
            </div>
          </li>
        )}
      </ol>
      {hasKeyBlanks(texts) && <p className="text-secondary" data-key-blanks="">{t('web.settings.cloudSignIn.policy.hint')}</p>}
      <p className="text-secondary">{t('web.settings.ownKey.steps.onlyYou')} <code dir="ltr" className="font-mono text-foreground wrap-anywhere" data-key-subject="">{page.subject}</code></p>
    </div>
  )
}

function Text({ name, text }: { name: string; text: KeyText }) {
  return (
    <div className="flex min-w-0 flex-col rounded-md border border-border bg-sunken" data-key-text={text.id}>
      <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border py-1 ps-3 pe-1.5">
        <span className="min-w-0 font-medium">{name}</span>
        <CopyIt name={name} value={text.text} />
      </div>
      <pre dir="ltr" tabIndex={0} aria-label={name} className="max-h-64 overflow-auto p-3 font-mono text-caption outline-none focus-visible:ring-2 focus-visible:ring-accent" data-key-text-of="">{text.text}</pre>
    </div>
  )
}
