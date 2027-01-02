/**
 * Model Settings of a configuration profile (PRV-04): verbosity, custom
 * temperature, rate limit, error limit and custom model info (capabilities,
 * max tokens, context window, the four prices, Reset to Defaults), with the
 * default model's info and Refresh Models. The reasoning effort keeps its own
 * menu on the profile row.
 */

import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { AlertTriangle, RefreshCcw } from "lucide-react"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useRegisterModal } from "@/context/ModalContext"
import {
  PROFILE_VERBOSITY_LEVELS,
  profileModelSettingsForm,
  profileModelSettingsFromForm,
  type ProfileFormNumberKind,
  type ProfileModelSettings,
  type ProfileModelSettingsForm,
} from "@config/profile-settings"
import type { ModelDefinition } from "@config/models"
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'
import { readTypedNumber } from '@nexgile/ui/typed-number'
import { typedNumberWords } from '@/lib/typed-number-words'

export interface ProfileModelSettingsTarget {
  slug: string
  name: string
  /** 'anthropic' runs on the Claude Agent SDK, which takes no temperature or verbosity (PRV-04-11). */
  providerType?: string
  defaultModel?: string
  models?: Array<ModelDefinition | string>
  modelSettings?: ProfileModelSettings
}

interface ProfileModelSettingsDialogProps {
  profile: ProfileModelSettingsTarget | null
  onOpenChange: (open: boolean) => void
  /** Saves the settings; resolves to an error message when saving failed. */
  onSave: (settings: ProfileModelSettings | undefined) => Promise<string | null>
  /** Refreshes the profile's model list from its provider. */
  onRefreshModels: () => Promise<{ success: boolean; error?: string }>
}

const FIELD_LABEL_KEYS: Record<keyof ProfileModelSettingsForm, string> = {
  verbosity: "settings.ai.profiles.modelSettings.verbosity",
  useCustomTemperature: "settings.ai.profiles.modelSettings.useCustomTemperature",
  temperature: "settings.ai.profiles.modelSettings.useCustomTemperature",
  rateLimitSeconds: "settings.ai.profiles.modelSettings.rateLimit",
  consecutiveMistakeLimit: "settings.ai.profiles.modelSettings.mistakeLimit",
  maxTokens: "settings.ai.profiles.modelSettings.maxTokens",
  contextWindow: "settings.ai.profiles.modelSettings.contextWindow",
  supportsImages: "settings.ai.profiles.modelSettings.supportsImages",
  supportsComputerUse: "settings.ai.profiles.modelSettings.supportsComputerUse",
  supportsPromptCache: "settings.ai.profiles.modelSettings.supportsPromptCache",
  inputPrice: "settings.ai.profiles.modelSettings.inputPrice",
  outputPrice: "settings.ai.profiles.modelSettings.outputPrice",
  cacheReadsPrice: "settings.ai.profiles.modelSettings.cacheReadsPrice",
  cacheWritesPrice: "settings.ai.profiles.modelSettings.cacheWritesPrice",
}

const NUMBER_FIELDS = ['temperature', 'rateLimitSeconds', 'consecutiveMistakeLimit', 'maxTokens', 'contextWindow', 'inputPrice', 'outputPrice', 'cacheReadsPrice', 'cacheWritesPrice'] as const

const INVALID_NUMBER_KEYS: Record<ProfileFormNumberKind, string> = {
  number: "settings.ai.profiles.modelSettings.invalidNumber",
  whole: "settings.ai.profiles.modelSettings.invalidWholeNumber",
  tokens: "settings.ai.profiles.modelSettings.invalidTokens",
}

function NumberField({ id, label, value, onChange, placeholder }: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-label-sm font-normal text-secondary">{label}</Label>
      <div className="field-surface rounded-md">
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="border-0 bg-transparent shadow-none"
          data-testid={id}
        />
      </div>
    </div>
  )
}

/**
 * A capability switch. `null` = not set: the box shows what applies then (`fallback`). Changing it
 * away from that saves the explicit value, so a capability that is on by default can be switched
 * off (false); changing it back to the default clears it again.
 */
