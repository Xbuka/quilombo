/**
 * Cloud Run adapter for the Deploy Port (ADR-010). Everything that names Google Cloud
 * lives here and in `infra/gcp/`. It does not authenticate: the caller's `gcloud` must
 * already act as the deploy account.
 */
import { run, type DeployAdapter, type Runner } from "../port";

export interface CloudRunOptions {
  project: string;
  region: string;
  /** Email of the runtime service account, which has no project role. */
  runtimeServiceAccount: string;
  /** Headers for calling the private service, such as an identity token for its URL. */
  authorize?: (url: string) => Record<string, string>;
}

const LABEL = "ec2-test";
const PINNED = /@sha256:[0-9a-f]{64}$/;

export function cloudRunAdapter(options: CloudRunOptions, exec: Runner = run): DeployAdapter {
  const { project, region, runtimeServiceAccount, authorize } = options;
  const where = ["--project", project, "--region", region, "--quiet"];

  /** The project is shared, so a service without the test label is never touched. */
  const exists = (service: string): boolean => {
    const found = JSON.parse(
      exec(["gcloud", "run", "services", "list", "--filter", `metadata.name=${service}`, "--format", "json", ...where]),
    ) as { metadata?: { labels?: Record<string, string> } }[];
    if (found.length === 0) return false;
    if (found[0]?.metadata?.labels?.[LABEL] !== "true") {
      throw new Error(`service '${service}' exists without the ${LABEL}=true label; refusing to touch it`);
    }
    return true;
  };

  return {
    name: "cloudrun",
    async deploy({ service, image, env }) {
      if (!PINNED.test(image)) throw new Error(`cloudrun: image must be pinned by digest, got '${image}'`);
      exists(service);
      const pairs = Object.entries(env).map(([key, value]) => {
        if (value.includes("##")) throw new Error(`cloudrun: '##' is not allowed in ${key}`);
        return `${key}=${value}`;
      });
      // New services stay private: the deploy account cannot, and should not, open them.
      const url = exec([
        "gcloud", "run", "deploy", service,
        "--image", image,
        "--service-account", runtimeServiceAccount,
        "--labels", `${LABEL}=true`,
        "--port", "8080",
        "--min-instances", "0",
        "--max-instances", "1",
        pairs.length > 0 ? `--set-env-vars=^##^${pairs.join("##")}` : "--clear-env-vars",
        "--format", "value(status.url)",
        ...where,
      ]);
      if (!url.startsWith("https://")) throw new Error(`cloudrun: unexpected service URL '${url}'`);
      return { url, headers: authorize?.(url) };
    },
    async down(service) {
      if (exists(service)) exec(["gcloud", "run", "services", "delete", service, ...where]);
    },
  };
}
