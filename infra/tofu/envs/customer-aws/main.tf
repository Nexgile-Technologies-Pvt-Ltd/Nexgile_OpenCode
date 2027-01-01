# One customer's installation on AWS (CTL-10). Everything that both clouds have is
# in infra/tofu/single-customer; here is only what AWS has of its own.

module "installation" {
  source            = "../../single-customer"
  cloud             = "aws"
  customer          = var.customer
  web_headers_files = var.web_headers_files
}

# platform-api wraps its own keys (the organisation's secrets, sign-in keys) with
# the key workspace-secrets, and nobody else may (docs/cloud/secrets-and-keys.md).
# The one condition keeps the call to what platform-api itself sends with it.
data "aws_iam_policy_document" "wrap_keys" {
  statement {
    sid       = "WrapItsOwnKeys"
    actions   = ["kms:Encrypt", "kms:Decrypt"]
    resources = [module.installation.platform_api.keys_key_id]
    condition {
      test     = "ForAllValues:StringEquals"
      variable = "kms:EncryptionContextKeys"
      values   = ["nexgile:aad"]
    }
  }
}

resource "aws_iam_role_policy" "wrap_keys" {
  name   = "wrap-keys"
  role   = reverse(split("/", module.installation.platform_api.identity))[0]
  policy = data.aws_iam_policy_document.wrap_keys.json
}
