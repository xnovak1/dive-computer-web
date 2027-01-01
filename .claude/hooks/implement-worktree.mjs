// Runs when the user types /implement. Fetches main from GitHub, creates a
// feature branch from it in a new worktree, and tells Claude to work there.
// The checkout the user is in is not touched.
//
// Exit code 2 stops the command and shows the message to the user.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const MAX_SLUG_LENGTH = 50;

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  console.log(prepareWorktree(input.command_args ?? "", input.cwd));
} catch (error) {
  const details = error.stderr?.toString().trim() || error.message;
  console.error(`Could not prepare a worktree for /implement: ${details}`);
  process.exitCode = 2;
}

function prepareWorktree(task, cwd) {
  // The main checkout, also when the session is already in a worktree.
  const root = path.dirname(
    run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd),
  );
  const name = nameTask(task, root);
  const branch = `feat/${name}`;
  const worktree = path.join(root, ".claude", "worktrees", name);

  if (existsSync(worktree)) {
    return instructions(worktree, branch, "It already existed, so continue the work in it.");
  }

  run("git", ["fetch", "origin", "main"], root);
  if (branchExists(branch, root)) {
    run("git", ["worktree", "add", worktree, branch], root);
    return instructions(worktree, branch, "The branch already existed, so continue the work on it.");
  }
  run(
    "git",
    ["worktree", "add", "--no-track", "-b", branch, worktree, "origin/main"],
    root,
  );
  return instructions(worktree, branch, "The branch starts at the latest main.");
}

/** Names the work after its issue, or after the text if there is no issue. */
function nameTask(task, root) {
  const issue = /(?:\/issues\/|#|^\s*)(\d+)\b/.exec(task)?.[1];
  if (!issue) {
    return slugify(task) || `task-${Date.now()}`;
  }
  try {
    const title = run(
      "gh",
      ["issue", "view", issue, "--json", "title", "--jq", ".title"],
      root,
    );
    return `${issue}-${slugify(title)}`;
  } catch {
    // The title only makes the name readable.
    return `issue-${issue}`;
  }
}

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/^-+|-+$/g, "");
}

function branchExists(branch, root) {
  return run("git", ["branch", "--list", branch], root) !== "";
}

function instructions(worktree, branch, state) {
  return [
    `The user's /implement hook prepared a git worktree for this task on the branch ${branch}: ${worktree}`,
    state,
    `Before anything else, call the EnterWorktree tool with the path ${worktree} and do all the work in that worktree. "The current branch" means ${branch}.`,
    "A new worktree has no node_modules, no libdivecomputer sources and no WebAssembly build. Set them up as CONTRIBUTING.md describes when you need them. All worktrees share one Emscripten installation per version, so the build only downloads it if that version is new.",
    "Do not link folders from another checkout into the worktree, because removing the worktree would delete their contents.",
  ].join("\n");
}

function run(command, args, cwd) {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
