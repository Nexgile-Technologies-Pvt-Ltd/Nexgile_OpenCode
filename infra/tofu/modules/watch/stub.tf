# Contract stub: a provider implementation replaces this file with the cloud's
# own alarms.

locals {
  outputs = {
    watched = ["app-answers", "database-cpu", "database-storage"]
  }
}
