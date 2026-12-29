/**
 * The organisation's first AI model, connected over a chat of Cowork (QAL-1): the short form of the AI settings, so nobody leaves the
 * question they are writing. It is mounted by the press that asks for it (`from` gets the focus back) and loaded with it.
 */
import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { WithinOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useConnectAi } from '../../specs/agent/connect-ai'
import { modelConnected } from './NoModelNote'

export default function ConnectHere({ orgId, slug, from, onConnected }: { orgId: string; slug: string; from: HTMLButtonElement; onConnected: () => void }) {
  const { t } = useTranslation()
  const onChanged = useCallback(async (isDefault: boolean) => {
    if (!isDefault) return
    modelConnected(orgId)
    onConnected()
  }, [orgId, onConnected])
  const { onSetUp, problem, dialog } = useConnectAi(platform, orgId, { isMissing: false, onChanged })
  const isAsked = useRef(false)
  useEffect(() => {
    if (isAsked.current) return
    isAsked.current = true
    onSetUp(from)
  }, [onSetUp, from])
  return <>
    {problem && <p role="alert" className="mb-2 text-label-sm text-destructive">{t(problem)}</p>}
    <WithinOrg slug={slug}>{dialog}</WithinOrg>
  </>
}
