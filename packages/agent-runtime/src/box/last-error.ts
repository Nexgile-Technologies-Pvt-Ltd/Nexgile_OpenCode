/**
 * What the log says of a program that stood open in a box, such as a browser or a shell, and wrote errors: the kind of the last one, the line of
 * the program that it came from, and how much was written. Never the words: such a program has pages and documents open, and its errors quote them.
 */
export function lastError(errors: string): { error: string; characters: number; at?: string } {
  const from = errors.lastIndexOf('Traceback (most recent call last):')
  const [, ...lines] = from < 0 ? [] : errors.slice(from).split('\n')
  const kind = /^([A-Za-z_][\w.]{0,60})(?::|\s*$)/.exec(lines.find((line) => /^\S/.test(line)) ?? '')?.[1]
  const place = lines.flatMap((line) => /^\s+File "(?:.*[/\\])?([\w.-]{1,60})", line (\d{1,7})\b/.exec(line)?.slice(1).join(':') ?? []).at(-1)
  return { error: kind ?? 'unknown', characters: errors.length, ...(place !== undefined && { at: place }) }
}
