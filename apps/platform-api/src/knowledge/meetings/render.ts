/**
 * KNW-6 (#1945): the file that a meeting becomes: one transcript (WebVTT) with everything that was said, whatever place it is from and in
 * however many stretches, with the time since the meeting began and who said it. From there on it is read as any other transcript.
 */
import type { SpokenLine } from '@nexgile/file-readers/transcript-text'
import { speakerName } from '@nexgile/file-readers/transcript-text'
import { digestOf, type MeetingThere, type TranscriptPart } from './place.ts'

export const MEETINGS_FOLDER = 'Meetings'
export const TRANSCRIPT_TYPE = 'text/vtt'
/** A meeting that nobody gave a name. */
const NAMELESS = 'Meeting'

/** Another one once a stretch came, or went. */
export const versionOf = (parts: readonly TranscriptPart[]): string => digestOf(parts.map((p) => p.id).join('\n'))

const inAName = (name: string) => name.replace(/[/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+|(?<![\s.])[\s.]+$/g, '') || NAMELESS

/** One of a series has its day behind the name, which is the same for them all. */
export const fileNameOf = ({ name, startedAt, series }: Pick<MeetingThere, 'name' | 'startedAt'> & { series: unknown }): string => `${inAName(name)}${series === null ? '' : `, ${startedAt.toISOString().slice(0, 10)}`}.vtt`
export const folderOf = (series: string | null): string[] => (series === null ? [MEETINGS_FOLDER] : [MEETINGS_FOLDER, inAName(series)])

const time = (seconds: number): string => {
  const ms = Math.max(0, Math.round(seconds * 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0')}`
}
const written = (text: string) => text.replace(/\s+/g, ' ').trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** The whole transcript. A stretch begins as long after the first one as it did. */
export async function transcriptOf(parts: readonly TranscriptPart[]): Promise<{ vtt: string; speakers: string[]; lines: number }> {
  const began = Math.min(...parts.map((p) => p.startedAt.getTime()))
  const cues: string[] = []
  const speakers = new Set<string>()
  // one after the other: each is some hundred kilobytes, and a place counts how much is asked at a time
  for (const part of parts) {
    const after = (part.startedAt.getTime() - began) / 1000
    for (const line of await part.read()) if (written(line.text)) cues.push(cueOf(line, after, speakers))
  }
  return { vtt: `WEBVTT\n\n${cues.join('\n\n')}\n`, speakers: [...speakers], lines: cues.length }
}

function cueOf(line: SpokenLine, after: number, speakers: Set<string>): string {
  const speaker = line.speaker === null ? '' : speakerName(line.speaker)
  if (speaker) speakers.add(speaker)
  const [start, end] = [line.start + after, Math.max(line.start, line.end) + after]
  return `${time(start)} --> ${time(end)}\n${speaker ? `<v ${written(speaker)}>${written(line.text)}</v>` : written(line.text)}`
}
