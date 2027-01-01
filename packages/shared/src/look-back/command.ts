/**
 * What a shell command spends its time on (WIS-6): agents often read and write files with one command of several parts, `cat a.ts; echo ---; ls test` or
 * `cat > a.ts <<'EOF' … EOF`, so its first word alone says little.
 */

export interface CommandWork {
  does: 'read' | 'write' | 'run'
  /** It changed files of the work, also when it ran something afterwards. */
  isEdit: boolean
}

const MOST_CHARS = 20_000
/** What only looks. `sed` and `awk` too: with `-i` they stand under WRITES. */
const LOOKS = /^(?:cat|bat|less|more|head|tail|grep|egrep|fgrep|rg|ag|ls|ll|find|fd|tree|sed|awk|sort|uniq|cut|tr|nl|column|wc|file|stat|diff|cmp|du|df|pwd|which|type|whereis|realpath|readlink|basename|dirname|date|uname|whoami|env|printenv|md5sum|sha\d*sum|xxd|hexdump|strings|jq|yq|git\s+(?:log|show|diff|status|blame|grep|ls-files|branch|remote|rev-parse|rev-list|describe|shortlog|cat-file)|gh\s+\w+\s+(?:view|list|diff|status)|\S+\s+(?:--version|-v|-V|--help))(?=\s|$)/
const WRITES = /^(?:tee|cp|mv|rm|mkdir|rmdir|touch|ln|chmod|truncate|install|patch|git\s+(?:apply|mv|rm|restore)|(?:sed|perl|awk|gawk)\s+(?:-\S+\s+)*(?:-[a-z]*i|--in-place|-i\s*inplace)\S*)(?=\s|$)/
/** What takes no time and says nothing: moving about, printing a line between two files, the words of a loop. */
const NOTHING = /^(?:$|(?:cd|pushd|popd|echo|printf|true|false|:|export|set|unset|source|\.|for|case|done|fi|esac|exit|test|\[\[?|\]\]?|[)}])(?=\s|$|[;)]))/
/** What stands before the command that it is about. */
const BEFORE = /^(?:(?:[A-Za-z_]\w*=(?:_|[^\s;|&]*)|do|then|else|elif|if|while|until|!|time|nice|nohup|sudo|command|env(?= [A-Za-z_]\w*=)|timeout(?: -\S+)* [\d.]+[smh]?|xargs(?: -\S+(?: \d+)?)*)(?=\s|$)|[({])\s*/
/** To a file of the work: not away, not to a file for a moment. */
const INTO_A_FILE = /(?:^|[^<>=-])>{1,2}\|?\s*(?!\/dev\/|\/tmp\/|&|\S*\.log\b)[^\s>&]/
const SCRIPT_WRITES = /\.write(?:_text|_bytes|lines)?\(|\bwriteFile(?:Sync)?\(|\bBun\.write\(|\bfs\.(?:rename|rm|unlink|cp)\w*\(/
const SCRIPT = /^(?:python[\d.]*|node|bun|deno|ruby|perl)\s+(?:\S+\s+)*?(?:-|-c|-e|--eval|-p|eval)(?=\s|$)/

/** The parts of a command, each from the word that says what it does; what stands in quotes and in here-documents is `_`. */
function partsOf(command: string): string[] {
  return command.slice(0, MOST_CHARS).replace(/\\\n/g, ' ')
    .replace(/<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:[^\n]*\n)*?[ \t]*\2(?=\n|$)/g, '$3')
    .replace(/<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n[^]*$/, '$3')
    .replace(/'[^']*'|"(?:[^"\\]|\\[^])*"/g, '_')
    .replace(/&>>?/g, '>').replace(/\d?>&\d?-?/g, '').replace(/\d>/g, '>')
    .split(/&&|\|\||[;|&\n]/)
    .map(part => {
      let text = part.replace(/\s+/g, ' ').trim()
      for (let before = ''; before !== text; ) [before, text] = [text, text.replace(BEFORE, '')]
      return text
    })
}

export function commandWork(command: string): CommandWork {
  let [runs, writes, looks, isEdit] = [false, false, false, false]
  for (const part of partsOf(command)) {
    if (WRITES.test(part)) writes = true
    else if (LOOKS.test(part) || NOTHING.test(part)) {
      if (INTO_A_FILE.test(part)) writes = true
      else if (!NOTHING.test(part)) looks = true
    } else if (SCRIPT.test(part) && SCRIPT_WRITES.test(command)) writes = true
    else {
      runs = true
      if (/ --(?:write|fix)(?=[ =]|$)/.test(part)) isEdit = true
    }
  }
  return { does: runs ? 'run' : writes ? 'write' : looks ? 'read' : 'run', isEdit: isEdit || writes }
}
