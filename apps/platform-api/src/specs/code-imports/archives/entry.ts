/** What an archive's reader (zip.ts, tar.ts) says of each thing in it (RPO-17). */
export type ArchiveEntry =
  | {
      kind: 'file'
      /** As the archive has it. */
      name: string
      size: number
      executable: boolean
      /** Its bytes, and the same as a zlib stream when the archive has them so already. Asked for at most once, before the next entry. */
      content(): Promise<FileContent>
    }
  | { kind: 'folder'; name: string }
  | { kind: 'link'; name: string; target: string }
  /** A second name of a file that came before. */
  | { kind: 'same'; name: string; as: string; executable: boolean }
  | { kind: 'special'; name: string }

export interface FileContent {
  bytes: Uint8Array
  packed?: Uint8Array
}

/** The longest target of a link that is read, as Linux takes it. */
export const LINK_BYTES = 4_096
