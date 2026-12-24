// The customer's shape: a clean container with only Node, the npm it came with
// and the packed packages. Runs in the merge tier.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const inside = "packages/create-fungi-app/test/first-app.inside.native.mjs";
const quiet = { stdio: ["ignore", "ignore", "inherit"] };

// All that the container gets from this repository.
const proof = await mkdtemp(join(tmpdir(), "create-fungi-app-proof-"));
try {
  await chmod(proof, 0o755);
  await cp(
    join(repository, ".botanical/create-fungi-app/archives"),
    join(proof, "archives"),
    { recursive: true },
  );
  for (const path of [
    inside,
    "packages/create-fungi-app/test/packed-registry.mjs",
    "tooling/proof-runner/process-group.mjs",
  ])
    await cp(join(repository, path), join(proof, path));

  for (const [version, journey] of [
    // Node 24.24.0 brings npm 11.21.3, Node 22.24.0 npm 10.9.9.
    [
      "24.24.0-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f",
      "works",
    ],
    [
      "22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e",
      "refused",
    ],
  ]) {
    const name = `create-fungi-app-proof-${randomBytes(6).toString("hex")}`;
    execFileSync(
      "docker",
      [
        "create",
        "--name",
        name,
        "--init",
        "--user",
        "node",
        "--workdir",
        "/home/node",
        `node:${version}`,
        "node",
        `/proof/${inside}`,
        `--journey=${journey}`,
      ],
      quiet,
    );
    try {
      // Copied in, not mounted: the runner's Docker may not share this disk.
      execFileSync(
        "docker",
        ["cp", "--quiet", `${proof}/.`, `${name}:/proof`],
        quiet,
      );
      execFileSync("docker", ["start", "--attach", name], {
        stdio: "inherit",
        timeout: 15 * 60_000,
      });
    } finally {
      execFileSync("docker", ["rm", "--force", "--volumes", name], quiet);
    }
  }
} finally {
  await rm(proof, { recursive: true, force: true });
}
process.stdout.write("PASS create, dev, build and install\n");
