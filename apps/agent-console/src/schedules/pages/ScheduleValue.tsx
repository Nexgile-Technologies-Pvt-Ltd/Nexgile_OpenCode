/** The value of a setting `schedules.<name>` in words, on the pages that show the changes of an area. */
import { useTexts } from '../../state/console.tsx'
import { settingWords } from '../setting-words.ts'

export function ScheduleValue({ value }: { value: unknown }) {
  const words = settingWords(useTexts(), value)
  return words && <bdi className="wrap-anywhere">{words}</bdi>
}
