/**
 * Export a chat as a Markdown document (issue #86, KR-30).
 *
 * Pure: takes the session's display data and returns the Markdown text and a
 * file name. The server reads the session; the desktop app asks where to save.
 */

import { senderNoticeText } from '@nexgile/core/types';

/** The message fields the export reads (a subset of the app's Message). */
export interface MarkdownExportMessage {
  role: string;
  content: string;
  timestamp?: number;
  toolName?: string;
  toolDisplayName?: string;
  toolIntent?: string;
  toolInput?: Record<string, unknown>;
  toolResult?: string;
  toolStatus?: string;
  isError?: boolean;
  hidden?: boolean;
  /** A user-role message from someone else (GitHub's news to a thread): a notice, not "You". */
  sender?: string;
  isQueued?: boolean;
  /** Who wrote it, in a workspace that several people share */
  author?: { id: string; name: string };
  errorTitle?: string;
  authSourceName?: string;
  attachments?: Array<{ name?: string; path?: string }>;
  /** ART-13: the artifact a create/update_artifact call wrote; the export writes its card (ART-21) */
  artifact?: { id: string; version: number; action: 'created' | 'updated' | 'deleted'; type?: string; name?: string };
}

/** What the export writes for an artifact card: the version the card shows, read by the host. */
export type MarkdownExportArtifact =
  | { name: string; type: string; language?: string; content: string }
  | { name: string; type: string; unreadable: true }
  | { deleted: true };

/** The session fields the export reads. */
export interface MarkdownExportSession {
  id: string;
  name?: string;
  createdAt?: number;
  lastMessageAt?: number;
  model?: string;
  workingDirectory?: string;
  messages: MarkdownExportMessage[];
}

export interface MarkdownExportOptions {
  /** Include tool calls with their input and result (default true). */
  includeToolCalls?: boolean;
  /** Longest tool result kept, in characters; longer ones are cut (default 4000). */
  maxToolResultChars?: number;
  /** Time written as "Exported" (default now). */
  exportedAt?: Date;
  /** App name for assistant headings (default "Nexgile Code"). */
  assistantName?: string;
  /** The person who exports (their id as a message's author): their messages read "You", another member's their name. */
  viewerId?: string;
  /** Artifact cards' versions by `artifactExportKey(id, version)` (ART-21); a card with none is written as its title only. */
  artifacts?: Record<string, MarkdownExportArtifact>;
}

/** The key `MarkdownExportOptions.artifacts` holds a card's version under. */
export function artifactExportKey(id: string, version: number): string {
  return `${id}@${version}`;
}

const ARTIFACT_TYPE_WORDS: Record<string, string> = {
  doc: 'Document',
  code: 'Code',
  html: 'Web page',
  svg: 'Image',
  mermaid: 'Diagram',
  slides: 'Slides',
  design: 'Design',
  sheet: 'Sheet',
  data: 'Dashboard',
  whiteboard: 'Whiteboard',
};

/**
 * An artifact card as Markdown (ART-21): its name as a link that opens it in the app, its type and
 * version, then the content: a doc's Markdown, code or a diagram as a code block, a note for the
 * visual types, which only the app can show.
 */
export function renderArtifactCard(
  ref: NonNullable<MarkdownExportMessage['artifact']>,
  artifact: MarkdownExportArtifact | undefined,
): string {
  const link = `nexgilecode://artifacts/${encodeURIComponent(ref.id)}/v/${ref.version}`;
  if (artifact && 'deleted' in artifact) {
    return `**Artifact: ${escapeMarkdownText(ref.name ?? ref.id)}** (deleted)\n\n_This artifact was deleted._`;
  }
  const name = artifact?.name ?? ref.name ?? ref.id;
  const type = artifact?.type ?? ref.type ?? '';
  const typeWord = ARTIFACT_TYPE_WORDS[type] ?? 'Artifact';
  const versionWord = ref.action === 'created' && ref.version === 1 ? 'created' : `version ${ref.version}`;
  const title = `**Artifact: [${escapeMarkdownText(name)}](${link})** · ${typeWord}, ${versionWord}`;
  if (!artifact) return title;
  if ('unreadable' in artifact) return `${title}\n\n_This version cannot be read._`;
  const content = artifact.content.replace(/\s+$/, '');
  if (type === 'doc') return `${title}\n\n${content}`;
  if (type === 'code') return `${title}\n\n${codeBlock(content, artifact.language ?? '')}`;
  if (type === 'mermaid') return `${title}\n\n${codeBlock(content, 'mermaid')}`;
  return `${title}\n\n_${typeWord === 'Artifact' ? 'This artifact' : `A ${typeWord.toLowerCase()}`} made in Nexgile Code: open it in the app to see it._`;
}

function escapeMarkdownText(text: string): string {
  return text.replace(/([\\`*_\[\]])/g, '\\$1');
}

export interface MarkdownExport {
  markdown: string;
  /** Suggested file name, e.g. "fix-the-login-bug.md". */
  fileName: string;
}

const DEFAULT_MAX_TOOL_RESULT_CHARS = 4000;

/** A code fence longer than any backtick run inside `text`, so the block can't end early. */
function fence(text: string): string {
  const longestRun = Math.max(0, ...Array.from(text.matchAll(/`+/g), m => m[0].length));
  return '`'.repeat(Math.max(3, longestRun + 1));
}

