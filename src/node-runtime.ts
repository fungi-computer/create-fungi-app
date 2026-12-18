import { createRequire } from "node:module";
import semver from "semver";
import { z } from "zod";

// Check the installed manifest before importing Lantern or the App builder.
export function supportsNode(command: string): boolean {
  const { engines } = z
    .object({ engines: z.object({ node: z.string() }) })
    .parse(createRequire(import.meta.url)("../package.json"));
  const actual = process.versions.node;
  if (semver.satisfies(actual, engines.node, { includePrerelease: true }))
    return true;
  const minimum = semver.minVersion(engines.node)?.version ?? engines.node;
  process.stderr.write(
    `${command} needs Node ${minimum} or newer; this is Node ${actual}. Install a current Node from https://nodejs.org and try again.\n`,
  );
  return false;
}
