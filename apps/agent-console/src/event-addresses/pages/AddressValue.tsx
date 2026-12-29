/** The value of a setting `eventAddresses.<name>` in words, on the pages that show the changes of an area. */
import { useTexts } from '../../state/console.tsx'
import { settingWords } from '../setting-words.ts'

export function AddressValue({ value }: { value: unknown }) {
  const words = settingWords(useTexts(), value)
  return words && <bdi className="wrap-anywhere">{words}</bdi>
}
