// Checks that the title of a pull request, given in the environment variable TITLE,
// is one that semantic-release understands. It becomes the commit message on main, and
// a mistyped one would silently release nothing.
import process from "node:process";

/** The types of the conventionalcommits preset, without its alias "feature". */
const TYPES = [
  "feat",
  "fix",
  "perf",
  "revert",
  "docs",
  "style",
  "chore",
  "refactor",
  "test",
  "build",
  "ci",
];

const title = process.env.TITLE ?? "";
const pattern = new RegExp(`^(${TYPES.join("|")})(\\([^()]+\\))?!?: \\S`);
if (!pattern.test(title)) {
  console.error(
    `The title "${title}" does not have the form "type: description", such as "fix: close the port after a timeout".
The type is one of ${TYPES.join(", ")}.
A breaking change has a "!" before the colon.`,
  );
  process.exitCode = 1;
}
