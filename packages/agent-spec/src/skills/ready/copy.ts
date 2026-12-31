/** What the head of a copy says about the ready skill that it is a copy of. */
import { parse } from 'yaml'
import { splitMarkdown } from '../../files/read.ts'
import type { ReadySkillLanguage } from './index.ts'

/** The field of `metadata` in the head of a copy: `meeting-minutes 1.0 en`. Whoever takes it out has a skill of their own, for which nobody offers a newer version. */
export const READY_COPY = 'nexgile-skill'

export interface ReadyCopy {
  /** Of the ready skill. The copy itself may have another name. */
  id: string
  version: string
  language: ReadySkillLanguage
}

/** Null: this is no copy of a ready skill, or nobody can read its head. */
export function readyCopyOf(text: string): ReadyCopy | null {
  const parts = text.includes(READY_COPY) ? splitMarkdown(text) : null
  if (!parts) return null
  let head: unknown
  try {
    head = parse(parts.head)
  } catch {
    return null
  }
  return copyFrom((head as { metadata?: Record<string, unknown> } | null)?.metadata?.[READY_COPY])
}

/** The same out of the value of the field alone. */
export function copyFrom(said: unknown): ReadyCopy | null {
  const [, id, version, language] = (typeof said === 'string' && /^([a-z][a-z0-9-]{0,63}) (\d{1,3}\.\d{1,3}) (en|de)$/.exec(said.trim())) || []
  return id && version ? { id, version, language: language as ReadySkillLanguage } : null
}
/** What stands in the field of a copy of this. */
export const sayCopy = ({ id, version, language }: ReadyCopy): string => `${id} ${version} ${language}`
