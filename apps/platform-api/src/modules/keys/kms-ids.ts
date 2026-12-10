/**
 * The forms of a KMS key id per provider (PLT-20), kept apart from the providers so config.ts can check
 * `PLATFORM_KMS_KEY_ID` without loading a cloud SDK.
 */

/** aws-kms: a symmetric key's ARN (single-Region or multi-Region `mrk-` id) in any AWS partition; never an alias. */
export const AWS_KMS_KEY_ARN = /^arn:aws(?:-cn|-us-gov|-iso|-iso-[a-z])?:kms:([a-z]{2}(?:-[a-z]+)+-\d{1,2}):(\d{12}):key\/((?:mrk-[0-9a-f]{32})|(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))$/

/** gcp-kms: a crypto key's resource name, without a version. */
export const GCP_KMS_KEY_NAME = /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/locations\/[a-z0-9-]{1,63}\/keyRings\/[A-Za-z0-9_-]{1,63}\/cryptoKeys\/[A-Za-z0-9_-]{1,63}$/

/** azure-key-vault: a versionless key identifier of Key Vault or Managed HSM, in Azure's public and sovereign clouds. */
export const AZURE_KEY_ID = /^https:\/\/[a-z0-9-]{3,24}\.(vault\.azure\.net|vault\.azure\.cn|vault\.usgovcloudapi\.net|managedhsm\.azure\.net)\/keys\/[A-Za-z0-9-]{1,127}$/
/** azure-key-vault: a stand-in's key identifier on this machine (development and test only). */
export const AZURE_DEV_KEY_ID = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?\/keys\/[A-Za-z0-9-]{1,127}$/

/** oci-vault: a key's OCID. */
export const OCI_KEY_OCID = /^ocid1\.key\.oc[0-9]+\.[a-z0-9.-]{1,200}$/

/** What `PLATFORM_KMS_KEY_ID` looks like for each provider (named in configuration errors). */
export const KMS_KEY_ID_FORMS: Readonly<Record<string, string>> = {
  'aws-kms': 'a key ARN, arn:aws:kms:<region>:<account>:key/<key id>; not an alias',
  'gcp-kms': 'a crypto key name, projects/<project>/locations/<location>/keyRings/<ring>/cryptoKeys/<key>; not a version',
  'azure-key-vault': 'a versionless key identifier, https://<vault>.vault.azure.net/keys/<name>',
  'oci-vault': 'a key OCID, ocid1.key.oc1.<region>.…',
}

/** True when `id` is a key id of `provider` (`devHosts`: a stand-in's Key Vault address is accepted too). */
export function isKmsKeyId(provider: string, id: string, devHosts = false): boolean {
  switch (provider) {
    case 'aws-kms':
      return AWS_KMS_KEY_ARN.test(id)
    case 'gcp-kms':
      return GCP_KMS_KEY_NAME.test(id)
    case 'azure-key-vault':
      return AZURE_KEY_ID.test(id) || (devHosts && AZURE_DEV_KEY_ID.test(id))
    case 'oci-vault':
      return OCI_KEY_OCID.test(id)
    default:
      return false
  }
}
