import { homedir, tmpdir } from "node:os";
import { sep } from "node:path";
import {
  AppPublisherError,
  type AppPublisherStage,
} from "@fungi.computer/oyster/build";

/** A refusal this package words itself: what went wrong and what to do next. */
export class CommandError extends Error {}

const stageReasons = {
  configuration:
    "The fungi.build settings in package.json can't be built. Compare them with a new App from npm create fungi-app@latest.",
  source: "The App's files could not be read.",
  build: "The App did not compile.",
  artifact:
    "The finished build could not be saved. Check that the disk has space and that you can write in this directory.",
  release:
    "The finished build could not be recorded. Check that the disk has space and that you can write in this directory.",
} satisfies Record<AppPublisherStage, string>;

const connectionCodes = new Set<unknown>([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
]);

function nextStep(cause: Error): string | null {
  const code = "code" in cause ? cause.code : undefined;
  if (code === "ENOENT" && "syscall" in cause) {
    const program = /^spawn (.+)$/u.exec(String(cause.syscall))?.[1];
    if (program === "git" || program === "npm")
      return `Install ${program === "git" ? "Git (https://git-scm.com)" : "npm (it comes with Node, https://nodejs.org)"}, then try again.`;
    if (program !== undefined)
      return "Run npm install in the App's directory, then try again.";
    return "Run this in your App's directory, the one with its package.json.";
  }
  if (code === "ENOSPC") return "Free some disk space, then try again.";
  if (code === "EACCES" || code === "EPERM")
    return "Check that you may read and write in this directory, then try again.";
  // npm's own codes, which Oyster's builder passes on.
  if (code === "EUSAGE")
    return "Run npm install in the App's directory to update package-lock.json, then try again.";
  if (connectionCodes.has(code))
    return "Check your internet connection, then try again.";
  return null;
}

/**
 * The real reason a command failed, with the next step when one is known.
 * Output gets pasted into issues, so personal directories are shortened.
 */
export function describeFailure(cause: unknown, root: string): string {
  // Oyster's builder wraps the real reason in the stage that hit it.
  let reason = cause;
  while (reason instanceof AppPublisherError)
    reason = reason.cause ?? stageReasons[reason.stage];
  if (!(reason instanceof Error)) return shorten(String(reason), root);
  const message = shorten(
    reason.message.trim().replace(/^HTML command exited \d+: /u, "") ||
      reason.name,
    root,
  );
  if (reason instanceof CommandError) return message;
  const next = nextStep(reason);
  return next === null ? message : `${message}\n${next}`;
}

function shorten(text: string, root: string): string {
  const temporary = tmpdir().replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return text
    .replaceAll(
      new RegExp(
        `(?:/private)?${temporary}/app-publisher-[^/\\s]+/(?:source/)?`,
        "gu",
      ),
      "",
    )
    .replaceAll(`${root}${sep}`, "")
    .replaceAll(root, "this directory")
    .replaceAll(homedir(), "~");
}
