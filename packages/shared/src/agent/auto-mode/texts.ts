/**
 * A here document: `<<EOF`, `<<-'EOF'`, up to the line that has only its word. What stands behind the word on the first line stays. What nobody
 * closed goes on to the end, here and for quotes: so no sign is looked at twice, however long the line is.
 */
const HERE_DOCUMENT = /<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n(?:[^\n]*\n)*?(?:[ \t]*\2(?=\n|$)|[^\n]*$)/g;
const QUOTED = /'[^']*(?:'|$)|"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)/g;

/** A program that runs the text it is handed: a shell with `-c` or with nothing to run but its input, `eval`, `ssh`, `su -c`. */
const RUNS_ITS_TEXT = /(?:^|[\s;&|(`])(?:[^\s;&|(`]*\/)?(?:(?:ba|z|da|k|fi)?sh(?:\s+-[\w-]*)*?(?:\s+-\w*c\b|\s*(?:$|[;&|<\n]))|(?:pwsh|powershell|cmd)(?:\.exe)?\s|eval\s|ssh\s|su\s)/m;

/**
 * A command line without its texts, what stands in quotes and the lines that it hands to a program (`<<'EOF'`), or `null` where a shell on the
 * line runs them. It serves for telling an agent to say a thing another way, never for deciding that a command may run: many other programs
 * can run a text, and so does a `$(…)` in double quotes.
 */
export function withoutTexts(command: string): string | null {
  const line = command.replace(HERE_DOCUMENT, (_all, _quote, _word, rest: string) => ` << ${rest}`);
  return RUNS_ITS_TEXT.test(line.replace(QUOTED, "'text'")) ? null : line.replace(QUOTED, "'text'").replaceAll(' << ', ' ');
}
