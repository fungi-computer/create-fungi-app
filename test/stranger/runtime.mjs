import assert from "node:assert/strict";
import { intersects } from "semver";
import process from "node:process";
import { URL } from "node:url";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findPackageJSON } from "node:module";
import { execFile, execFileSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { scaffoldApp } from "create-fungi-app";

const directory = await mkdtemp(join(tmpdir(), "fungi-app-stranger-"));
// The stranger runner installed its complete local tarball closure. Serve those
// same publications to the scaffold's fresh install; npm supplies everything else.
const consumer = JSON.parse(
  await readFile(join(process.cwd(), "package.json"), "utf8"),
);
const archives = new Map();
for (const spec of Object.values(consumer.dependencies)) {
  const path = spec.slice("file:".length);
  const manifest = JSON.parse(
    execFileSync("tar", ["-xOf", path, "package/package.json"], {
      encoding: "utf8",
    }),
  );
  archives.set(manifest.name, { manifest, path });
}
let origin;
// A published package outside the local closure (the scaffold installs
// agar-browser from npm) pins the versions npm serves, so a local publication
// is served alongside the published versions of the same package, never
// instead of them.
async function publishedVersions(url) {
  const reply = await globalThis.fetch(`https://registry.npmjs.org${url}`);
  if (reply.status === 404) return {};
  assert.ok(reply.ok, `npm registry answered ${reply.status} for ${url}`);
  return (await reply.json()).versions ?? {};
}
const registry = createServer(async (request, response) => {
  const name = decodeURIComponent(
    new URL(request.url, "http://localhost").pathname.slice(1),
  );
  if (name.startsWith("tarball/")) {
    const archive = archives.get(name.slice("tarball/".length));
    if (!archive) return response.writeHead(404).end();
    createReadStream(archive.path).pipe(response);
    return;
  }
  const archive = archives.get(name);
  if (!archive)
    return response
      .writeHead(307, { Location: `https://registry.npmjs.org${request.url}` })
      .end();
  const { manifest } = archive;
  const published = await publishedVersions(request.url);
  response.setHeader("content-type", "application/json");
  response.end(
    JSON.stringify({
      name,
      "dist-tags": { latest: manifest.version },
      versions: {
        ...published,
        [manifest.version]: {
          ...manifest,
          dist: { tarball: `${origin}/tarball/${encodeURIComponent(name)}` },
        },
      },
    }),
  );
});
await new Promise((done) => registry.listen(0, "127.0.0.1", done));
origin = `http://127.0.0.1:${registry.address().port}`;
try {
  await scaffoldApp(join(directory, "my-app"));
  const manifest = JSON.parse(
    await readFile(join(directory, "my-app/package.json"), "utf8"),
  );
  const oyster = JSON.parse(
    await readFile(
      findPackageJSON("@fungi.computer/oyster", import.meta.url),
      "utf8",
    ),
  );
  const peers = Object.fromEntries(
    Object.entries(oyster.peerDependencies).filter(
      ([name]) => oyster.peerDependenciesMeta?.[name]?.optional,
    ),
  );
  const generator = JSON.parse(
    await readFile(
      findPackageJSON("create-fungi-app", import.meta.url),
      "utf8",
    ),
  );
  const checkPeers = (consumer) => {
    for (const [name, spec] of Object.entries(peers)) {
      const declared = [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ].flatMap((field) =>
        consumer[field]?.[name] === undefined ? [] : [consumer[field][name]],
      );
      assert.ok(declared.length > 0, `${consumer.name} must declare ${name}`);
      for (const pin of declared)
        assert.ok(
          intersects(pin, spec),
          `${consumer.name}: ${name} ${pin} must intersect ${spec}`,
        );
    }
  };
  checkPeers(generator);
  const cwd = join(directory, "my-app");
  const env = {
    ...process.env,
    HOME: directory,
    npm_config_cache: join(directory, "npm-cache"),
    npm_config_registry: origin,
    WRANGLER_SEND_METRICS: "false",
  };
  const run = promisify(execFile);
  await run(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--install-strategy=nested",
    ],
    { cwd, env, maxBuffer: 8 * 1024 * 1024 },
  );
  await run(
    process.execPath,
    [
      "node_modules/wrangler/bin/wrangler.js",
      "deploy",
      "--dry-run",
      "--config",
      "oyster/wrangler.json",
      "--outdir",
      "worker-output",
    ],
    { cwd, env, maxBuffer: 8 * 1024 * 1024 },
  );
  checkPeers(manifest);
  process.stdout.write(
    `Scaffold fresh npm install and Worker build PASS (${Object.keys(peers).length} published Oyster peers)\n`,
  );
  assert.equal(manifest.name, "my-app");
  assert.equal(manifest.fungi.backendDefinition, "src/backend/methods.ts");
  assert.match(manifest.fungi.appId, /^app_[a-z0-9]{1,63}$/);
} finally {
  await new Promise((done) => registry.close(done));
  await rm(directory, { recursive: true, force: true });
}
