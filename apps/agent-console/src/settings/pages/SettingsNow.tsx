/** The settings that a page can change: what holds now, whether it comes from the settings file or from here, and the way to change it. */
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import type { TextKey } from '../../i18n/index.ts'
import { isPart, type Setting, settingName } from '../words.ts'
import { Value } from './Differences.tsx'
import { OfValue } from './Refused.tsx'
import { ChangeSetting, GoBack, type SettingButtonProps, waitsId } from './SettingButtons.tsx'

type Shared = Omit<SettingButtonProps, 'setting'> & { mayChange: boolean }

export function SettingsNow({ settings, ...rest }: Shared & { settings: readonly Setting[] }) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="changes-settings" className="min-w-0">
      <h2 id="changes-settings" className="mb-2 text-title">
        {t('changes.settings')}
      </h2>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {settings.filter(({ name }) => !isPart(name)).map((setting) => (
          <li key={setting.name} aria-labelledby={`setting-${setting.name}`} className="min-w-0 px-4 py-3">
            <One setting={setting} {...rest} />
          </li>
        ))}
        <li className="min-w-0 px-4 py-3 text-label">
          <Link to={areaPath(rest.area, 'new-parts')} className="underline underline-offset-2">
            {t('changes.parts')}
          </Link>
        </li>
      </ul>
    </section>
  )
}

function fromOf({ from, may }: Setting): TextKey {
  if (from === 'both') return may === 'stricter' ? 'changes.from.joined' : 'changes.from.over'
  return `changes.from.${from}`
}

function One({ setting, mayChange, ...rest }: Shared & { setting: Setting }) {
  const texts = useTexts()
  const { t } = texts
  const { name, value, file, from, may, change, problem } = setting
  const waits = rest.proposals.some((one) => one.name === name)
  const canChange = mayChange && (may === 'free' || may === 'stricter')
  return (
    <>
      <h3 id={`setting-${name}`} className="text-label font-semibold wrap-anywhere">
        {settingName(texts, name)}
      </h3>
      <div className="text-label">
        <Value name={name} value={value} of={`setting-${name}`} />
      </div>
      <p className="text-label text-secondary">{t(fromOf(setting))}</p>
      {from === 'both' && (
        <div className="text-label text-secondary">
          <span id={`setting-${name}-file`}>{t('changes.inFile')}</span> <Value name={name} value={file} of={`setting-${name} setting-${name}-file`} />
        </div>
      )}
      {(may === 'locked' || may === 'unknown') && <p className="mt-1 text-label font-medium">{t(`changes.may.${may}`)}</p>}
      {problem && change && (
        <div className="mt-2">
          <Notice kind="bad" title={t('changes.problem', { number: String(change.number) })}>
            <p>{t(`changes.problem.${problem.code}`)}</p>
            {problem.fields.length > 0 && (
              <ul lang="en" className="list-disc ps-5">
                {problem.fields.map(({ field, message }, index) => (
                  <li key={index} className="wrap-anywhere">
                    <OfValue field={field} message={message} />
                  </li>
                ))}
              </ul>
            )}
          </Notice>
        </div>
      )}
      {change && (
        <p className="mt-1 text-label">
          <Link to={areaPath(rest.area, 'changes', String(change.number))} className="underline underline-offset-2">
            {t('changes.newest', { number: String(change.number) })}
          </Link>
        </p>
      )}
      {canChange && (
        <>
          {waits && <p id={waitsId(name)} className="mt-1 text-label text-secondary">{t('changes.waits')}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <ChangeSetting setting={setting} {...rest} />
            {(from === 'console' || from === 'both' || problem) && <GoBack to={0} setting={setting} {...rest} />}
          </div>
        </>
      )}
    </>
  )
}
