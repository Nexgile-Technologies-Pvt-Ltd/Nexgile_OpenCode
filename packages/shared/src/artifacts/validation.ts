/**
 * Artifact validation (ART-07, #240): ids, names, descriptions, icons, types,
 * and the size limit. Every refusal names the field, so the agent can fix
 * exactly that and try again.
 */

import { randomBytes } from 'crypto';
import { ARTIFACT_LIMITS, ARTIFACT_TYPES, isArtifactType, type ArtifactAuthor, type ArtifactType } from '@nexgile/core/types';
import { CONTROL_CHARACTER, MAX_NAME_LENGTH, nameWordsFit } from './name-words.ts';

/** An artifact id is its folder's name: lowercase words and digits joined by '-'. Never path-like. */
export const ARTIFACT_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_ID_LENGTH = 64;
const ID_NAME_PART_LENGTH = 40;

export function isArtifactId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH && ARTIFACT_ID_PATTERN.test(id);
}

/** A new id: the name in kebab case, then six random hex digits, so two artifacts of one name never share a folder. */
export function newArtifactId(name: string, random: () => string = () => randomBytes(3).toString('hex')): string {
  const kebab = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, ID_NAME_PART_LENGTH)
    .replace(/-+$/, '');
  return `${kebab || 'artifact'}-${random()}`;
}

export { nameWordsFit };

/** A field that failed validation and why, written for the agent. */
export interface ArtifactFieldProblem {
  field: 'type' | 'name' | 'description' | 'icon' | 'language' | 'content';
  message: string;
}

const MAX_DESCRIPTION_LENGTH = 300;
const MAX_ICON_LENGTH = 32;

/**
 * Sentences in `text`: runs ending in `.`, `!` or `?` followed by a space or
 * the end. A trailing run without a stop counts as one more sentence.
 */
export function countSentences(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/(?<=[.!?])\s+(?=\S)/).filter((part) => part.trim().length > 0).length;
}

/** The named entities a model writes into a plain-text field out of HTML habit. */
const PLAIN_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

/**
 * ("Ember &amp; Oak") are decoded, and quotes it escaped a second time (`\"Ember\"`) are quotes, since
 * ("Ember &amp; Oak") are decoded, and quotes it escaped a second time (`\\"Ember\\"`) are quotes, since
 * these fields are never HTML or JSON. Unknown entities stay.
 */
export function plainTextField(value: string): string {
  return value.replace(/\\+(["'])/g, '$1').replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const point = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : whole;
    }
    return PLAIN_ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/**
 * A name is one line of at most 80 characters. The agent keeps to 2 to 4 words, so that its names tell things
 * apart; a person names a creation as they like ("Budget", "Plan for the summer sale in Graz").
 */
export function validateArtifactName(name: unknown, by: ArtifactAuthor = 'agent'): ArtifactFieldProblem | null {
  const person = by === 'user';
  if (typeof name !== 'string' || !name.trim()) {
    return { field: 'name', message: person ? 'A name is required.' : 'name is required: 2 to 4 words, such as "Launch plan".' };
  }
  if (CONTROL_CHARACTER.test(name.trim())) {
    return { field: 'name', message: 'name must be one line, with no line breaks or tabs.' };
  }
  // Before the words: that message quotes the name, and a pasted page of text would fill the screen.
  if (name.trim().length > MAX_NAME_LENGTH) {
    return { field: 'name', message: `name must be at most ${MAX_NAME_LENGTH} characters${person ? '' : ', 2 to 4 words'}.` };
  }
  if (person) return null;
  const fit = nameWordsFit(name);
  if (fit !== true) {
    return { field: 'name', message: fit };
  }
  return null;
}

export function validateArtifactDescription(description: unknown): ArtifactFieldProblem | null {
  if (typeof description !== 'string' || !description.trim()) {
    return { field: 'description', message: 'description is required: one sentence on what the artifact is.' };
  }
  if (description.trim().length > MAX_DESCRIPTION_LENGTH) {
    return { field: 'description', message: `description must be one sentence of at most ${MAX_DESCRIPTION_LENGTH} characters.` };
  }
  const sentences = countSentences(description);
  if (sentences > 1) {
    return { field: 'description', message: `description must be one sentence; it has ${sentences}.` };
  }
  return null;
}

export function validateArtifactIcon(icon: unknown): ArtifactFieldProblem | null {
  if (typeof icon !== 'string' || !icon.trim()) {
    return { field: 'icon', message: 'icon is required: one generic word, such as "chart" or "calendar".' };
  }
  if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(icon.trim()) || icon.trim().length > MAX_ICON_LENGTH) {
    return { field: 'icon', message: `icon must be one word (letters, digits or '-'); "${icon}" is not.` };
  }
  return null;
}

export function validateArtifactTypeField(type: unknown): ArtifactFieldProblem | null {
  if (!isArtifactType(type)) {
    return { field: 'type', message: `type must be one of ${ARTIFACT_TYPES.join(', ')}; "${String(type)}" is not.` };
  }
  return null;
}

/** Problems with the descriptive fields of a new artifact (or a rename), in field order. */
export function validateArtifactMeta(input: {
  type?: unknown;
  name?: unknown;
  description?: unknown;
  icon?: unknown;
  language?: unknown;
}, by: ArtifactAuthor = 'agent'): ArtifactFieldProblem[] {
  const problems: ArtifactFieldProblem[] = [];
  for (const problem of [
    validateArtifactTypeField(input.type),
    validateArtifactName(input.name, by),
    validateArtifactDescription(input.description),
    validateArtifactIcon(input.icon),
  ]) {
    if (problem) problems.push(problem);
  }
  if (input.language !== undefined && (typeof input.language !== 'string' || !/^[A-Za-z0-9+#._-]{1,32}$/.test(input.language))) {
    problems.push({ field: 'language', message: 'language must be a short language name, such as "typescript".' });
  }
  return problems;
}

/** Bytes of `content` as stored (UTF-8). `data:` URIs are part of the content, so they count. */
export function artifactContentBytes(content: string): number {
  return Buffer.byteLength(content, 'utf8');
}

export function validateArtifactContentSize(content: string): ArtifactFieldProblem | null {
  const bytes = artifactContentBytes(content);
  if (bytes > ARTIFACT_LIMITS.maxVersionBytes) {
    return {
      field: 'content',
      message: `content is ${bytes} bytes; the limit is 5 MB (${ARTIFACT_LIMITS.maxVersionBytes} bytes) per version, data: URIs included.`,
    };
  }
  return null;
}

export type { ArtifactType };
