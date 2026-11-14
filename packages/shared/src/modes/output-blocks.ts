/**
 * Doc Gen's output rule, checked by the app: "Never put an output block (terminal output, JSON, a
 * listing) into a file unless a command in this task printed exactly that". Models wrote example
 * output anyway (a README's "`todo list` prints:" block no command had run, in an order that did
 * not match the code), so when such a turn ends the app looks at the documents it wrote and sends
 * the agent one note listing the output blocks no command printed.
 *
 * Only blocks fenced as output count (`text`, `console`, `output`…): a code sample, a diagram or a
 * directory tree drawn for the reader is not output.
 */
import type { ModeConfig } from './types.ts';

/** Fence languages that mark a block as output */
const OUTPUT_LANGUAGES = new Set(['text', 'txt', 'console', 'output', 'plaintext', 'plain', 'terminal', 'log', 'shell-session', 'sh-session']);

/** Document files the check reads */
export const DOCUMENT_FILE = /\.(md|mdx|markdown|txt|rst|adoc)$/i;

export interface OutputBlock {
  file: string;
  /** 1-based line of the opening fence */
  line: number;
  language: string;
  content: string;
}

/** Whether a mode carries the output rule (Doc Gen; read from its text, so a copy keeps it) */
export function modeForbidsUnprintedOutput(mode: Pick<ModeConfig, 'roleDefinition' | 'customInstructions'>): boolean {
  return /never put an output block/i.test(`${mode.roleDefinition}\n${mode.customInstructions ?? ''}`);
}

/** Fence languages of a command a reader types */
const COMMAND_LANGUAGES = new Set(['bash', 'sh', 'shell', 'zsh', 'powershell', 'pwsh', 'ps1', 'ps', 'cmd', 'bat', 'batch', 'fish']);

/** A line that introduces output: "`todo list` prints:", "The output is:", "You should see:" */
const INTRODUCES_OUTPUT = /\b(prints?|printed|outputs?|shows?|displays?|returns?|writes out|you(?:'ll| will| should) see|result(?:s| is)?)\b[^.]*:\s*$/i;

/**
 * The output blocks of a Markdown text: blocks fenced as output (`text`, `console`…), and bare
 * blocks (no language) that a line ending in "prints:" introduces or that follow a command block
 * straight away. A bare block after a heading or other prose (a file tree, a layout) is not output.
 */
export function outputBlocksIn(file: string, text: string): OutputBlock[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: OutputBlock[] = [];
  let previousLine = '';
  let afterCommandBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)/.exec(lines[i]!);
    if (!open) {
      if (lines[i]!.trim()) {
        previousLine = lines[i]!;
        afterCommandBlock = false;
      }
      continue;
    }
    const fence = open[1]!;
    const language = open[2]!.toLowerCase();
    const body: string[] = [];
    let j = i + 1;
    while (j < lines.length && !new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`).test(lines[j]!)) {
      body.push(lines[j]!);
      j++;
    }
    const output = OUTPUT_LANGUAGES.has(language)
      || (language === '' && (afterCommandBlock || INTRODUCES_OUTPUT.test(previousLine)));
    if (output) blocks.push({ file, line: i + 1, language, content: body.join('\n') });
    afterCommandBlock = COMMAND_LANGUAGES.has(language);
    previousLine = '';
    i = j;
  }
  return blocks;
}

function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n').split('\n').map(line => line.trimEnd()).join('\n').trim();
}

/**
 * The output blocks of `files` whose text no command of the task printed (`printed`: their outputs).
 * `before` is a file's content before the task first changed it: blocks it already had are not the
 * task's (an Examples section added under a Usage block an earlier chat verified).
 */
export function unprintedOutputBlocks(
  files: ReadonlyArray<{ path: string; content: string; before?: string | null }>,
  printed: readonly string[],
): OutputBlock[] {
  const seen = printed.map(normalize).join('\n\n');
  return files
    .flatMap(file => {
      const earlier = new Set(file.before ? outputBlocksIn(file.path, file.before).map(block => normalize(block.content)) : []);
      return outputBlocksIn(file.path, file.content).filter(block => !earlier.has(normalize(block.content)));
    })
    .filter(block => {
      const content = normalize(block.content);
      // "output not shown: not run" is what the rule asks for in place of output
      return content.length > 0 && !/output not shown/i.test(content) && !seen.includes(content);
    });
}

/** The note the agent gets about them */
export function unprintedOutputNote(blocks: readonly OutputBlock[]): string {
  const listed = blocks.slice(0, 10).map(block => {
    const first = normalize(block.content).split('\n')[0]!.slice(0, 80);
    const fence = block.language ? `\`\`\`${block.language}` : 'a block with no language';
    return `- ${block.file}, line ${block.line} (${fence}): ${first}`;
  });
  return [
    'Check before you finish: these output blocks in the files you wrote were not printed by any command in this task:',
    ...listed,
    ...(blocks.length > 10 ? [`- and ${blocks.length - 10} more`] : []),
    '',
    'Your rules say: never put output into a file unless a command in this task printed exactly that. For each block, either remove it or replace it with "output not shown: not run", or ask to run the command first (with approval) and then show exactly what it printed. Then say in one or two sentences what you changed.',
  ].join('\n');
}
