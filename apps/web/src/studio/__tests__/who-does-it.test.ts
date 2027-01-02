/**
 * A sentence of Studio that says who does something sends the reader to that person. So it has to name everybody who may do it, and nobody else. The easiest one
 * to forget is the Studio approver: somebody of any role who may approve, and whom a small company asks first.
 */
import { expect, test } from 'bun:test'
import { AUDITOR_ACTIONS, ORG_ROLES, roleAllows, STUDIO_APPROVER_ACTIONS } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json' with { type: 'json' }

const ROLE = '(?:owner|admin|administrator|editor|viewer|studio approver|auditor)s?'
/** Two roles or more in one breath. */
const TOGETHER = new RegExp(`\\b${ROLE}(?:(?:, (?:and |or )?| or | and )(?:an? )?${ROLE})+\\b`, 'gi')
/** An Owner alone. In small letters it is whoever answers for a thing. */
const ALONE = /(?<!(?:or|and) )\b(?:[Aa]n|[Ee]very) Owner\b(?! or| and|,)/g
const namedIn = (text: string): string[] => [TOGETHER, ALONE].flatMap((named) => [...text.matchAll(named)].map(([words]) => words))
const rolesIn = (words: string): string[] => [...new Set([...words.toLowerCase().matchAll(new RegExp(ROLE, 'g'))].map(([name]) => name.replace(/s$/, '').replace('administrator', 'admin')))].sort()

/** What the sentences under a key are about: the right that somebody needs for it (`ROLE_ACTIONS`). The first line that fits counts. */
const ABOUT: ReadonlyArray<readonly [key: RegExp, right: string]> = [
  [/^(?:access|locks|unit)\./, 'studio.people.manage'],
  [/^assistant\.errors\.notReady$/, 'secret.org.manage'],
  [/^assistant\.errors\.dayCost/, 'org.update'],
  [/^(?:assistant\.failed|map\.texts\.ended|errors|parts)\./, 'org.update'],
  [/^assistant\.notForRole$/, 'studio.package.edit'],
  [/^(?:builders|use)\.people\./, 'studio.runtime.manage'],
  [/^contentRules\.(?:lacks\.approver|refused\.nobodyElse|review\.not\.role|own\.makeSecretMore)$/, 'studio.release.approve'],
  [/^contentRules\.(?:note\.nothing|sign\.others|sets\.period\.readme\.notSigned)$/, 'studio.runtime.manage'],
  [/^contentRules\.(?:papers|sets\.time)\.notYours$/, 'audit.read'],
  [/^gift\.allow\.about$/, 'studio.store.approve'],
  [/^gift\./, 'studio.store.give'],
  [/^git\./, 'studio.git.manage'],
  [/^ways\./, 'studio.git.manage'],
  [/^(?:home|trial)\./, 'studio.project.create'],
  [/^hosted\.(?:copies\.(?:askedOthers|refused)|operators|told)\b/, 'studio.runtime.manage'],
  [/^hosted\./, 'studio.hosted.order'],
  [/^judges\./, 'studio.runtime.manage'],
  [/^mailDesigns\./, 'studio.runtime.manage'],
  [/^map\./, 'studio.entry.approve'],
  [/^person\.why\.role$/, 'studio.people.manage'],
  [/^registry\./, 'studio.runtime.manage'],
  [/^releases\.(?:fix\.onlyLocked|refused\.cannotApprove|review\.not\.role|need\.person\.missing)$/, 'studio.release.approve'],
  [/^releases\.ask\./, 'studio.package.edit'],
  [/^releases\./, 'studio.runtime.manage'],
  [/^(?:runtimes|try\.where)\./, 'studio.runtime.manage'],
  [/^skills\.(?:decide|from\.together)\./, 'studio.skill.approve'],
  [/^skills\.from\.noRight$/, 'member.role.update'],
  [/^skills\.noneTextView$/, 'studio.package.edit'],
  [/^skills\./, 'org.update'],
  [/^store\./, 'studio.store.approve'],
  [/^tableLibrary\.decide\./, 'studio.entry.approve'],
  [/^tableLibrary\./, 'studio.package.edit'],
  [/^tests\./, 'studio.entry.approve'],
]

/** Everybody who has a right: the roles, and those who got it on top of any role. */
const whoMay = (right: string): string[] =>
  [...ORG_ROLES.filter((role) => roleAllows(role, right)), ...(STUDIO_APPROVER_ACTIONS.includes(right) ? ['studio approver'] : []), ...(AUDITOR_ACTIONS.includes(right) ? ['auditor'] : [])].sort()

const SAID = Object.entries(en as Record<string, string>).filter(([key]) => key.startsWith('studio.')).flatMap(([key, text]) => namedIn(text).map((words) => ({ key: key.slice('studio.'.length), words, text })))

test('whoever a sentence names may do it, and nobody who may is left out', () => {
  const wrong: string[] = []
  for (const { key, words, text } of SAID) {
    const about = ABOUT.find(([keys]) => keys.test(key))
    if (!about) wrong.push(`${key}: say in ABOUT what it is about: “${text}”`)
    else if (rolesIn(words).join() !== whoMay(about[1]).join()) wrong.push(`${key}: names ${rolesIn(words).join(', ')}, but ${about[1]} is for ${whoMay(about[1]).join(', ')}: “${text}”`)
  }
  expect(wrong).toEqual([])
  expect(SAID.length).toBeGreaterThan(100)
})

test('each line of the list still belongs to a sentence', () => {
  expect(ABOUT.filter((line) => !SAID.some(({ key }) => ABOUT.find(([keys]) => keys.test(key)) === line)).map(([keys]) => String(keys))).toEqual([])
})

test('a sentence that leaves somebody out is found', () => {
  expect(namedIn('It waits for an Admin or an Owner who looks at it and approves it.').map(rolesIn)).toEqual([['admin', 'owner']])
  expect(namedIn('It waits for an Owner, Admin or Studio approver. An Owner can order one.').map(rolesIn)).toEqual([['admin', 'owner', 'studio approver'], ['owner']])
  expect(whoMay('studio.skill.approve')).toEqual(['admin', 'owner', 'studio approver'])
})
