import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { URL } from "node:url";

/**
 * A read-only npm registry on this machine that serves the exact packed
 * packages and sends every other request to npm. npm itself still owns
 * resolution, installation and initializer dispatch.
 */
export async function packedRegistry(directory) {
  const archives = new Map();
  for (const filename of await readdir(directory)) {
    if (!filename.endsWith(".tgz")) continue;
    const path = join(directory, filename);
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
  }
  for (const name of ["create-fungi-app", "@fungi.computer/oyster"])
    if (!archives.has(name)) throw new Error(`${name} is not packed`);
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
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, server };
}
