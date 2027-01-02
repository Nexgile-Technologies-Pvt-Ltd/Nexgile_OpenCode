/**
 * The object class `plugin_bundle` (CTL-14): the tar of each version of a plugin that was read, written by the server, kept until its version is deleted, and
 * counted toward the storage of the organisation. Its `owner_ref` is `org_plugin:<pluginId>:<number>`. Nobody gets a signed address of one: runners and the
 * desktop app read it through their own routes, which ask first whether this version is the one that is used.
 */
import { ORG_PLUGIN_BUNDLE_TYPE, ORG_PLUGIN_LIMITS as L } from '@nexgile/platform-client'
import type { ObjectClassSpec } from '../storage/classes.ts'

export const PLUGIN_BUNDLE_CLASS = 'plugin_bundle'
export const pluginBundleOwnerRef = (pluginId: string, number: number): string => `org_plugin:${pluginId}:${number}`

export const PLUGIN_BUNDLE_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'CTL-14',
  // the files, and for each of them its headers in the tar
  maxBytes: L.bytes + L.files * 2048 + 1024,
  contentTypes: [ORG_PLUGIN_BUNDLE_TYPE],
  uploadedBy: 'server',
  retentionDays: null,
  countsTowardQuota: true,
  canRead: async () => false,
}