function codeBlock(text: string, language = ''): string {
  const f = fence(text);
  return `${f}${language}\n${text}\n${f}`;
}

function quote(text: string): string {
  return text.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n');
}

function formatTime(ms: number | undefined): string | undefined {
  if (!ms || !Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}

/** A file-system-safe file name from the chat title. */
export function markdownExportFileName(title: string | undefined): string {
  const base = (title ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return `${base || 'chat'}.md`;
}

function renderToolCall(message: MarkdownExportMessage, maxResultChars: number): string {
  const name = message.toolDisplayName || message.toolName || 'Tool';
  const summary = message.toolIntent ? `${name}: ${message.toolIntent}` : name;
  const failed = message.isError || message.toolStatus === 'error';
  const parts = [`<details>\n<summary>${escapeHtml(summary)}${failed ? ' (failed)' : ''}</summary>\n`];
  if (message.toolInput && Object.keys(message.toolInput).length > 0) {
    parts.push(`Input:\n\n${codeBlock(JSON.stringify(message.toolInput, null, 2), 'json')}\n`);
  }
  const result = (message.toolResult ?? '').replace(/\s+$/, '');
  if (result.trim()) {
    const cut = result.length > maxResultChars;
    const shown = cut ? result.slice(0, maxResultChars) : result;
    parts.push(`Result:\n\n${codeBlock(shown)}\n`);
    if (cut) parts.push(`_Result cut to ${maxResultChars} of ${result.length} characters._\n`);
  }
  parts.push('</details>');
  return parts.join('\n');
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Turn a chat into a Markdown document. */
export function sessionToMarkdown(session: MarkdownExportSession, options: MarkdownExportOptions = {}): MarkdownExport {
  const includeTools = options.includeToolCalls !== false;
  const maxResultChars = options.maxToolResultChars ?? DEFAULT_MAX_TOOL_RESULT_CHARS;
  const assistantName = options.assistantName ?? 'Nexgile Code';
  const title = session.name?.trim() || 'Untitled chat';

  const meta: string[] = [];
  const created = formatTime(session.createdAt);
  if (created) meta.push(`- Created: ${created}`);
  meta.push(`- Exported: ${formatTime((options.exportedAt ?? new Date()).getTime())}`);
  if (session.model) meta.push(`- Model: ${session.model}`);
  if (session.workingDirectory) meta.push(`- Working directory: \`${session.workingDirectory}\``);

  const blocks: string[] = [`# ${title}`, meta.join('\n')];
  // Consecutive messages from the same speaker share one heading
  let lastSpeaker: string | null = null;
  const speakAs = (speaker: string, name: string, body: string) => {
    if (speaker !== lastSpeaker) {
      blocks.push(`## ${name}`);
      lastSpeaker = speaker;
    }
    blocks.push(body);
  };
  const speak = (body: string) => speakAs('assistant', assistantName, body);
  const speakPerson = (author: MarkdownExportMessage['author'], body: string) => {
    if (!author || author.id === options.viewerId) speakAs('you', 'You', body);
    else speakAs(`person:${author.id}`, escapeMarkdownText(author.name.replace(/\s+/g, ' ').trim() || 'Someone else'), body);
  };

  for (const message of session.messages) {
    if (message.hidden || message.isQueued) continue;
    const content = message.content?.trim() ?? '';
    switch (message.role) {
      case 'user': {
        // As the chat shows it: a notice of its first paragraph
        if (message.sender) {
          const notice = senderNoticeText(content);
          if (notice) speak(quote(notice));
          break;
        }
        const files =(message.attachments ?? []).map(a => a.name || a.path).filter(Boolean);
        const body = [content, files.length ? `_Attached: ${files.join(', ')}_` : ''].filter(Boolean).join('\n\n');
        if (body) speakPerson(message.author, body);
        break;
      }
      case 'assistant':
        if (content) speak(content);
        break;
      case 'tool':
        if (includeTools) speak(renderToolCall(message, maxResultChars));
        // ART-21: the artifact card the chat shows under the reply, with or without tool calls
        if (message.artifact && message.artifact.action !== 'deleted' && !message.isError) {
          speak(renderArtifactCard(message.artifact, options.artifacts?.[artifactExportKey(message.artifact.id, message.artifact.version)]));
        }
        break;
      case 'plan':
        if (content) speak(`**Plan**\n\n${content}`);
        break;
      case 'error': {
        const text = message.errorTitle && !content.startsWith(message.errorTitle) ? `${message.errorTitle}: ${content}` : content;
        if (text) speak(quote(`**Error:** ${text}`));
        break;
      }
      case 'warning':
      case 'info':
        if (content) speak(quote(content));
        break;
      case 'auth-request':
        speak(quote(`Asked to sign in to ${message.authSourceName ?? 'a source'}.`));
        break;
      default:
        // status lines (compacting, retrying) are transient progress, not part of the chat
        break;
    }
  }

  return {
    markdown: blocks.join('\n\n') + '\n',
    fileName: markdownExportFileName(session.name),
  };
}
