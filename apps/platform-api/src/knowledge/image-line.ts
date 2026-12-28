/** KB-1: the line that names an image in its text, for an agent that can look at it. It says nothing of what the image shows. */
export const imageLine = (name: string, facts: string): string => `Image ${name} (${facts}): look at it with view_knowledge_image.`

const IMAGE_LINE = /^Image [^\n]*: look at it with view_knowledge_image\.\s*/
/** The text of an image without that line: its description, and the words that were read on it. */
export const withoutImageLine = (text: string): string => text.replace(IMAGE_LINE, '')
