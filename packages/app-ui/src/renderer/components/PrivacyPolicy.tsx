import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Markdown } from '@/components/markdown'
import { useRegisterModal } from '@/context/ModalContext'
import policy from '../../../../../PRIVACY.md?raw'

/**
 * Ship the policy with the app so it remains readable offline. `url` is the public copy
 * (https://code.nexgile.com/privacy, DSK-08), linked under the text.
 */
export function PrivacyPolicy({ children, url }: { children: React.ReactNode; url?: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  useRegisterModal(open, () => setOpen(false))
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="sm:max-w-3xl" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t('privacy.policyLink')}</DialogTitle></DialogHeader>
        <div className="max-h-[65vh] overflow-y-auto pr-3"><Markdown>{policy}</Markdown></div>
        {url && (
          <p className="text-label-sm text-secondary">
            <button
              type="button"
              data-testid="privacy-policy-online"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={() => { void window.electronAPI?.openUrl(url) }}
            >
              {t('privacy.policyOnline', { url: url.replace(/^https:\/\//, '') })}
            </button>
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
