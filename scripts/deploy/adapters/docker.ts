import { loopbackUrl, run, type DeployAdapter, type Runner } from "../port";

export function dockerAdapter(exec: Runner = run): DeployAdapter {
  const container = (service: string) => `deploy-${service}-oci`;
  const remove = (service: string): void => {
    exec(["docker", "rm", "--force", container(service)]);
  };
  return {
    name: "docker",
    async deploy({ service, image, env }) {
      remove(service);
      const flags = Object.entries(env).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
      exec(["docker", "run", "--detach", "--name", container(service), "--publish", "127.0.0.1::8080",
        "--add-host", "host.docker.internal:host-gateway", ...flags, image]);
      return { url: loopbackUrl(exec(["docker", "port", container(service), "8080"])) };
    },
    async down(service) {
      remove(service);
    },
  };
}
