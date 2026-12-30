import { join } from "node:path";
import { loopbackUrl, run, type DeployAdapter, type Runner } from "../port";

const FILE = join(import.meta.dir, "..", "compose.yaml");

export function composeAdapter(exec: Runner = run): DeployAdapter {
  const base = (service: string) => ["docker", "compose", "--project-name", `deploy-${service}`, "--file", FILE];
  return {
    name: "compose",
    async deploy({ service, image, env }) {
      const vars = { DEPLOY_IMAGE: image, DEPLOY_OTLP_ENDPOINT: env.OTEL_EXPORTER_OTLP_ENDPOINT ?? "" };
      exec([...base(service), "up", "--detach", "--force-recreate"], vars);
      return { url: loopbackUrl(exec([...base(service), "port", "app", "8080"], vars)) };
    },
    async down(service) {
      // Compose interpolates the file on every command, so the variable must be set.
      exec([...base(service), "down", "--remove-orphans"], { DEPLOY_IMAGE: "unused" });
    },
  };
}
