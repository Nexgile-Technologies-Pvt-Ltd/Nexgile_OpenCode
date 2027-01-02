/**
 * The files after a restore of the database (CTL-10, docs/cloud/single-customer.md#backup-and-restore): a database of yesterday names files that were deleted since. The bucket keeps each version of a
 * file for 35 days after it was replaced or deleted (infra/dev/seed/object-storage-buckets.ts), so what was there at that time is brought back from it. A file that came later stays: nothing names
 * it, and it harms nobody. What was deleted for good, every version of it, is not there to be brought back.
 */
import { CopyObjectCommand, DeleteObjectCommand, ListObjectVersionsCommand, type S3Client } from '@aws-sdk/client-s3'

interface One { key: string; version: string; at: number; isLatest: boolean; isDeletion: boolean }

export async function filesBack(client: Pick<S3Client, 'send'>, bucket: string, time: number): Promise<{ looked: number; back: number }> {
  const all = new Map<string, One[]>()
  for (let from: { KeyMarker?: string; VersionIdMarker?: string } | null = {}; from;) {
    const page = await client.send(new ListObjectVersionsCommand({ Bucket: bucket, ...from }))
    for (const [found, isDeletion] of [[page.Versions, false], [page.DeleteMarkers, true]] as const) {
      for (const one of found ?? []) all.set(one.Key!, [...(all.get(one.Key!) ?? []), { key: one.Key!, version: one.VersionId!, at: one.LastModified!.getTime(), isLatest: one.IsLatest === true, isDeletion }])
    }
    from = page.IsTruncated ? { KeyMarker: page.NextKeyMarker, VersionIdMarker: page.NextVersionIdMarker } : null
  }
  let back = 0
  for (const versions of all.values()) {
    versions.sort((a, b) => b.at - a.at)
    const then = versions.find((one) => one.at <= time)
    if (!then || then.isDeletion || then.isLatest) continue
    const since = versions.filter((one) => one.at > time)
    // a deletion is a mark in front of the file: without it the file is there as it was, under the version that it had
    if (since.every((one) => one.isDeletion)) for (const mark of since) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: mark.key, VersionId: mark.version }))
    else await client.send(new CopyObjectCommand({ Bucket: bucket, Key: then.key, CopySource: `${bucket}/${then.key.split('/').map(encodeURIComponent).join('/')}?versionId=${encodeURIComponent(then.version)}` }))
    back++
  }
  return { looked: all.size, back }
}