function CapabilityCheckbox({ id, label, checked, fallback = false, onChange }: {
  id: string
  label: string
  checked: boolean | null
  fallback?: boolean
  onChange: (checked: boolean | null) => void
}) {
  return (
    <label className="flex items-center gap-2 text-label-sm text-secondary">
      <input
        id={id}
        type="checkbox"
        checked={checked ?? fallback}
        onChange={(e) => onChange(e.target.checked === fallback ? null : e.target.checked)}
        data-testid={id}
      />
      {label}
    </label>
  )
}

function formatTokens(value: number): string {
  return value >= 1_000_000 ? `${value / 1_000_000}M` : value >= 1000 ? `${Math.round(value / 1000)}K` : String(value)
}

export function ProfileModelSettingsDialog({ profile, onOpenChange, onSave, onRefreshModels }: ProfileModelSettingsDialogProps) {
  const { t } = useTranslation()
  const open = profile !== null
  const [form, setForm] = useState<ProfileModelSettingsForm>(() => profileModelSettingsForm(undefined))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState<{ state: 'idle' | 'loading' | 'done' } | { state: 'error'; message: string }>({ state: 'idle' })

  useRegisterModal(open, () => onOpenChange(false))

  // Filled when the dialog opens for a profile (a refreshed model list must not reset the edits)
  const profileSlug = profile?.slug
  useEffect(() => {
    if (profile) {
      setForm(profileModelSettingsForm(profile.modelSettings))
      setError(null)
      setRefresh({ state: 'idle' })
      setSaving(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileSlug])

  const set = <K extends keyof ProfileModelSettingsForm>(key: K, value: ProfileModelSettingsForm[K]) => {
    setForm(f => ({ ...f, [key]: value }))
    setError(null)
  }

  // The default model's known details (the model info panel)
  const defaultModel = useMemo(() => {
    if (!profile?.defaultModel) return undefined
    const entry = profile.models?.find(m => (typeof m === 'string' ? m : m.id) === profile.defaultModel)
    return typeof entry === 'object' ? entry : undefined
  }, [profile])

  // The Claude Agent SDK takes no temperature or verbosity: say so, and don't offer them (PRV-04-11)
  const claudeBackend = profile?.providerType === 'anthropic'
  const mistakeLimitZero = form.consecutiveMistakeLimit.trim() !== '' && Number(form.consecutiveMistakeLimit) === 0

  const sameOpening = useSameOpening(profileSlug)
  const handleSave = async () => {
    if (!profile || saving) return
    const typed = { ...form }
    for (const field of NUMBER_FIELDS) {
      const read = readTypedNumber(form[field])
      // these settings are written with a point, so `1.125` is a price. Of `1,125` nobody knows
      if (read.is === 'two_ways' && form[field].includes(',')) {
        setError(`${t(FIELD_LABEL_KEYS[field])}: ${typedNumberWords(t, form[field])}`)
        return
      }
      if (read.is === 'number') typed[field] = read.text
    }
    const result = profileModelSettingsFromForm(typed, profile.modelSettings?.reasoningEffort)
    if (!result.ok) {
      const { field, ...range } = result.error
      setError(t(INVALID_NUMBER_KEYS[range.needs], { ...range, field: t(FIELD_LABEL_KEYS[field]) }))
      return
    }
    setSaving(true)
    const isThisOne = sameOpening()
    const failure = await onSave(result.settings)
    if (!isThisOne()) return
    setSaving(false)
    if (failure) setError(failure)
    else onOpenChange(false)
  }

  const handleRefresh = async () => {
    setRefresh({ state: 'loading' })
    const result = await onRefreshModels()
    setRefresh(result.success ? { state: 'done' } : { state: 'error', message: result.error ?? '' })
  }

  const resetCustomModelInfo = () => {
    setForm(f => ({
      ...f,
      maxTokens: '',
      contextWindow: '',
      supportsImages: null,
      supportsComputerUse: null,
      supportsPromptCache: null,
      inputPrice: '',
      outputPrice: '',
      cacheReadsPrice: '',
      cacheWritesPrice: '',
    }))
    setError(null)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent scrollBody className="max-h-[85vh] sm:max-w-[520px]" data-testid="profile-model-settings">
        <DialogHeader>
          <DialogTitle>{t("settings.ai.profiles.modelSettings.title", { name: profile?.name ?? '' })}</DialogTitle>
        </DialogHeader>

        <DialogBody className="block">
        <SavingFields saving={saving} className="space-y-5">
          {/* Model info */}
          <section className="space-y-1.5" data-testid="profile-model-info">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-label font-medium">{t("settings.ai.profiles.modelSettings.modelInfo")}</h3>
              <Button variant="ghost" size="sm" onClick={handleRefresh} disabled={refresh.state === 'loading'}>
                <RefreshCcw className="size-3.5" />
                {t("settings.ai.profiles.modelSettings.refreshModels")}
              </Button>
            </div>
            <p className="text-label-sm text-secondary">{profile?.defaultModel ?? '—'}</p>
            {defaultModel ? (
              <ul className="space-y-0.5 text-label-sm text-tertiary">
                {defaultModel.contextWindow > 0 && (
                  <li>{t("settings.ai.profiles.modelSettings.modelInfoContext", { value: formatTokens(defaultModel.contextWindow) })}</li>
                )}
                {defaultModel.maxOutputTokens && (
                  <li>{t("settings.ai.profiles.modelSettings.modelInfoMaxOutput", { value: formatTokens(defaultModel.maxOutputTokens) })}</li>
                )}
                {defaultModel.pricing && (
                  <li>{t("settings.ai.profiles.modelSettings.modelInfoPrices", { input: defaultModel.pricing.input, output: defaultModel.pricing.output })}</li>
                )}
                <li>{defaultModel.supportsImages === false
                  ? t("settings.ai.profiles.modelSettings.modelInfoNoImages")
                  : t("settings.ai.profiles.modelSettings.modelInfoImages")}</li>
              </ul>
            ) : (
              <p className="text-label-sm text-tertiary">{t("settings.ai.profiles.modelSettings.modelInfoUnknown")}</p>
            )}
            {refresh.state === 'loading' && <p className="text-label-sm text-tertiary">{t("settings.ai.profiles.modelSettings.refreshModelsLoading")}</p>}
            {refresh.state === 'done' && <p className="text-label-sm text-tertiary">{t("settings.ai.profiles.modelSettings.refreshModelsDone")}</p>}
            {refresh.state === 'error' && (
              <p className="text-label-sm text-destructive">{t("settings.ai.profiles.modelSettings.refreshModelsFailed", { error: refresh.message })}</p>
            )}
          </section>

          {claudeBackend && (
            <p className="text-label-sm text-tertiary" data-testid="profile-claude-sampling-note">{t("settings.ai.profiles.modelSettings.claudeNoSampling")}</p>
          )}

          {/* Verbosity */}
          <section className="space-y-1.5">
            <Label htmlFor="profile-verbosity" className="text-label-sm font-normal text-secondary">{t("settings.ai.profiles.modelSettings.verbosity")}</Label>
            <Select disabled={claudeBackend} value={form.verbosity || 'default'} onValueChange={(v) => set('verbosity', v === 'default' ? '' : v as ProfileModelSettingsForm['verbosity'])}>
              <SelectTrigger id="profile-verbosity" className="w-full" aria-label={t("settings.ai.profiles.modelSettings.verbosity")} data-testid="profile-verbosity">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="z-floating-menu">
                <SelectItem value="default">{t("settings.ai.profiles.modelSettings.verbosityDefault")}</SelectItem>
                {PROFILE_VERBOSITY_LEVELS.map(level => (
                  <SelectItem key={level} value={level}>{t(`settings.ai.profiles.modelSettings.verbosity_${level}`)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-label-sm text-tertiary">{t("settings.ai.profiles.modelSettings.verbosityDesc")}</p>
          </section>

          {/* Temperature */}
          <section className="space-y-1.5">
            <label className="flex items-center gap-2 text-label-sm text-secondary">
              <input
                type="checkbox"
                checked={form.useCustomTemperature}
                disabled={claudeBackend}
                onChange={(e) => set('useCustomTemperature', e.target.checked)}
                data-testid="profile-use-temperature"
              />
              {t("settings.ai.profiles.modelSettings.useCustomTemperature")}
            </label>
            {form.useCustomTemperature && !claudeBackend && (
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.05}
                  value={Number(form.temperature) || 0}
                  onChange={(e) => set('temperature', e.target.value)}
                  className="flex-1"
                  aria-label={t("settings.ai.profiles.modelSettings.useCustomTemperature")}
                />
                <span className="w-10 text-right text-label-sm tabular-nums" data-testid="profile-temperature-value">{Number(form.temperature || 0).toFixed(2)}</span>
              </div>
            )}
            <p className="text-label-sm text-tertiary">{t("settings.ai.profiles.modelSettings.temperatureDesc")}</p>
          </section>

          {/* Rate limit and error limit */}
          <section className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <NumberField
                id="profile-rate-limit"
                label={t("settings.ai.profiles.modelSettings.rateLimit")}
                value={form.rateLimitSeconds}
                onChange={(v) => set('rateLimitSeconds', v)}
                placeholder="0"
              />
              <p className="text-label-sm text-tertiary">{t("settings.ai.profiles.modelSettings.rateLimitDesc")}</p>
            </div>
            <div className="space-y-1">
              <NumberField
                id="profile-mistake-limit"
                label={t("settings.ai.profiles.modelSettings.mistakeLimit")}
                value={form.consecutiveMistakeLimit}
                onChange={(v) => set('consecutiveMistakeLimit', v)}
                placeholder="0"
              />
              <p className="text-label-sm text-tertiary">{t("settings.ai.profiles.modelSettings.mistakeLimitDesc")}</p>
            </div>
          </section>
          {mistakeLimitZero && (
            <p className="flex items-start gap-1.5 text-label-sm text-info" data-testid="profile-mistake-limit-warning">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              {t("settings.ai.profiles.modelSettings.mistakeLimitWarning")}
            </p>
          )}

          {/* Custom model info */}
          <section className="space-y-2.5" data-testid="profile-custom-model">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-label font-medium">{t("settings.ai.profiles.modelSettings.customModel")}</h3>
              <Button variant="ghost" size="sm" onClick={resetCustomModelInfo}>
                {t("settings.ai.profiles.modelSettings.resetDefaults")}
              </Button>
            </div>
            <p className="text-label-sm text-tertiary">{t("settings.ai.profiles.modelSettings.customModelDesc")}</p>
            <div className="grid grid-cols-2 gap-3">
              <NumberField id="profile-max-tokens" label={t("settings.ai.profiles.modelSettings.maxTokens")} value={form.maxTokens} onChange={(v) => set('maxTokens', v)} />
              <NumberField id="profile-context-window" label={t("settings.ai.profiles.modelSettings.contextWindow")} value={form.contextWindow} onChange={(v) => set('contextWindow', v)} />
            </div>
            <div className="space-y-1.5">
              <CapabilityCheckbox id="profile-supports-images" label={t("settings.ai.profiles.modelSettings.supportsImages")} checked={form.supportsImages} fallback={defaultModel?.supportsImages !== false} onChange={(v) => set('supportsImages', v)} />
              <CapabilityCheckbox id="profile-supports-computer-use" label={t("settings.ai.profiles.modelSettings.supportsComputerUse")} checked={form.supportsComputerUse} fallback onChange={(v) => set('supportsComputerUse', v)} />
              <CapabilityCheckbox id="profile-supports-prompt-cache" label={t("settings.ai.profiles.modelSettings.supportsPromptCache")} checked={form.supportsPromptCache} onChange={(v) => set('supportsPromptCache', v)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <NumberField id="profile-input-price" label={t("settings.ai.profiles.modelSettings.inputPrice")} value={form.inputPrice} onChange={(v) => set('inputPrice', v)} />
              <NumberField id="profile-output-price" label={t("settings.ai.profiles.modelSettings.outputPrice")} value={form.outputPrice} onChange={(v) => set('outputPrice', v)} />
              <NumberField id="profile-cache-reads-price" label={t("settings.ai.profiles.modelSettings.cacheReadsPrice")} value={form.cacheReadsPrice} onChange={(v) => set('cacheReadsPrice', v)} />
              <NumberField id="profile-cache-writes-price" label={t("settings.ai.profiles.modelSettings.cacheWritesPrice")} value={form.cacheWritesPrice} onChange={(v) => set('cacheWritesPrice', v)} />
            </div>
          </section>
        </SavingFields>
        </DialogBody>

        <DialogFooter>
          {/* Beside the buttons: at the end of the form it would be out of sight for the fields above */}
          {error && <p role="alert" className="min-w-0 flex-1 self-center break-words text-label-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={handleSave} disabled={saving}>{t("common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
