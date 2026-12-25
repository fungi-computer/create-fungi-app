import process from "node:process";
import { URL } from "node:url";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
test("the scaffold supports the same Node releases as Oyster", async () => {
  const manifest = async (path) =>
    JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
  assert.equal(
    (await manifest("../package.json")).engines.node,
    (await manifest("../../oyster/package.json")).engines.node,
  );
});

test("the entries refuse below exactly the manifest's Node floor", async () => {
  const { engines } = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  const [, major, minor] = engines.node.match(/^>=(\d+)\.(\d+)$/u);
  const source = await readFile(
    new URL("../src/node-runtime.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, new RegExp(`= \\[${major}, ${minor}\\] as const;`, "u"));
});

for (const command of ["cli", "app-cli"]) {
  test(`${command} checks Node before loading the command`, () => {
    const entry = new URL(`../src/${command}.ts`, import.meta.url);
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        "--input-type=module",
        "--eval",
        `Object.defineProperty(process.versions, "node", { value: "24.1.0" });
         // An old Node may not load any package before it is refused.
         const { registerHooks } = await import("node:module");
         registerHooks({
           resolve(specifier, context, next) {
             if (!/^(?:node:|file:|\\.)/u.test(specifier))
               throw new Error(\`loaded \${specifier} before the Node check\`);
             return next(specifier, context);
           },
         });
         await import(${JSON.stringify(entry.href)});`,
        "--",
        "--help",
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /needs Node 24\.2\.0 or newer; this is Node 24\.1\.0\./u,
    );
    assert.equal(result.stdout, "");
  });
}

for (const command of ["cli", "app-cli"]) {
  test(`${command} refuses Windows with the real reason`, () => {
    const entry = new URL(`../src/${command}.ts`, import.meta.url);
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        "--input-type=module",
        "--eval",
        `Object.defineProperty(process, "platform", { value: "win32" });
         await import(${JSON.stringify(entry.href)});`,
        "--",
        "--help",
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /does not support Windows yet; run it inside WSL/u,
    );
    assert.equal(result.stdout, "");
  });
}

