import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, rmSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { URL } from "node:url";

const { fetch } = globalThis;

/**
 * A read-only npm registry on this machine that serves the exact packed
 * packages and sends every other request to npm. npm itself still owns
 * resolution, installation and initializer dispatch.
 */
export async function packedRegistry(directory) {
  const archives = new Map();
  const add = async (path, filename) => {
    const manifest = JSON.parse(
      execFileSync("tar", ["-xOf", path, "package/package.json"], {
        encoding: "utf8",
      }),
    );
    if (manifest.private) throw new Error(`${manifest.name} is private`);
    archives.set(manifest.name, {
      manifest,
      path,
      filename,
      integrity: `sha512-${createHash("sha512")
        .update(await readFile(path))
        .digest("base64")}`,
    });
  };
  for (const filename of await readdir(directory))
    if (filename.endsWith(".tgz"))
      await add(join(directory, filename), filename);
  for (const name of ["create-fungi-app", "@fungi.computer/oyster"])
    if (!archives.has(name)) throw new Error(`${name} is not packed`);
  const stubs = await mkdtemp(join(tmpdir(), "native-stubs-"));
  await addUnpublishedNatives(archives, stubs, add);
  let origin;
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname,
    );
    const tarball = [...archives.values()].find(
      (archive) => pathname === `/tarballs/${archive.filename}`,
    );
    if (tarball) {
      response.setHeader("Content-Type", "application/octet-stream");
      createReadStream(tarball.path).pipe(response);
      return;
    }
    const archive = archives.get(pathname.slice(1));
    if (!archive) {
      response
        .writeHead(307, {
          Location: `https://registry.npmjs.org${request.url}`,
        })
        .end();
      return;
    }
    const { manifest, integrity, filename } = archive;
    response.setHeader("Content-Type", "application/json");
    response.end(
      JSON.stringify({
        name: manifest.name,
        "dist-tags": { latest: manifest.version },
        versions: {
          [manifest.version]: {
            ...manifest,
            dist: { integrity, tarball: `${origin}/tarballs/${filename}` },
          },
        },
      }),
    );
  });
  server.once("close", () => rmSync(stubs, { recursive: true, force: true }));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, server };
}

/**
 * Before a release, Oyster pins Spore natives that npm does not have yet. npm
 * drops those from the lockfile and `npm ci` then refuses it. The App never
 * runs them, so an empty package for the same platform stands in. A native that
 * was packed here, or that npm already serves, is never replaced.
 */
async function addUnpublishedNatives(archives, stubs, add) {
  const prefix = "@fungi.computer/spore-native-";
  const { optionalDependencies = {} } = archives.get(
    "@fungi.computer/oyster",
  ).manifest;
  for (const [name, version] of Object.entries(optionalDependencies)) {
    if (!name.startsWith(prefix) || archives.has(name)) continue;
    const published = await fetch(
      `https://registry.npmjs.org/${name}/${version}`,
    );
    if (published.ok) continue;
    if (published.status !== 404)
      throw new Error(
        `npm answered ${published.status} for ${name}@${version}`,
      );
    const platform = name.slice(prefix.length);
    const [os, cpu] = platform.split("-");
    const root = join(stubs, platform);
    await mkdir(join(root, "package"), { recursive: true });
    await writeFile(
      join(root, "package/package.json"),
      JSON.stringify({ name, version, os: [os], cpu: [cpu] }),
    );
    const filename = `native-stub-${platform}.tgz`;
    execFileSync("tar", ["-czf", join(root, filename), "-C", root, "package"]);
    await add(join(root, filename), filename);
    process.stdout.write(`${name}@${version} is not on npm: serving a stub\n`);
  }
}
