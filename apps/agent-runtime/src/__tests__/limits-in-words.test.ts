/** What the Console says when somebody meets a limit names its number, in both languages, and it is the number of the program (#2215). A limit that changes changes its sentence. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SHEET_LIMITS } from '@nexgile/agent-spec/sheets'
import { MOST_ENTRIES, MOST_TEXT, MOST_WAITING } from '@nexgile/agent-runtime/agent-memory'
import { MOST_SETTING_BYTES } from '@nexgile/agent-runtime/area-settings'
import { MOST_CHARACTERS } from '@nexgile/agent-runtime/conversations'
import { MOST_ADDRESSES } from '@nexgile/agent-runtime/event-addresses'
import { MOST_FOR_BASES, MOST_OF_A_LINK, MOST_UNUSED } from '@nexgile/agent-runtime/files'
import { MOST_BASES, MOST_QUESTIONS } from '@nexgile/agent-runtime/knowledge-bases'
import { MOST_FACTS } from '@nexgile/agent-runtime/knowledge-facts'
import { MOST_SOURCES } from '@nexgile/agent-runtime/knowledge-sources'
import { MOST_ASKED_BACK } from '@nexgile/agent-runtime/people'
import { MOST_WEBHOOKS } from '@nexgile/agent-runtime/programs'
import { MOST_QUESTIONS as MOST_QUESTIONS_OF_A_DAY } from '@nexgile/agent-runtime/run-questions'
import { MOST_KEPT_KEYS } from '@nexgile/agent-runtime/secrets'
import { MOST_TAGS, MOST_VIEWS } from '@nexgile/agent-runtime/store'

const GB = 1024 ** 3
const LIMITS: Record<string, readonly number[]> = {
  'addresses.wrong.tooMany': [MOST_ADDRESSES],
  'bases.facts.waits.full': [MOST_FACTS],
  'bases.known.bring.tooMany': [MOST_QUESTIONS],
  'bases.refused.tooMany': [MOST_BASES],
  'bases.refused.tooManyFiles': [MOST_FOR_BASES.files, MOST_FOR_BASES.bytes / GB],
  'bases.refused.tooManyQuestions': [MOST_QUESTIONS],
  'bases.refused.tooManySources': [MOST_SOURCES],
  'changes.refused.tooLarge': [MOST_SETTING_BYTES / 1_000],
  'chat.refused.too_long': [MOST_CHARACTERS],
  'inbox.problem.too_many_questions': [MOST_ASKED_BACK],
  'memories.waits.refused.full': [MOST_ENTRIES],
  'memoryCalls.refused.full': [MOST_ENTRIES],
  'memoryCalls.refused.too_long': [MOST_TEXT],
  'memoryCalls.refused.too_many': [MOST_WAITING],
  'programs.refused.too_many': [MOST_WEBHOOKS],
  'runs.ask.tooMany': [MOST_QUESTIONS_OF_A_DAY],
  'runs.tags.tooMany': [MOST_TAGS],
  'runs.views.tooMany': [MOST_VIEWS],
  'secrets.refused.tooManyKept': [MOST_KEPT_KEYS],
  'sending.problem.tooLarge.link': [MOST_OF_A_LINK / GB],
  'sending.problem.tooMany': [MOST_UNUSED.files, MOST_UNUSED.bytes / GB],
  'sheet.why.too_long': [SHEET_LIMITS.cell],
  'sheet.why.too_many': [SHEET_LIMITS.byHand],
}

test.each(['en', 'de'])('each sentence about a limit names it (%s)', (language) => {
  const texts = JSON.parse(readFileSync(new URL(`../../../agent-console/src/i18n/locales/${language}.json`, import.meta.url), 'utf8')) as Record<string, string>
  const numbers = new Intl.NumberFormat(language)
  for (const [key, limits] of Object.entries(LIMITS)) for (const limit of limits) expect(`${key}: ${texts[key]}`).toMatch(new RegExp(`(?<![\\d.,])${numbers.format(limit).replaceAll('.', '\\.')}(?![\\d]|[.,]\\d)`))
})
