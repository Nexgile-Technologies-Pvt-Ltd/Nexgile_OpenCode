/**
 * Which lines of PowerShell only read. The line is read from the tree of PowerShell's own parser (powershell-parser.ps1), and only what is
 * known here passes: each command is held against the read-only list as in bash, each value may read but start nothing, and every kind of
 * node that has no rule is refused. A tree that was cut off because it is too deep has nodes that are missing, and is refused too.
 */
import { getCommandRefusal, matchesWholeNames } from './bash-validator.ts';
import type { CompiledBashPattern } from './mode-types.ts';
import { getElsewhereReason } from './read-only-arguments.ts';
import type { PowerShellValidationReason } from './powershell-validator.ts';

/** A node as the parser script gives it: the type, its text, and by type what belongs to it */
export interface PowerShellNode {
  Type?: string;
  Text?: string;
  [part: string]: unknown;
}
type Reason = PowerShellValidationReason | null;

/** Cmdlets that write or run something, also where somebody put them on the read-only list */
const DANGEROUS_CMDLETS = new Set([
  'out-file', 'set-content', 'add-content', 'new-item', 'copy-item', 'move-item', 'remove-item', 'rename-item', 'clear-content',
  'invoke-expression', 'iex', 'invoke-command', 'icm', 'start-process', 'start', 'saps', 'invoke-item', 'ii',
  'invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm', 'set-itemproperty', 'new-itemproperty', 'remove-itemproperty',
  'stop-process', 'kill', 'stop-service', 'start-service', 'restart-service', 'set-service',
  'del', 'rd', 'rm', 'rmdir', 'erase', 'ri', 'mi', 'ni', 'sp',
]);

const CMDLET = /^(?:Get|Test|Resolve|Split|Join|Measure|Compare|Select|Sort|Group|Where|ForEach|Format|ConvertTo|ConvertFrom|Find|Out|Write|Set|New|Remove|Add|Clear|Invoke|Start|Stop|Show|Read|Import|Export)-[A-Za-z]+$/i;
/** Names for a cmdlet, or for a program without an option that does more than read: their arguments may be values that are worked out */
const READS_ANY_VALUE = /^(?:gci|gc|gps|gsv|gcm|dir|ls|cat|type|cd|pwd|echo)$/i;
/** Parameters of every cmdlet that set a variable, which the commands behind it read (`$PSDefaultParameterValues`). PowerShell takes them cut short. */
const SETS_A_VARIABLE = /^-(?:o(?:v|utv\w*)|e(?:v|rrorv\w*)|w(?:v|arningv\w*)|i(?:v|nformationv\w*)|p(?:v|ipelinev\w*))(?::|$)/i;

/** Programs that are no batch file on Windows. cmd reads `&`, `|` and the like out of the arguments of the others once more. */
const PROGRAMS = /^(?:git|gh|rg|grep|find|[gmn]?awk|sed|jq|yq|sort|uniq|wc|cut|tr|head|tail|fd|bat|docker|kubectl|go|cargo|python3?|node|bun)(?:\.exe)?$/i;

const VALUE_TYPES = /^(?:system\.)?(?:string|char|byte|s?byte|u?int(?:16|32|64)?|u?long|double|single|float|decimal|bool(?:ean)?|datetime|timespan|version|guid|uri|regex|array|object|hashtable|pscustomobject|ordered|xml)(?:\[\])?$/i;

