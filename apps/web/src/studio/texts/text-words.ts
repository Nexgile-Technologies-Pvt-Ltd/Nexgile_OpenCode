/** The words of the shared texts (#1771): why something was refused, by the reason and never by its English sentence. */
import type { TFunction } from 'i18next'
import { StudioTextSecret } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf, statusOf } from '../../shell/errors'
import { studioProblem, unitProblem, type StudioProblem } from '../studio-errors'

const REASONS: Readonly<Record<string, string>> = {
  newer_version: 'studio.texts.refused.newerProject', newer_text: 'studio.texts.refused.newerText', name_taken: 'studio.texts.refused.nameTaken', broken_agent: 'studio.texts.refused.brokenAgent',
  no_agent: 'studio.texts.refused.noAgent', same_place_changed: 'studio.texts.refused.samePlace',
}
const LIMITS: Readonly<Record<string, string>> = { studio_texts: 'studio.texts.refused.tooMany', studio_text_versions: 'studio.texts.refused.tooManyVersions', studio_package_skills: 'studio.texts.refused.tooManySkills', studio_always_read: 'studio.texts.refused.tooManyAlways' }

export interface TextProblem extends StudioProblem {
  /** The service said no, and its sentence says why. Otherwise it is something that can happen everywhere. */
  isRefusal?: true
}

export function textProblem(_t: TFunction | null, error: unknown): TextProblem {
  const code = codeOf(error)
  const refused = (key: string, values?: StudioProblem['values']): TextProblem => ({ key, ...(values && { values }), isRefusal: true })
  const reason = REASONS[reasonOf(error) ?? '']
  if (reason) return refused(reason, { name: detailString(error, 'name') ?? '', file: detailString(error, 'file') ?? '' })
  const ofUnit = unitProblem(error)
  if (ofUnit) return { ...ofUnit, isRefusal: true }
  const limit = code === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return refused(limit, { max: formatNumber(detailNumber(error, 'max') ?? 0) })
  const secret = code === 'validation_failed' ? StudioTextSecret.safeParse(detailsOf(error)).data : undefined
  if (secret) return secret.field === 'body' ? refused('studio.texts.refused.secretInLine', { line: formatNumber(secret.line) }) : refused('studio.texts.refused.secret')
  if (code === 'validation_failed') return refused('studio.texts.refused.strange')
  if (code === 'not_found' || statusOf(error) === 404) return refused('studio.texts.refused.gone')
  return studioProblem(error)
}
