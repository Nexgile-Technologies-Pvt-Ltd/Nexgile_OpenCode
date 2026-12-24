import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

/**
 * Trusts a folder for a notice's Trust folder button. A refusal is said in a toast with its reason: in the cloud only a
 * connected repository can be trusted, and the runner answers any other folder with an error.
 */
export function useTrustFolder(onTrusted: () => void): { busy: boolean; trust: (folder: string) => Promise<void> } {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const trust = useCallback(async (folder: string) => {
    setBusy(true)
    try {
      const result = await window.electronAPI.addTrustedFolder(folder)
      if (!result.success) throw new Error(result.error ?? '')
      onTrusted()
    } catch (err) {
      toast.error(t('threads.folder.trustFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }, [onTrusted, t])
  return { busy, trust }
}