/** Methods of a value that only give another value. `Replace` is not among them: of a file it writes. */
const READING_METHODS = new Set([
  'tostring', 'substring', 'split', 'trim', 'trimstart', 'trimend', 'toupper', 'tolower', 'toupperinvariant', 'tolowerinvariant', 'contains', 'startswith', 'endswith', 'indexof', 'lastindexof',
  'padleft', 'padright', 'equals', 'compareto', 'adddays', 'addhours', 'addminutes', 'addseconds', 'addmonths', 'addyears', 'touniversaltime', 'tolocaltime', 'toshortdatestring', 'tolongdatestring',
  'containskey', 'containsvalue', 'getenumerator', 'tochararray', 'gettype',
]);
/** Properties that hold a text, whose `Replace` gives another one */
const TEXTS = new Set(['name', 'fullname', 'basename', 'extension', 'directoryname', 'line', 'path', 'message', 'source', 'version']);
/** Static methods that only read or count, by type */
const READING_STATICS: Record<string, RegExp | undefined> = {
  math: /./, convert: /^(?:to|frombase64string)/, string: /^(?:join|format|concat|compare|isnullorempty|isnullorwhitespace)$/, datetime: /^(?:parse|parseexact|daysinmonth|isleapyear|fromfiletime)$/,
  int: /^parse$/, int32: /^parse$/, int64: /^parse$/, long: /^parse$/, double: /^parse$/, guid: /^(?:newguid|parse)$/, version: /^parse$/, timespan: /^from/,
  regex: /^(?:match|matches|ismatch|replace|split|escape|unescape)$/, 'io.path': /^(?:combine|getfilename|getfilenamewithoutextension|getextension|getdirectoryname|getfullpath|getpathroot|ispathrooted|changeextension|gettemppath|getrelativepath)$/,
  'io.file': /^(?:exists|readalltext|readalllines|readallbytes|readlines|getlastwritetime|getlastwritetimeutc|getcreationtime|getcreationtimeutc|getattributes)$/,
  'io.directory': /^(?:exists|getfiles|getdirectories|getfilesystementries|enumeratefiles|enumeratedirectories|getcurrentdirectory|getlogicaldrives)$/,
  environment: /^getenvironmentvariables?$/,
};
/** What `ForEach-Object Name` may name: with a method there, it calls it */
const READING_MEMBERS = /^-?(?:MemberName|ToString|ToUpper|ToLower|Trim|Name|FullName|BaseName|Extension|DirectoryName|Length|Count|Path|Line|LineNumber|Filename|Value|Key|Id|ProcessName|LastWriteTime|CreationTime|Source|Version)$/i;

const READING_OPERATORS = new Set(['Exclaim', 'Not', 'Minus', 'Plus', 'Comma', 'Join', 'Csplit', 'Isplit', 'Bnot']);

const list = (part: unknown): PowerShellNode[] => (Array.isArray(part) ? part : part === undefined || part === null ? [] : [part]) as PowerShellNode[];
const text = (node: PowerShellNode | undefined): string => String(node?.Text ?? '');
const child = (node: PowerShellNode, name: string) => node[name] as PowerShellNode | undefined;
function firstOf(nodes: PowerShellNode[], judge: (node: PowerShellNode | undefined) => Reason): Reason {
  for (const node of nodes) {
    const reason = judge(node);
    if (reason) return reason;
  }
  return null;
}
const unknown = (node: PowerShellNode | undefined): Reason => ({
  type: 'parse_error',
  error: node?.Type
    ? `Unsupported PowerShell construct "${node.Type.replace(/Ast$/, '')}" (found: ${text(node).slice(0, 200)}). Only commands, pipelines, "if" and values are supported in Plan mode`
    : 'This PowerShell line is nested too deeply to be read for certain',
});