test("a named project scaffolds without a terminal and preserves existing files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "create-fungi-app-"));
  try {
    const run = () =>
      spawnSync(
        process.execPath,
        ["--import", import.meta.resolve("tsx"), cli, "my-app", "--no-install"],
        {
          cwd: directory,
          encoding: "utf8",
          env: { PATH: process.env.PATH, HOME: directory },
        },
      );
    const result = run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const project = join(directory, "my-app");
    const manifest = JSON.parse(
      await readFile(join(project, "package.json"), "utf8"),
    );
    assert.equal(manifest.name, "my-app");
    assert.match(
      manifest.dependencies["@fungi.computer/agar-browser"],
      /^\d+\.\d+\.\d+$/,
    );
    assert.match(
      await readFile(join(project, "src/main.tsx"), "utf8"),
      /@fungi\.computer\/agar-browser/,
    );
    assert.equal(manifest.fungi.backendDefinition, "src/backend/methods.ts");
    assert.equal(manifest.fungi.backendDeclaration, undefined);
    assert.deepEqual(manifest.fungi.app.capabilities, []);
    assert.equal(manifest.fungi.build.kind, "source-html");
    assert.equal(manifest.fungi.build.entry, "index.html");
    assert.equal(manifest.fungi.build.backend.entry, "src/backend/index.ts");
    assert.ok(manifest.scripts.dev);
    assert.ok(manifest.scripts.build);
    const original = await readFile(join(project, "src/App.tsx"), "utf8");
    assert.notEqual(run().status, 0);
    assert.equal(
      await readFile(join(project, "src/App.tsx"), "utf8"),
      original,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a failed build names npm's reason and the next step", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fungi-app-unlocked-"));
  try {
    const created = spawnSync(
      process.execPath,
      ["--import", import.meta.resolve("tsx"), cli, "my-app", "--no-install"],
      { cwd: directory, encoding: "utf8", env: { PATH: process.env.PATH } },
    );
    assert.equal(created.status, 0, created.stdout + created.stderr);
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        fileURLToPath(new URL("../src/app-cli.ts", import.meta.url)),
        "build",
      ],
      {
        cwd: join(directory, "my-app"),
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: directory },
      },
    );
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 1, output);
    assert.match(output, /package-lock\.json/u);
    assert.match(output, /Run npm install in the App's directory/u);
    assert.ok(!output.includes(directory), output);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a failed App command exits without publishing private filesystem details", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fungi-app-private-path-"));
  try {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        fileURLToPath(new URL("../src/app-cli.ts", import.meta.url)),
        "build",
      ],
      {
        cwd: directory,
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: directory },
      },
    );
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 1);
    assert.match(output, /App command failed\./);
    assert.match(output, /Run this in your App's directory/u);
    assert.ok(
      !output.includes(directory),
      "Underlying filesystem paths must stay out of command output",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("App build uses the recipe in the working package manifest", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fungi-app-recipe-"));
  try {
    await writeFile(
      join(directory, "package.json"),
      JSON.stringify({
        name: "manifest-recipe",
        fungi: {
          appId: "app_manifestrecipe",
          build: {
            kind: "bundled-html",
            entry: "bundle/index.html",
            assetBase: "./",
            assets: {
              maxManifestBytes: 1024,
              maxObjects: 2,
              maxObjectBytes: 1024,
              maxTotalBytes: 1048576,
            },
            backend: null,
            maxOutputBytes: 1048576,
          },
        },
      }),
    );
    await mkdir(join(directory, "bundle"));
    await writeFile(
      join(directory, "bundle/index.html"),
      "<!doctype html><title>Manifest-owned page</title>",
    );
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        fileURLToPath(new URL("../src/app-cli.ts", import.meta.url)),
        "build",
      ],
      {
        cwd: directory,
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: directory },
      },
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const release = JSON.parse(
      await readFile(join(directory, "dist/release.json"), "utf8"),
    );
    assert.equal(release.appId, "app_manifestrecipe");
    const artifactDirectory = join(directory, "dist/artifacts");
    const artifacts = await Promise.all(
      (await readdir(artifactDirectory)).map((name) =>
        readFile(join(artifactDirectory, name), "utf8"),
      ),
    );
    assert.ok(
      artifacts.some((content) => content.includes("Manifest-owned page")),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

for (const { args, message } of [
  {
    args: ["My-App", "--no-install"],
    message:
      "Choose a directory with a valid npm package name, such as my-app.",
  },
  {
    args: ["one", "two", "--no-install"],
    message: "Provide one project directory, such as my-app.",
  },
  {
    args: ["--wat"],
    message: "Unknown option. Run create-fungi-app --help for usage.",
  },
  {
    args: [],
    message:
      "Provide a project directory when running without a terminal: npm create fungi-app@latest my-app",
  },
]) {
  test(`invalid initializer input explains how to continue: ${JSON.stringify(args)}`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "fungi-app-input-"));
    try {
      const result = spawnSync(
        process.execPath,
        ["--import", import.meta.resolve("tsx"), cli, ...args],
        {
          cwd: directory,
          encoding: "utf8",
          env: { PATH: process.env.PATH, HOME: directory },
        },
      );
      assert.equal(result.status, 1);
      const output = result.stdout + result.stderr;
      assert.ok(output.includes(message), output);
      assert.ok(!output.includes(directory), output);
      assert.deepEqual(await readdir(directory), []);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}

test("the scaffolded Oyster Worker exports and binds everything createOysterWorker serves", async () => {
  const directory = await mkdtemp(join(tmpdir(), "create-fungi-app-oyster-"));
  try {
    const result = spawnSync(
      process.execPath,
      ["--import", import.meta.resolve("tsx"), cli, "my-app", "--no-install"],
      {
        cwd: directory,
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: directory },
      },
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const worker = await readFile(
      join(directory, "my-app/oyster/worker.ts"),
      "utf8",
    );
    const config = JSON.parse(
      await readFile(join(directory, "my-app/oyster/wrangler.json"), "utf8"),
    );
    const classes = ["OysterRegistry", "OysterInstance", "OysterMcp"];
    for (const name of [
      ...classes,
      "OysterBinding",
      "OysterInstallationExecutor",
    ])
      assert.match(worker, new RegExp(`\\b${name},`), `${name} export`);
    const bindings = Object.fromEntries(
      config.durable_objects.bindings.map((b) => [b.name, b.class_name]),
    );
    assert.deepEqual(bindings, {
      MCP: "OysterMcp",
      REGISTRY: "OysterRegistry",
      INSTANCES: "OysterInstance",
    });
    assert.deepEqual(
      config.migrations.flatMap((m) => m.new_sqlite_classes).sort(),
      [...classes].sort(),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
