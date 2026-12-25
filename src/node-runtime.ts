// Nothing may be imported here: an old Node has to reach this refusal before it
// loads any package. test/scaffold.test.mjs holds the floor to the manifest's.
const [major, minor] = [24, 2] as const;

export function supportsHost(command: string): boolean {
  // Installing and building need POSIX process groups and a POSIX npm launcher.
  if (process.platform === "win32") {
    process.stderr.write(
      `${command} does not support Windows yet; run it inside WSL2 (Windows Subsystem for Linux).\n`,
    );
    return false;
  }
  const actual = process.versions.node;
  const [actualMajor = 0, actualMinor = 0] = actual.split(".").map(Number);
  if (actualMajor > major || (actualMajor === major && actualMinor >= minor))
    return true;
  process.stderr.write(
    `${command} needs Node ${String(major)}.${String(minor)}.0 or newer; this is Node ${actual}. Install a current Node from https://nodejs.org and try again.\n`,
  );
  return false;
}
