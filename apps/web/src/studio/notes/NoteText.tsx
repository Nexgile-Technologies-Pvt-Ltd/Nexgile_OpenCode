/** The Markdown of a note, as the comments of the documents are read: never as HTML (FLW-8). */
import { CommentMarkdown } from '../../specs/comments/markdown'

export const NoteText = ({ text }: { text: string }) => <CommentMarkdown body={text} mentionLabel={(name) => name} />
