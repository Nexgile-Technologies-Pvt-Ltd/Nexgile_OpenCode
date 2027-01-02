import { useTexts } from '../../../state/console.tsx'
import { Pill } from '../../../ui/Pill.tsx'
import { dayIn, weekdayIn } from '../../../ui/time.ts'
import { Example, EXAMPLE_DAY, Part } from './Example.tsx'

const ACCOUNT = '@acme-lamps'
const CAMPAIGNS = [
  ['connections.together.comments.campaigns.fair', 1_200, 48],
  ['connections.together.comments.campaigns.spring', 640, 9],
] as const

/** What a person is asked before an answer goes out, and what the page of the round says afterwards. */
export function Comments({ names }: { names: Record<string, string> }) {
  const { t, language } = useTexts()
  const number = new Intl.NumberFormat(language)
  return (
    <Example heading={t('connections.together.comments.heading', { day: dayIn(language, EXAMPLE_DAY) })}>
      <div className="space-y-3">
        <Part title={t('connections.together.comments.first')} from={names['x']}>
          <p className="mt-2 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-title font-semibold break-all">{ACCOUNT}</span>
            <Pill tone="bad">{t('connections.together.comments.public')}</Pill>
          </p>
          <div className="rounded-lg border border-subtle p-3">
            <p className="mb-2 border-l-2 border-subtle pl-2 text-secondary">{t('connections.together.comments.asked')}</p>
            <p>{t('connections.together.comments.answer')}</p>
          </div>
          <p className="mt-3">{t('connections.together.comments.when', { time: '09:00' })}</p>
        </Part>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(18.5rem,100%),1fr))] gap-3">
          <Part title={t('connections.together.comments.out')} from={names['youtube']}>
            {t('connections.together.comments.out.words', { count: 3 })}
          </Part>
          <Part title={t('connections.together.comments.look')} from={names['instagram']}>
            {t('connections.together.comments.look.words')}
          </Part>
          <Part title={t('connections.together.comments.messages')} from={names['instagram']}>
            {t('connections.together.comments.messages.words', { count: 2, weekday: weekdayIn(language, EXAMPLE_DAY), time: '17:40' })}
          </Part>
          <Part title={t('connections.together.comments.campaigns')} from={names['instantly']}>
            {/* three columns with long words need more room than the narrowest phone has */}
            <ul className="space-y-1 tabular-nums @min-[17rem]:hidden">
              {CAMPAIGNS.map(([name, sent, answers]) => (
                <li key={name}>
                  {t(name)}
                  <span className="block text-secondary">
                    {t('connections.together.comments.campaigns.sent')}: {number.format(sent)}, {t('connections.together.comments.campaigns.answers')}: {number.format(answers)}
                  </span>
                </li>
              ))}
            </ul>
            <table className="hidden w-full tabular-nums @min-[17rem]:table">
              <thead>
                <tr className="text-left text-secondary">
                  <th scope="col" className="py-0.5 pr-2 font-normal">
                    {t('connections.together.comments.campaigns.name')}
                  </th>
                  <th scope="col" className="py-0.5 pr-2 text-right font-normal">
                    {t('connections.together.comments.campaigns.sent')}
                  </th>
                  <th scope="col" className="py-0.5 text-right font-normal">
                    {t('connections.together.comments.campaigns.answers')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {CAMPAIGNS.map(([name, sent, answers]) => (
                  <tr key={name}>
                    <th scope="row" className="py-0.5 pr-2 text-start font-normal">{t(name)}</th>
                    <td className="py-0.5 pr-2 text-right">{number.format(sent)}</td>
                    <td className="py-0.5 text-right">{number.format(answers)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Part>
        </div>
      </div>
    </Example>
  )
}