/** Why this line does more than read, or null. */
export function getPowerShellRefusal(node: PowerShellNode | undefined, patterns: readonly CompiledBashPattern[], results: { command: string; allowed: boolean; reason?: string }[] = []): Reason {
  const redirects = (owner: PowerShellNode): Reason => firstOf(list(owner.Redirections), redirect => {
    if (redirect?.Type === 'MergingRedirectionAst') return null;
    const target = text(child(redirect ?? {}, 'Location')) || 'unknown';
    return redirect?.Type === 'FileRedirectionAst' && target.toLowerCase() === '$null'
      ? null
      : { type: 'redirect', target, explanation: `File redirection to "${target}" writes to filesystem` };
  });

  const statement = (one: PowerShellNode | undefined): Reason => {
    switch (one?.Type) {
      case 'ScriptBlockAst':
        // `param(…)`, `using`, `dynamicparam`, `clean` and attributes run something too
        return one.Other ? unknown(one) : firstOf(['BeginBlock', 'ProcessBlock', 'EndBlock'].filter(name => one[name] !== undefined).map(name => child(one, name)!), statement);
      case 'NamedBlockAst':
      case 'StatementBlockAst':
        return one.Traps ? unknown(one) : firstOf(list(one.Statements), statement);
      case 'PipelineChainAst':
        return background(one) ?? statement(child(one, 'Left')) ?? statement(child(one, 'Right'));
      case 'PipelineAst':
        return background(one) ?? firstOf(list(one.PipelineElements), element);
      case 'IfStatementAst':
        return firstOf(list(one.Clauses), clause => statement(child(clause!, 'Condition')) ?? statement(child(clause!, 'Body')))
          ?? (one.ElseClause === undefined ? null : statement(child(one, 'ElseClause')));
      case 'AssignmentStatementAst':
        return { type: 'assignment', explanation: 'Variable assignment could modify state' };
      default:
        return unknown(one);
    }
  };
  const background = (one: PowerShellNode): Reason => one.Background
    ? { type: 'background_execution', explanation: 'Background execution (&) could hide malicious activity' }
    : null;
  const element = (one: PowerShellNode | undefined): Reason => {
    if (one?.Type === 'CommandExpressionAst') return redirects(one) ?? value(child(one, 'Expression'));
    return one?.Type === 'CommandAst' ? command(one) : unknown(one);
  };

  const command = (one: PowerShellNode): Reason => {
    if (one.InvocationOperator === 'Dot') return { type: 'dot_sourcing', explanation: 'Dot-sourcing (.) executes scripts in current scope' };
    if (one.InvocationOperator === 'Ampersand') return { type: 'script_block', explanation: 'Call operator (&) executes commands/scripts' };
    const redirected = redirects(one);
    if (redirected) return redirected;

    const [first, ...elements] = list(one.CommandElements);
    const name = first?.Type === 'StringConstantExpressionAst' ? String(first.Value) : '';
    const parts = [name, ...elements.map(wordOf)];
    const line = parts.join(' ');
    const refuse = (explanation: string): Reason => {
      results.push({ command: line, allowed: false, reason: explanation });
      return { type: 'unsafe_command', command: line, explanation };
    };
    if (!/^[A-Za-z][\w.-]*$/.test(name)) return refuse(`"${text(first)}" is no name of a command that is known here`);
    if (DANGEROUS_CMDLETS.has(name.toLowerCase())) return refuse(`Cmdlet "${name}" can modify system state`);
    const setting = elements.find(part => part.Type === 'CommandParameterAst' && SETS_A_VARIABLE.test(text(part)));
    if (setting) return refuse(`${text(setting)} sets a variable that what follows may read`);

    if (CMDLET.test(name) || READS_ANY_VALUE.test(name)) {
      const inside = firstOf(elements, part => part?.Type === 'CommandParameterAst' ? (part.Argument === undefined ? null : value(child(part, 'Argument'))) : value(part));
      if (inside) return inside;
      if (/^ForEach-Object$/i.test(name)) {
        const member = elements.find(part => !(part.Type === 'ConstantExpressionAst' || READING_MEMBERS.test(wordOf(part))));
        if (member) return refuse(`ForEach-Object ${text(member)} may call a method of what comes in`);
      }
      const bootstrap = /^(?:Find|Get)-(?:Package|Module|InstalledModule)$/i.test(name) && elements.find(part => /^-Force/i.test(text(part)));
      if (bootstrap) return refuse(`${name} ${text(bootstrap)} installs what it needs`);
      // PowerShell knows no case in the names of its commands
      if (!patterns.some(({ regex, source, named }) => matchesWholeNames(regex.flags.includes('i') ? regex : ignoringCase(regex, source), line) && !getElsewhereReason(parts, named))) {
        return refuse('Command is not in the read-only allowlist');
      }
    } else {
      const unread = elements.find((part, index) => !isPlainWord(part, parts[index + 1]!, name));
      if (unread) return refuse(`${name} would get ${text(unread).slice(0, 200)}, and PowerShell may pass that on in another way than it looks`);
      const refusal = getCommandRefusal(parts, patterns);
      if (refusal) return refuse(refusal);
    }
    results.push({ command: line, allowed: true });
    return null;
  };

  const value = (one: PowerShellNode | undefined): Reason => {
    switch (one?.Type) {
      case 'StringConstantExpressionAst':
      case 'ConstantExpressionAst':
        return null;
      case 'VariableExpressionAst':
        return one.Splatted ? unknown(one) : null;
      case 'ExpandableStringExpressionAst':
        return firstOf(list(one.NestedExpressions), value);
      case 'ArrayLiteralAst':
        return firstOf(list(one.Elements), value);
      case 'ArrayExpressionAst':
        return statement(child(one, 'SubExpression'));
      case 'ParenExpressionAst':
        return statement(child(one, 'Pipeline'));
      case 'HashtableAst':
        return firstOf(list(one.KeyValuePairs), pair => value(child(pair!, 'Key')) ?? statement(child(pair!, 'Value')));
      case 'IndexExpressionAst':
        return value(child(one, 'Target')) ?? value(child(one, 'Index'));
      case 'UnaryExpressionAst':
        return READING_OPERATORS.has(String(one.TokenKind)) ? value(child(one, 'Child')) : { type: 'assignment', explanation: `"${text(one)}" changes a variable` };
      case 'BinaryExpressionAst': {
        const right = child(one, 'Right');
        // `'out' -as [IO.StreamWriter]` makes the file
        if (right?.Type === 'TypeExpressionAst') return String(one.Operator) === 'Is' || VALUE_TYPES.test(String(right.TypeName)) ? value(child(one, 'Left')) : unknown(right);
        return String(one.Operator) === 'As' ? unknown(one) : value(child(one, 'Left')) ?? value(right);
      }
      case 'ConvertExpressionAst':
        return VALUE_TYPES.test(String(one.TypeName)) ? value(child(one, 'Child')) : unknown(one);
      case 'MemberExpressionAst': {
        const target = child(one, 'Expression');
        return (target?.Type === 'TypeExpressionAst' ? null : value(target)) ?? value(child(one, 'Member'));
      }
      case 'InvokeMemberExpressionAst':
        return method(one);
      case 'SubExpressionAst':
        return { type: 'subexpression', explanation: `$(...) subexpression executes embedded commands (found: ${text(one)})` };
      case 'ScriptBlockExpressionAst':
        return { type: 'script_block', explanation: `Script block { } can execute arbitrary code (found: ${text(one)})` };
      default:
        return unknown(one);
    }
  };

  const method = (one: PowerShellNode): Reason => {
    const target = child(one, 'Expression');
    const member = child(one, 'Member');
    const name = member?.Type === 'StringConstantExpressionAst' ? String(member.Value).toLowerCase() : '';
    const reads = one.Static
      ? target?.Type === 'TypeExpressionAst' && !!READING_STATICS[String(target.TypeName).toLowerCase().replace(/^system\./, '')]?.test(name)
      : READING_METHODS.has(name) || (name === 'replace' && isText(target));
    if (!reads || one.Other) return { type: 'invoke_expression', explanation: `Method invocation could execute code (found: ${text(one)})` };
    return (one.Static ? null : value(target)) ?? firstOf(list(one.Arguments), value);
  };

  return statement(node);
}

