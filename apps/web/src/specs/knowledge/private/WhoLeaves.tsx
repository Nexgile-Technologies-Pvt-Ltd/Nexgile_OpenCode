/**
 * KNW-3: what becomes of what somebody keeps for themselves, said before they leave a project or the organisation. It is said of
 * everybody who is taken out: whether there is anything stays theirs.
 */
import { useTranslation } from 'react-i18next'
import { useNewScreens } from '../../hooks/useNewScreens'

export function WhoLeaves({ isMe }: { isMe: boolean }) {
  const { t } = useTranslation()
  if (!useNewScreens()) return null
  return <p data-private-leaving="">{t(isMe ? 'specs.knowledge.private.leaving.you' : 'specs.knowledge.private.leaving.they')}</p>
}
