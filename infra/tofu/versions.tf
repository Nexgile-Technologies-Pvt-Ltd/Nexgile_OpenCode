# The OpenTofu version every module and environment under infra/tofu uses
# (OPS-02 step 1). Each module and environment carries a copy of this block in
# its own versions.tf; scripts/__tests__/tofu-modules.test.ts keeps them equal.
# OpenTofu 1.8 added provider mocking and resource overrides to `tofu test`.
terraform {
  required_version = "1.13.10"
}
