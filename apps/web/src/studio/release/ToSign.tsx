/** What somebody signs elsewhere, because Studio does not keep the key: the bytes as a file, and the command for them. */
import { useTranslation } from 'react-i18next'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { saveAs } from '../save-as'
import { signCommand, toSignName } from './to-sign'

const bytesOf = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))

export function ToSign({ about, toSign }: { /** What it is, and its number. */ about: string; /** In base64. */ toSign: string }) {
  const { t } = useTranslation()
  const name = toSignName(about, toSign)
  return (
    <>
      <button type="button" onClick={() => saveAs(new Blob([bytesOf(toSign)], { type: 'application/octet-stream' }), name)} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-load-to-sign="">{t('studio.releases.sign.load')}</button>
      <ToldValues><ToldValue name="command" label={t('studio.releases.sign.command')} value={signCommand(name)} copy /></ToldValues>
    </>
  )
}
