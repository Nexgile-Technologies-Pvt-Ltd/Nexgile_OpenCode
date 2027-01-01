import { written } from '@nexgile/agent-spec/signs'

/**
 * What a command prints, for a terminal. The name of a table, a sentence of a document or the words of a service can hold signs that colour or delete a
 * line, move the cursor or turn the direction of writing. They are written out as `\u001b`: in an object of JSON, which some commands print, that is the same text.
 */
export const onTerminal = (text: string): string => written(text, (sign) => Array.from({ length: sign.length }, (_, at) => `\\u${sign.charCodeAt(at).toString(16).padStart(4, '0')}`).join(''))
