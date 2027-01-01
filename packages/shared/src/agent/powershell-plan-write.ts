/**
 * A plan that is written from PowerShell: `@('# Plan', '- step') | Out-File -FilePath 'C:\…\plans\a.md' -Encoding utf8`.
 *
 * The Plan level lets a line write into the folder of the plans. What else stands on that line must do nothing, so only one form is
 * read here, word by word: texts without anything that PowerShell works out, and the one cmdlet that puts them into the file. The same
 * words must be as harmless to the other shells of Windows, because the line may be run by Git Bash, or by it on the way to
 * `powershell.exe -Command "…"`.
 */

/** A text in quotes, without variables, commands and escapes. PowerShell takes typographic quotes for plain ones, so they end a text too. */
const TEXT = String.raw`(?:'(?:[^'‘’‚‛]|'')*'|"[^"$\x60\\“”„]*")`;
const TEXTS = String.raw`(?:@\(\s*${TEXT}(?:\s*,\s*${TEXT})*\s*\)|${TEXT})`;
const PATH = String.raw`(?:'([^'‘’‚‛*?\[\]]+)'|"([^"$\x60“”„*?\[\]]*[^"$\x60“”„*?\[\]\\])")`;
const OPTIONS = String.raw`(?:\s+-(?:Encoding\s+[\w-]+|Force|NoNewline|Append))*`;
/** The texts go into the file through the pipe, or behind `-Value` */
const PIPED = new RegExp(String.raw`^(${TEXTS})\s*\|\s*(?:Out-File|Set-Content|Add-Content)(?:\s+-(?:FilePath|Path|LiteralPath))?\s+${PATH}${OPTIONS}$`, 'i');
const VALUE = new RegExp(String.raw`^(?:Set-Content|Add-Content)\s+-(?:Path|LiteralPath)\s+${PATH}\s+-Value\s+${TEXTS}${OPTIONS}$`, 'i');
/** `powershell.exe -NoProfile -Command "…"` */
const WRAPPED = /^(?:"[A-Za-z]:\\[\w\\. ()-]*\\(?:powershell|pwsh)\.exe"|(?:powershell|pwsh)(?:\.exe)?)((?:\s+-(?:NoProfile|NonInteractive|NoLogo))*)\s+-Command\s+"([\s\S]*)"$/i;

/** The file that the line writes when it does nothing else, or null. */
export function plainPowerShellWriteTarget(command: string): string | null {
  const line = command.trim();
  const wrapped = WRAPPED.exec(line);
  const inner = wrapped ? textInWrapper(wrapped[2]!) : line;
  if (inner === null) return null;
  const piped = PIPED.exec(inner);
  // Git Bash starts a program of the name that stands first: a text that could be one is no plan
  if (piped && !wrapped && !piped[1]!.startsWith('@') && (!/\s/.test(piped[1]!) || /[\\/]/.test(piped[1]!))) return null;
  const [, single, double] = piped ? [null, piped[2], piped[3]] : VALUE.exec(inner) ?? [];
  const path = single?.replaceAll("''", "'") ?? double;
  return path?.replace(/(?!^)\\{2,}/g, '\\') ?? null;
}

/**
 * What PowerShell gets of `-Command "…"`, or null where the shell around it works something out, or ends the quotes sooner than it looks.
 * Only the path may stand in quotes of its own, escaped or (as some models write it) not.
 */
function textInWrapper(text: string): string | null {
  if (/[$\x60%]/.test(text)) return null;
  const quotes = text.match(/\\?"/g) ?? [];
  if (quotes.length !== 0 && (quotes.length !== 2 || quotes[0] !== quotes[1])) return null;
  const path = /\\?"([^"]*?)\\?"/.exec(text)?.[1];
  return path === undefined || /^[\w:\\/.~-]+$/.test(path) || (quotes[0] === '\\"' && /^[\w:\\/.~ -]+$/.test(path)) ? text.replaceAll('\\"', '"') : null;
}
