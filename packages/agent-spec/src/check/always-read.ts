/** Texts that an agent reads at every call (docs/agents/shared-texts.md): in one list only, and with room for all of them together. */
import { roomOf, standingOf } from '../always-read/index.ts'
import { filePath, PACKAGE_LIMITS } from '../schema/index.ts'
import { filesBeside } from '../skills/files.ts'
import { type Add, HERE } from './finding.ts'
import type { Known } from './known.ts'

const inWords = (count: number): string => count.toLocaleString('en-US')

export function checkAlwaysRead(known: Known, add: Add): void {
  const { agents, skills, skillFiles } = known.pkg
  for (const { id, always_read: always = [], skills: whenNeeded = [] } of Object.values(agents)) {
    if (always.length === 0) continue
    const file = filePath('agents', id)
    for (const [index, name] of whenNeeded.entries()) {
      if (!always.includes(name)) continue
      add({
        code: 'TEXT_IN_BOTH_LISTS', file, path: ['skills', index],
        message: `The agent "${id}" reads the text "${name}" always, and it stands among those that it opens when it needs them too.`,
        fix: `Take "${name}" out ${HERE}. It stays in "always_read".`,
      })
    }
    const room = roomOf(always, (name) => (Object.hasOwn(skills, name) ? { body: skills[name]!.body, files: filesBeside(skillFiles, name) } : undefined))
    const standing = standingOf(room)
    if (standing === 'fits') continue
    const longest = [...room.texts].sort((a, b) => b.characters - a.characters)
    const each = longest.map(({ id: name, characters }) => `"${name}" has ${inWords(characters)}`).join(', ')
    add({
      code: standing === 'much' ? 'ALWAYS_READ_LONG' : 'ALWAYS_READ_TOO_LONG', file, path: ['always_read'],
      message:
        standing === 'much'
          ? `The texts that the agent "${id}" always reads have ${inWords(room.characters)} characters together, about ${inWords(room.tokens)} tokens in each call of its model. At most ${inWords(PACKAGE_LIMITS.alwaysReadText)} characters are possible: ${each}.`
          : `The texts that the agent "${id}" always reads have ${inWords(room.characters)} characters together, and at most ${inWords(PACKAGE_LIMITS.alwaysReadText)} are possible: ${each}.`,
      fix: `Move "${longest[0]!.id}" from "always_read" to "skills" ${HERE}, or make it shorter in ${filePath('skills', longest[0]!.id)}.`,
    })
  }
}
