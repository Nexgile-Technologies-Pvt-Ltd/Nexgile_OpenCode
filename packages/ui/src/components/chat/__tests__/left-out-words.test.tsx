/** An answer out of a company's data in which a sentence was left out (USE-1): whoever reads it reads that in their language, whatever the workspace wrote. */
import { expect, test } from 'bun:test'
import { leftOutInEnglish } from '@nexgile/shared/databases/left-out-words'
import { setupI18n } from '@nexgile/shared/i18n'
import { createInstance } from 'i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import ko from '../../../../../shared/src/i18n/locales/ko.json'
import { PlatformProvider } from '../../../context/PlatformContext'
import { TooltipProvider } from '../../tooltip'
import { ResponseCard } from '../TurnCard'

setupI18n()
const inKorean = createInstance()
await inKorean.init({ lng: 'ko', resources: { ko: { translation: ko } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })
const show = (text: string) => renderToStaticMarkup(<I18nextProvider i18n={inKorean}><PlatformProvider actions={{}}><TooltipProvider><ResponseCard text={text} isStreaming={false} /></TooltipProvider></PlatformProvider></I18nextProvider>)

test('the sentence of the workspace is said in Korean, and the answer above it stays', () => {
  const card = show(`매출은 2,940,542원입니다.\n\n_${leftOutInEnglish(2)}_`)
  expect(card).toContain('매출은 2,940,542원입니다.')
  expect(card).toContain((ko as Record<string, string>)['dataAnswer.leftOut_other']!.replace('{{count}}', '2'))
  expect(card).not.toContain('left out here')
})
