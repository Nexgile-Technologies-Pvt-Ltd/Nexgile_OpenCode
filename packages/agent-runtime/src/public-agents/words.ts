/** The email with the code for a visitor (#2177), in the design of the organisation where there is one. It says nothing of what they have asked for. */
import type { PublicLanguage } from '@nexgile/agent-spec/public-agents'
import { wordsToDesign } from '@nexgile/agent-spec/mail-designs'
import { firstWords, testSentence } from '../for-tests/index.ts'
import type { DesignInUse } from '../mail-designs/index.ts'
import { inDesign } from '../people/mail/in-design.ts'
import type { Mail } from '../people/mail/mailer.ts'
import { written } from '../people/outside/words.ts'

const WORDS: Record<PublicLanguage, { subject(name: string): string; text(code: string, minutes: number): string; notYou: string; program: string }> = {
  en: {
    subject: (name) => `Your code for “${name}”`,
    text: (code, minutes) => `Your code is ${code}. Type it into the window in which you talk with us. It is good for ${minutes} minutes, and only the newest one opens anything.`,
    notYou: 'You do not talk with us at the moment? Then somebody else has named something that belongs to you. Without this code they see nothing of it. Give it to nobody.',
    program: 'A program has written this email. Nobody reads an answer to it.',
  },
  de: {
    subject: (name) => `Ihr Code für „${name}“`,
    text: (code, minutes) => `Ihr Code ist ${code}. Tippen Sie ihn in das Fenster, in dem Sie mit uns schreiben. Er gilt ${minutes} Minuten, und nur der neueste öffnet etwas.`,
    notYou: 'Sie schreiben gerade nicht mit uns? Dann hat jemand anderes etwas genannt, das Ihnen gehört. Ohne diesen Code sieht er nichts davon. Geben Sie ihn niemandem.',
    program: 'Ein Programm hat diese E-Mail geschrieben. Eine Antwort darauf liest niemand.',
  },
}

export function codeForVisitor({ language, code, minutes, name, id, isForTests }: { language: PublicLanguage; code: string; minutes: number; name: string; id: string; /** The area of the agent is there for tests. */ isForTests?: boolean }, used: DesignInUse | null): Omit<Mail, 'to'> {
  const say = WORDS[language]
  const test = testSentence(isForTests, language, 'outside')
  const [subject, words] = [firstWords(isForTests, say.subject(name)), say.text(`${code.slice(0, 3)} ${code.slice(3)}`, minutes)]
  const plain = written(language, subject, [...test.map((text) => ({ text })), { text: words, is: 'code' }, { text: say.notYou, is: 'small' }, { text: say.program, is: 'small' }])
  const design = used && inDesign(used, wordsToDesign({ language, subject, paragraphs: [...test, words, say.notYou], asks: null, who: name }, used.front), plain.text, id)
  return { id, ...plain, ...design }
}
