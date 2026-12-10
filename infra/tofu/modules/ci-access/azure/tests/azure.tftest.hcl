# Tests of the Azure ci-access folder (OPS-02 M4) on a mocked provider.

mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      subscription_id = "22222222-2222-2222-2222-222222222222"
    }
  }
  mock_data "azurerm_resource_group" {
    defaults = {
      id       = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging"
      location = "eastus2"
    }
  }
  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-deploy"
      principal_id = "55555555-5555-5555-5555-555555555555"
      client_id    = "66666666-6666-6666-6666-666666666666"
    }
  }
  mock_resource "azurerm_role_definition" {
    defaults = {
      role_definition_resource_id = "/subscriptions/22222222-2222-2222-2222-222222222222/providers/Microsoft.Authorization/roleDefinitions/88888888-8888-8888-8888-888888888888"
    }
  }
}

variables {
  env                = "staging"
  github_environment = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "each_identity_trusts_exactly_its_subject" {
  command = plan
  assert {
    condition     = azurerm_federated_identity_credential.github["deploy"].subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging" && azurerm_federated_identity_credential.github["launch-status"].subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-launch-status"
    error_message = "The deploy identity trusts the environment's subject, launch-status its own."
  }
  assert {
    condition     = alltrue([for c in azurerm_federated_identity_credential.github : c.issuer == "https://token.actions.githubusercontent.com" && c.audience == tolist(["api://AzureADTokenExchange"])])
    error_message = "Only GitHub Actions tokens for Azure are accepted."
  }
}

run "the_deploy_identity_holds_only_deploy_rights" {
  command = plan
  assert {
    condition     = toset(keys(azurerm_role_assignment.deploy)) == toset(["AcrPush", "Storage Blob Data Contributor"]) && can(regex("/storageAccounts/nexgilestagingws[0-9a-f]{5}/blobServices/default/containers/[$]web$", azurerm_role_assignment.deploy["Storage Blob Data Contributor"].scope)) && can(regex("/registries/nexgilestaging[0-9a-f]{5}$", azurerm_role_assignment.deploy["AcrPush"].scope))
    error_message = "Push to the registry and write the web build, each on that one resource."
  }
  assert {
    condition     = toset(one(azurerm_role_definition.this["launch-status"].permissions).actions) == toset(["Microsoft.ContainerService/managedClusters/read", "Microsoft.ContainerService/managedClusters/listClusterUserCredential/action"])
    error_message = "launch-status may only reach the cluster."
  }
  assert {
    condition = alltrue(flatten([for d in azurerm_role_definition.this : [
      for a in one(d.permissions).actions : !can(regex("(?i)^(\\*|Microsoft\\.Authorization/|Microsoft\\.KeyVault/|Microsoft\\.DBforPostgreSQL/|Microsoft\\.Storage/)", a)) && !endswith(a, "/delete") && !endswith(a, "/write")
    ]]))
    error_message = "No custom role touches role assignments, keys, secrets, the database or storage accounts, or writes or deletes anything."
  }
  assert {
    condition     = alltrue([for a in azurerm_role_assignment.deploy : !contains(["Owner", "Contributor", "User Access Administrator", "Role Based Access Control Administrator"], a.role_definition_name)])
    error_message = "Neither identity holds a broad built-in role."
  }
}

run "a_job_of_another_environment_cannot_get_this_role" {
  command = plan
  variables {
    github_environment = "production"
  }
  expect_failures = [var.github_environment]
}

run "role_ids_are_client_ids" {
  command = apply
  assert {
    condition     = output.deploy_role_id == "66666666-6666-6666-6666-666666666666" && output.oidc_issuer == "https://token.actions.githubusercontent.com" && output.oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging"
    error_message = "deploy_role_id is the identity's client id, for azure/login."
  }
  assert {
    condition     = output.deploy_principal_id == "55555555-5555-5555-5555-555555555555"
    error_message = "deploy_principal_id is the identity's object id, for the cluster's role assignments."
  }
}

# OPS-06: the DR drill role exists on AWS only so far (#580 D).
run "refuses_a_dr_drill_role" {
  command = plan
  variables {
    dr_drill_permissions = [{ sid = "RunDrDrill", actions = ["run"], resources = ["nexgile-staging-dr-drill"] }]
  }
  expect_failures = [terraform_data.dr_drill]
}
