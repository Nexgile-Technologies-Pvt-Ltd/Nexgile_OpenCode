/** How bad a find is, what follows from it, and what a model looks for, in words (GRD-4). Without React, for the page about the rules and for the comparison of two versions. */
import type { TFunction } from 'i18next'
import { isQuestionId, nameOfQuestion } from '@nexgile/agent-spec/content'

/** "critical": a word inside of a sentence. */
export const severityWord = (t: TFunction, severity: string): string => t(`studio.judges.severity.${severity}`, { defaultValue: severity })
/** "a person decides": what the table of severities says. */
export const followWord = (t: TFunction, follow: string): string => t(`studio.changes.word.follow.${follow}`, { defaultValue: follow })
/** "only the record says it" while the model is away. */
export const awayWord = (t: TFunction, away: string): string => t(`studio.changes.word.judgedAway.${away}`, { defaultValue: away })
/** "GDPR", or the questions that no single law has. */
export const lawTitle = (t: TFunction, set: string): string => t(set === 'common' ? 'studio.contentRules.judged.set.common' : `studio.contentRules.sets.of.${set}.title`, { defaultValue: set })
/** The roles that each area has from the start. */
export const ROLES = ['operator', 'approver', 'administrator', 'builder', 'auditor'] as const
const isUsualRole = (role: string): role is (typeof ROLES)[number] => (ROLES as readonly string[]).includes(role)
/** A role that a company has made itself is called by its name. */
export const roleWord = (t: TFunction, role: string): string => (isUsualRole(role) ? t(`studio.contentRules.harm.role.${role}`) : role)
/** Those to choose from, and those that somebody has chosen before. */
export const rolesWith = (chosen: readonly string[]): string[] => [...ROLES, ...chosen.filter((role) => !isUsualRole(role))]
/** A question of a newer version has its id. */
export const questionName = (id: string): string => (isQuestionId(id) ? nameOfQuestion(id, 'en') : id)
/** A kind of value, a sign of a hidden order or a ready question. */
export const findName = (t: TFunction, id: string): string => (isQuestionId(id) ? questionName(id) : t([`studio.unit.contentKind.${id}`, `studio.contentRules.marks.${id}`], { defaultValue: id }))
