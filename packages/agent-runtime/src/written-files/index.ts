/** Files that the Runtime writes from data (FIL-4): docs/agents/written-files.md. */
export { compareLines, type Compared, type ComparedPart, type CompareOptions } from './compare.ts'
export { type Draft, type FileOrder, type FileSource, makeFile } from './make.ts'
export { createFileWriter, type FileWriter } from './writer.ts'
export { type FileToPrint, type FileToWrite, type FileWritten, type Look, MADE_UP_PICTURE, MOST_WRITTEN, nameOfFile, nameOfPicture, type NotWritten, type PicturesKept, type PicturesToKeep, StoredWrittenFiles, type WrittenBy, type WrittenFiles, type WrittenFilesOptions } from './written-files.ts'
