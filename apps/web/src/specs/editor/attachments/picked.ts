/** What a picked file is going to be when it is sent, by its name, its type and its size alone: a photo may change on its way (`host/files/photos.ts`). */
import { ATTACHMENT_LIMITS, attachmentContentType, attachmentMaxBytes, isAttachmentImageType } from '@nexgile/platform-client'
import { canBecomeSmaller, photoToSend, sentAs } from '../../../host/files/photos'
import type { UploadFile } from '../../../host/files/signed-request'

type Picked = Pick<UploadFile, 'name' | 'size'> & { type?: string }

/** The type with which it is sent: the photo of an iPhone goes as a JPEG. */
export function pickedType(file: Omit<Picked, 'size'>): string {
  const { name, type } = sentAs(file)
  return attachmentContentType(name, type)
}

/** Whether it is larger than the place takes, and cannot be made smaller. */
export function isPickTooLarge(file: Picked, max = attachmentMaxBytes(pickedType(file))): boolean {
  return file.size > max && !(isAttachmentImageType(pickedType(file)) && canBecomeSmaller(file))
}

/** The file to send: a picture as the server takes it, and without the place where it was taken; anything else as it is. */
export async function pickedToSend<F extends UploadFile>(file: F, bytes = ATTACHMENT_LIMITS.maxBytes): Promise<F | File> {
  return isAttachmentImageType(pickedType(file)) ? photoToSend(file, { bytes, side: ATTACHMENT_LIMITS.maxImageSide, pixels: ATTACHMENT_LIMITS.maxImagePixels }) : file
}
