variable "people" {
  description = "Everybody, by their address: their role, and the teams they are in."
  type = map(object({
    role  = optional(string, "editor")
    teams = optional(list(string), [])
    until = optional(string)
  }))
}

variable "teams" {
  description = "The teams: what they do, and what they may spend in a month."
  type = map(object({
    about      = string
    budget_usd = number
  }))
}

variable "repositories" {
  description = "The repositories, as the Git server calls them: which team looks after each, and how careful the agents are there."
  type = map(object({
    team  = string
    rules = optional(string, "Normal")
  }))
}

# `ephemeral`: it stands in no plan and in no state.
variable "npm_token" {
  description = "With it the agents install packages of the company."
  type        = string
  sensitive   = true
  ephemeral   = true
}

variable "npm_token_version" {
  description = "Raise it when npm_token is another one."
  type        = number
  default     = 1
}

variable "project" {
  description = "The project of the weekly summary: the last part of its address."
  type        = string
}
