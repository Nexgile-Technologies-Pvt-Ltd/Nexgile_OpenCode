/**
 * CLI-10: "Managed by code": the settings of the page that a token keeps, when it last wrote them, and that the next run writes over a change by
 * hand. **Change anyway** ends the question before a change (`ask.ts`) for them on this visit. **Not kept in code any more** takes the mark away, for a team
 * that stopped; nothing about the settings changes.
 *
 * It says nothing while it loads and when it could not be read: the page itself says when the platform is away, and the question asks once more.
 */
import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { ManagedSetting, SettingsKind } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { statusOf } from '../../shell/errors'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { agree, agreements, groupsOf, isAgreed, KEPT_REFRESH_MS, KINDS_SHOWN, titleIn, type KeptGroup } from './model'
import { KeptKinds, ManagedByCode } from './parts'

const LINK = 'rounded-sm text-label-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus pointer-coarse:min-h-11'

export function KeptGroupView({ group, isAnyway, personal, now, onAnyway, onForget }: { group: KeptGroup; isAnyway: boolean; personal: boolean; now: number; onAnyway(): void; onForget(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [isWhole, setWhole] = useState(false)
  const said = useRef<HTMLParagraphElement>(null)
  const { kinds, token, at, mayChange } = group
  return (
    <div className="flex min-w-0 flex-col gap-2" data-kept-group={token.id}>
      <KeptKinds kinds={isWhole ? kinds : kinds.slice(0, KINDS_SHOWN)} personal={personal} />
      {kinds.length > KINDS_SHOWN && (
        <button type="button" className={`${LINK} self-start`} aria-expanded={isWhole} onClick={() => setWhole(!isWhole)} data-kept-all="">
          {isWhole ? t('web.settings.keptInCode.fewer') : t('web.settings.keptInCode.all', { count: kinds.length, number: formatNumber(kinds.length, { locale }) })}
        </button>
      )}
      <p ref={said} tabIndex={-1} className="text-label-sm text-secondary outline-none wrap-anywhere" role={isAnyway ? 'status' : undefined}>
        {t('web.settings.keptInCode.changedBy', { token: token.name, when: relativeTime(at, now, locale) ?? '' })}{' '}
        {mayChange && t(isAnyway ? 'web.settings.keptInCode.anywayOn' : 'web.settings.keptInCode.writtenOver')}
      </p>
      {mayChange && (
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {!isAnyway && (
            <button
              type="button"
              className={LINK}
              onClick={() => {
                onAnyway()
                // the button goes away: whoever reads on with the keyboard or a screen reader hears what holds now
                said.current?.focus()
              }}
              data-kept-anyway=""
            >
              {t('web.settings.keptInCode.anyway')}
            </button>
          )}
          <button type="button" className={LINK} onClick={onForget} data-kept-forget="">{t('web.settings.keptInCode.forget')}</button>
        </div>
      )}
    </div>
  )
}

const NOTHING_CHOSEN = new Error('nothing chosen')
/** What a person reads when it does not go: none is chosen, or what the platform said. */
const forgetProblem = (error: unknown): SettingsProblem => (error === NOTHING_CHOSEN ? { key: 'web.settings.keptInCode.chooseOne' } : settingsProblem(error))

/** Which of them are not kept in code any more. With one kind there is nothing to choose. */
export function ForgetDialog({ group, personal, forget, onClose, onDone }: { group: KeptGroup; personal: boolean; forget(item: ManagedSetting): Promise<void>; onClose(): void; onDone(): void }) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<readonly string[]>(group.kinds.length === 1 ? [group.kinds[0]!.kind] : [])
  // of hundreds the platform may take only the first at once: the next press goes on with the others
  const gone = useRef(new Set<ManagedSetting>())
  return (
    <ConfirmDialog
      name="kept-forget"
      title={t('web.settings.keptInCode.forgetTitle')}
      description={<p>{t('web.settings.keptInCode.forgetBody')}</p>}
      confirmLabel={t('web.settings.keptInCode.forgetConfirm')}
      busyLabel={t('web.settings.keptInCode.forgetBusy')}
      describe={forgetProblem}
      onConfirm={async () => {
        if (chosen.length === 0) throw NOTHING_CHOSEN
        for (const item of group.kinds.flatMap(({ kind, items }) => (chosen.includes(kind) ? items : []))) {
          if (gone.current.has(item)) continue
          await forget(item)
          gone.current.add(item)
        }
        onDone()
      }}
      onClose={onClose}
    >
      {group.kinds.length > 1 && (
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="pb-1 text-label-sm font-medium">{t('web.settings.keptInCode.which')}</legend>
          {group.kinds.map(({ kind, title }) => (
            <label key={kind} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2.5 text-label-sm">
              <input type="checkbox" className="size-4 shrink-0 accent-accent-solid" checked={chosen.includes(kind)} onChange={() => setChosen(chosen.includes(kind) ? chosen.filter((k) => k !== kind) : [...chosen, kind])} data-forget-kind={kind} />
              <span className="min-w-0 wrap-anywhere">{titleIn(title, personal, t('web.settings.keptInCode.yourSpace'))}</span>
            </label>
          ))}
        </fieldset>
      )}
    </ConfirmDialog>
  )
}

/** `kinds`: only these of the page, where it shows some of its settings in one place and some in another. */
export default function KeptCard({ page, kinds }: { page: string; kinds?: readonly SettingsKind[] }) {
  const { t, i18n } = useTranslation()
  const { orgId, personal } = useCurrentOrg()
  const id = useId()
  const [forgetting, setForgetting] = useState<KeptGroup | null>(null)
  const { state, refresh } = useLoaded(`kept-in-code:${orgId}:${page}`, async () => (await platform.call('settingsApi.managed', { params: { orgId }, query: { page } })).items)
  usePeriodicRefresh(refresh, KEPT_REFRESH_MS)
  useSyncExternalStore(agreements.subscribe, agreements.version, agreements.version)
  const items = state.status === 'ready' ? state.data.filter((item) => kinds === undefined || kinds.includes(item.kind)) : []
  if (items.length === 0) return null
  const itemsOf = (group: KeptGroup) => group.kinds.flatMap((kind) => kind.items)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1" data-kept-in-code={page}>
      {/* wrap-reverse puts the badge above the text where it is narrow; the lines run upwards then, so that their end is the top */}
      <div className="flex min-w-0 flex-wrap-reverse items-end justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-4">
          {groupsOf(items, i18n.language || 'en').map((group) => (
            <KeptGroupView key={group.token.id} group={group} personal={personal} now={serverNow()} isAnyway={itemsOf(group).every((item) => isAgreed(orgId, item))} onAnyway={() => agree(orgId, itemsOf(group))} onForget={() => setForgetting(group)} />
          ))}
        </div>
        <h2 id={id} className="flex"><ManagedByCode /></h2>
      </div>
      {forgetting && (
        <ForgetDialog
          group={forgetting}
          personal={personal}
          forget={async ({ kind, id: item }) => {
            try {
              await platform.call('settingsApi.unmark', { params: { orgId, kind, id: item } })
            } catch (error) {
              // somebody else, or the code itself, was first
              if (statusOf(error) !== 404) throw error
            }
          }}
          onClose={() => setForgetting(null)}
          onDone={() => {
            setForgetting(null)
            refresh()
          }}
        />
      )}
    </section>
  )
}
