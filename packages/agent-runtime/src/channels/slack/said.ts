/** What a person has written in Slack, as it stands before them. The tools for Slack read it in the same way. */
import { fromSlack } from '@nexgile/agent-connectors/messages'

/** `<@U123>` or `<@U123|mia>` */
const PERSON = /<@([UW][A-Z0-9]+)(?:\|([^>]*))?>/g

/** Whom a text names, without the bot itself. */
export const namedPeople = (text: string, bot: string): string[] => [...new Set([...text.matchAll(PERSON)].map(([, id]) => id!))].filter((id) => id !== bot)

/** `names`: of the people whom it names. The bot's own name goes, wherever it stands. */
export const saidOf = (text: string, bot: string, names: ReadonlyMap<string, string>): string => fromSlack(text, names, bot)
