// Runs inside a clean container, beside the packed packages and nothing else:
// the steps of the Build an App guide, exactly as a new customer types them.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { signalProcessGroup } from "../../../tooling/proof-runner/process-group.mjs";
import { packedRegistry } from "./packed-registry.mjs";

const { console, fetch } = globalThis;
const { origin: registry, server } = await packedRegistry("/proof/archives");
const env = {
  ...process.env,
  npm_config_registry: registry,
  npm_config_yes: "true",
  npm_config_update_notifier: "false",
  // The image's own global directory belongs to root.
  npm_config_prefix: join(homedir(), "global"),
  PATH: `${join(homedir(), "global/bin")}:${process.env.PATH}`,
  WRANGLER_SEND_METRICS: "false",
};
const app = join(homedir(), "my-app");

const options = (cwd = app, extra = {}) => ({
  cwd,
  env: { ...env, ...extra },
  stdio: ["ignore", "pipe", "pipe"],
  detached: true,
});

function watch(child) {
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => {
      output += chunk;
    });
  const exit = new Promise((done, reject) => {
    child.once("error", reject);
    child.once("close", done);
  });
  return { child, exit, output: () => output };
}
async function finish(child) {
  const started = Date.now();
  const task = watch(child);
  const code = await task.exit;
  console.log(
    `${child.spawnargs.join(" ")}: exit ${code}, ${Math.round((Date.now() - started) / 1000)} s`,
  );
  return { code, output: task.output() };
}
async function succeed(child) {
  const result = await finish(child);
  assert.equal(result.code, 0, result.output);
  return result.output;
}
const npmVersion = async () =>
  (await succeed(spawn("npm", ["--version"], options(homedir())))).trim();
const createApp = () =>
  spawn("npm", ["create", "fungi-app@latest", "my-app"], options(homedir()));
const buildApp = () => spawn("npm", ["run", "build"], options());
async function startDev(port) {
  const dev = watch(
    spawn("npm", ["run", "dev", "--", "--port", port], options()),
  );
  for (let attempt = 0; !dev.output().includes("App ready at"); attempt++) {
    assert.ok(attempt < 480 && dev.child.exitCode === null, dev.output());
    await delay(500);
  }
  console.log(`npm run dev on port ${port}: ready`);
  return dev;
}
const callGreet = (origin, installation, headers = {}) =>
  fetch(`${origin}/apps/${installation}/methods/greet`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ name: "Oyster" }),
  });
async function greet(origin, installation, headers) {
  const response = await callGreet(origin, installation, headers);
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { message: "Hello, Oyster!" });
}

const bundled = await npmVersion();
console.log(`Node ${process.versions.node}, npm ${bundled}`);

if (process.argv[2] === "--journey=refused") {
  // This Node is too old for Oyster: the first command must say so.
  // Each starts when its turn comes: an exit nobody listens for yet is lost.
  const appCommand = () =>
    spawn(
      "npm",
      ["exec", "--yes", "--package=create-fungi-app@latest", "--", "fungi-app"],
      options(homedir()),
    );
  for (const [command, start] of [
    ["create-fungi-app", createApp],
    ["fungi-app", appCommand],
  ]) {
    const refused = await finish(start());
    assert.notEqual(refused.code, 0);
    assert.match(
      refused.output,
      new RegExp(
        `${command} needs Node 24\\.2\\.0 or newer; this is Node [\\d.]+\\. Install a current Node from https://nodejs\\.org and try again\\.`,
        "u",
      ),
    );
  }
} else {
  assert.notEqual(bundled, "11.19.0", "Use an image whose npm is not the pin");
  await succeed(createApp());

  const origin = "http://127.0.0.1:61347";
  const dev = await startDev("61347");
  await greet(origin, "app");

  const releases = [];
  for (const version of [bundled, "11.19.0", "10.9.9"]) {
    if (version !== bundled)
      await succeed(
        spawn("npm", ["install", "--global", `npm@${version}`], options()),
      );
    assert.equal(await npmVersion(), version);
    await succeed(buildApp());
    const release = JSON.parse(
      await readFile(join(app, "dist/release.json"), "utf8"),
    );
    // The reference is a fresh storage name; the digest covers the content.
    const { artifactDigest, provenance } = release.artifact;
    releases.push({ artifactDigest, provenance });
  }
  // Whatever npm the customer has, the same source gives the same Release.
  console.log(JSON.stringify(releases[0]));
  assert.deepEqual(releases[1], releases[0]);
  assert.deepEqual(releases[2], releases[0]);

  const key = /^OYSTER_OWNER_KEY=(.+)$/mu.exec(
    await readFile(join(app, ".botanical/dev/.dev.vars"), "utf8"),
  )?.[1];
  await succeed(
    spawn(
      "npx",
      [
        "@fungi.computer/oyster",
        "install",
        "./dist",
        "--installation-id",
        "published",
        // A person answers this question in the terminal.
        "--yes",
      ],
      options(app, { OYSTER_URL: origin, OYSTER_OWNER_KEY: key }),
    ),
  );
  await greet(origin, "published");

  // An App made with the first template keeps building after its owner updates
  // only our packages: it still pins the Vite that template gave it.
  const manifestPath = join(app, "package.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  assert.notEqual(manifest.devDependencies.vite, "8.2.2");
  manifest.devDependencies.vite = "8.2.2";
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  await succeed(spawn("npm", ["install"], options()));
  await succeed(buildApp());
  await succeed(
    spawn(
      "npx",
      [
        "@fungi.computer/oyster",
        "install",
        "./dist",
        "--installation-id",
        "first-template",
        "--yes",
      ],
      options(app, { OYSTER_URL: origin, OYSTER_OWNER_KEY: key }),
    ),
  );
  await greet(origin, "first-template");
  // Ctrl-C in a terminal reaches npm and everything it started.
  signalProcessGroup(dev.child.pid, "SIGINT");
  await dev.exit;

  // Another port serves the same local data: what was installed still answers.
  const moved = "http://127.0.0.1:61348";
  const second = await startDev("61348");
  for (const installation of ["app", "published", "first-template"])
    await greet(moved, installation, { Origin: moved });
  const host = await fetch(`${moved}/apps/published/`);
  assert.equal(host.status, 200);
  assert.doesNotMatch(host.headers.get("content-security-policy"), /:61347/u);
  // Whatever runs on the old port now is another program, not this Oyster.
  const stranger = await callGreet(moved, "app", { Origin: origin });
  assert.equal(stranger.status, 403, await stranger.text());
  signalProcessGroup(second.child.pid, "SIGINT");
  await second.exit;

  // A failure names its reason and the next step, not only that it failed.
  const lock = await readFile(join(app, "package-lock.json"), "utf8");
  await rm(join(app, "package-lock.json"));
  const unlocked = await finish(buildApp());
  console.log(unlocked.output);
  assert.notEqual(unlocked.code, 0);
  assert.match(unlocked.output, /App command failed\.\s[\s\S]*npm install/u);
  await writeFile(join(app, "package-lock.json"), lock);
  const page = join(app, "src/App.tsx");
  await writeFile(page, `${await readFile(page, "utf8")}\nconst broken = ;\n`);
  const broken = await finish(buildApp());
  console.log(broken.output);
  assert.notEqual(broken.code, 0);
  assert.match(broken.output, /Unexpected token \(src\/App\.tsx:\d+:\d+\)/u);
}
server.close();
console.log("PASS");