/** A value that is a text for certain, so that its `Replace` writes no file */
function isText(node: PowerShellNode | undefined): boolean {
  switch (node?.Type) {
    case 'StringConstantExpressionAst':
    case 'ExpandableStringExpressionAst':
      return true;
    case 'MemberExpressionAst':
      return TEXTS.has(String(child(node, 'Member')?.Value).toLowerCase());
    case 'InvokeMemberExpressionAst':
      return /^(?:tostring|substring|trim|trimstart|trimend|toupper|tolower|replace)$/i.test(String(child(node, 'Member')?.Value));
    default:
      return false;
  }
}

/** What a command gets for this word, as far as it is known before the line runs */
function wordOf(node: PowerShellNode): string {
  const known = node.Type === 'StringConstantExpressionAst' || (node.Type === 'ExpandableStringExpressionAst' && list(node.NestedExpressions).length === 0);
  return known ? String(node.Value) : text(node);
}

/**
 * Whether a program gets exactly this word. PowerShell works variables and brackets out first, makes several words of an array, and Windows
 * PowerShell passes a word with `"`, an empty one, or one with a space and a `\` at its end so that the program reads other words.
 */
function isPlainWord(node: PowerShellNode, word: string, program: string): boolean {
  if (node.Type === 'CommandParameterAst') return /^-[^\s"'`$(){}@,&|<>^]*$/.test(text(node));
  return (node.Type === 'StringConstantExpressionAst' || node.Type === 'ConstantExpressionAst' || (node.Type === 'ExpandableStringExpressionAst' && list(node.NestedExpressions).length === 0))
    && word !== '' && word !== '--%' && !word.includes('"') && !/\s[\s\S]*\\$/.test(word) && (PROGRAMS.test(program) || !/[&|<>^%\r\n]/.test(word));
}

const withoutCase = new WeakMap<RegExp, RegExp>();
function ignoringCase(regex: RegExp, source: string): RegExp {
  let made = withoutCase.get(regex);
  if (!made) withoutCase.set(regex, made = new RegExp(source, `${regex.flags}i`));
  return made;
}
