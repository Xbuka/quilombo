variable "github_org" {
  description = "GitHub organization slug for Boiuna."
  type        = string
  default     = "Xbuka"
}

variable "repos" {
  description = "Declarative map of Boiuna repositories managed under the organization."
  type = map(object({
    description     = string
    topics          = list(string)
    visibility      = string
    required_checks = list(string)
    # Seeds LICENSE and NOTICE when the repository is created. Repositories that
    # existed before this flag got both files by pull request and set it to false.
    seed_license = optional(bool, true)
  }))
  default = {
    lago = {
      description     = "Boiuna Platform Brain (Lago das Verdades): canonical Intent, Vision, Lore, BDD glossary, ADRs, schemas, and cross-repo ADLC contracts."
      topics          = ["boiuna", "platform-brain", "adlc", "specs", "glossary"]
      visibility      = "public"
      required_checks = ["adlc-check", "schema-check", "secret-scan", "pr-artifacts"]
      seed_license    = false
    }
    quilombo = {
      description     = "Boiuna platform foundation: OpenTofu org-as-code, reusable CI/CD, canonical vision and ADLC schemas."
      topics          = ["boiuna", "platform", "opentofu", "adlc", "ci-cd"]
      visibility      = "public"
      required_checks = ["adlc-check", "secret-scan", "pr-artifacts"]
      seed_license    = false
    }
    chapeleira = {
      description     = "Boiuna deterministic engineering floor: capi, viny, caimana, indio, and thin host adapters."
      topics          = ["boiuna", "rust", "guardrails", "verify", "adlc"]
      visibility      = "public"
      required_checks = ["lint", "test", "secret-scan", "e2e", "pr-artifacts"]
      seed_license    = false
    }
    escarlate = {
      description     = "Boiuna Agent Control Plane (ACP) and minimal open-closed agent runtime in Elixir/OTP."
      topics          = ["boiuna", "elixir", "otp", "acp", "agents"]
      visibility      = "public"
      required_checks = ["check-all", "secret-scan", "pr-artifacts"]
      seed_license    = false
    }
    tempo = {
      description     = "Boiuna data, evals, and intelligence layer (sole Python repo): mefisto, saci, palavras."
      topics          = ["boiuna", "python", "duckdb", "medallion", "evals"]
      visibility      = "public"
      required_checks = ["check", "secret-scan", "pr-artifacts"]
      seed_license    = false
    }
    capoeira = {
      description     = "Boiuna local inference engine in Rust + Metal/CUDA (OpenAI-compatible HTTP/SSE)."
      topics          = ["boiuna", "rust", "metal", "cuda", "inference"]
      visibility      = "public"
      required_checks = ["rust-linux", "adlc-check", "secret-scan", "pr-artifacts"]
      seed_license    = false
    }
    paje = {
      description     = "Boiuna neutral benchmark arena and paired autoresearch runner (Bun/TS + mise, zero Python)."
      topics          = ["boiuna", "benchmark", "autoresearch", "bun", "typescript"]
      visibility      = "public"
      required_checks = ["adlc-and-test", "secret-scan", "pr-artifacts"]
      seed_license    = false
    }
    ".github" = {
      description     = "Org-wide GitHub community health defaults and baseline PR template for Boiuna (Xbuka)."
      topics          = ["boiuna", "github", "adlc", "templates"]
      visibility      = "public"
      required_checks = ["secret-scan"]
      seed_license    = false
    }
  }
}

variable "plane2_labels" {
  description = "Standard Plane 2 lease state and executor routing labels across all repositories."
  type = map(object({
    color       = string
    description = string
  }))
  default = {
    "state:ready" = {
      color       = "0E8A16"
      description = "Task contract is approved and ready to claim"
    }
    "state:claimed" = {
      color       = "FBCA04"
      description = "Task has an active atomic lease held by an agent"
    }
    "state:blocked" = {
      color       = "D93F0B"
      description = "Task is blocked pending dependency or resolution"
    }
    "needs-owner" = {
      color       = "B60205"
      description = "Escalated for asynchronous owner decision (7-day block rule)"
    }
    "exec:copilot" = {
      color       = "1D76DB"
      description = "Eligible for GitHub Copilot Coding Agent"
    }
    "exec:claude" = {
      color       = "5319E7"
      description = "Eligible for Claude Duet / Claude Code"
    }
    "exec:grio" = {
      color       = "006B75"
      description = "Eligible for escarlate/grio ACP"
    }
    "exec:local" = {
      color       = "C2E0C6"
      description = "Eligible for local model execution via capoeira"
    }
    "exec:owner" = {
      color       = "E99695"
      description = "Requires owner action (settings, secrets, org ops)"
    }
  }
}
