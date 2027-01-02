/**
 * The files into which a command puts a text that stands in the command itself: `cat > page.html <<'EOF'`, `tee page.html <<EOF`. For the model that is another `write`, and some models take
 * it when `write` said no. What a program writes (`bun test > log.txt`), what is added at the end (`>>`), and a path that only the shell can work out are not in it.
 */
import { expandPath } from '../../../shared/src/utils/paths.ts';

const WORD = String.raw`(?:"([^"$\`\\]+)"|'([^']+)'|([^\s;|&<>"'$\`\\(){}*?]+))`;
const ENDS_WITH = /(?<!<)<<(?!<)-?\s*(?:"([^"]+)"|'([^']+)'|\\?([^\s;|&<>"'()]+))/g;
const FOLDER = new RegExp(String.raw`^cd\s+${WORD}$`);
const INTO = new RegExp(String.raw`(?<![\d&>])>(?![>&])\s*${WORD}`);
const TEE = new RegExp(String.raw`^(?:cat\b[^|]*\|\s*)?tee\s+(?!-)${WORD}`);

const wordOf = (match: RegExpExecArray | null): string | null => match?.slice(1).find(Boolean) ?? null;

export function writtenTexts(command: string, cwd: string): string[] {
  const files: string[] = [];
  const ends: string[] = [];
  /** Null: nobody knows from here on. */
  let folder: string | null = cwd;
  for (const line of command.split('\n')) {
    if (ends.length > 0) {
      if (line.trim() === ends[0]) ends.shift();
      continue;
    }
    for (const part of line.replace('>|', '>').split(/&&|\|\||;/).map((one) => one.trim().replace(/^(?:[({]|then|do|else)\s+/, ''))) {
      if (/^(?:cd|pushd|popd)\b/.test(part)) {
        const to = wordOf(FOLDER.exec(part));
        folder = to && folder && to !== '-' ? expandPath(to, folder) : null;
      }
      const found = [...part.matchAll(ENDS_WITH)];
      if (found.length === 0) continue;
      ends.push(...found.map((one) => one.slice(1).find(Boolean)!));
      const file = wordOf(TEE.exec(part) ?? (/^cat\b[^|]*$/.test(part) ? INTO.exec(part) : null));
      if (file && (folder || /^[/~]/.test(file))) files.push(expandPath(file, folder ?? cwd));
    }
  }
  return files;
}
