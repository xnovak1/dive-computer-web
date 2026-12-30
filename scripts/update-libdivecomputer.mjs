// Opens a pull request that updates libdivecomputer to the newest commit on its
// main branch, or updates the one that is already open. Run by the weekly job in
// .github/workflows/update-libdivecomputer.yml.
import { execFileSync } from "node:child_process";

const SUBMODULE = "libdivecomputer";
const SUBMODULE_URL = "https://github.com/libdivecomputer/libdivecomputer";
const BRANCH = "update-libdivecomputer";

git("fetch", "--quiet", "origin", "main");
git("submodule", "--quiet", "update", "--init", "--remote", SUBMODULE);

const pinned = git("rev-parse", `origin/main:${SUBMODULE}`);
const newest = git("-C", SUBMODULE, "rev-parse", "HEAD");
const pullRequest = findOpenPullRequest();
if (pullRequest) {
  git("fetch", "--quiet", "origin", `+${BRANCH}:refs/remotes/origin/${BRANCH}`);
}
if (git("-C", SUBMODULE, "rev-list", `${pinned}..${newest}`) === "") {
  console.log("libdivecomputer has no new commits.");
} else if (
  pullRequest &&
  git("rev-parse", `origin/${BRANCH}:${SUBMODULE}`) === newest
) {
  console.log("The open pull request already has the newest commit.");
} else {
  update();
}

function update() {
  const { title, body } = describeUpdate();
  if (pullRequest) {
    // Someone may have pushed to the branch, for example to adapt our code, so its
    // commits are kept. CI runs on the branch alone, so it also needs the newest main.
    git("checkout", "--quiet", "-B", BRANCH, `origin/${BRANCH}`);
    git("merge", "--quiet", "--no-edit", "origin/main");
  } else {
    git("checkout", "--quiet", "-B", BRANCH, "origin/main");
  }
  git("add", SUBMODULE);
  git("commit", "--quiet", "-m", title);

  if (pullRequest) {
    git("push", "--quiet", "origin", BRANCH);
    // Not `gh pr edit`, which also reads projects and reviewers, for which a
    // workflow token may lack the permission.
    gh(
      ...["api", "--method", "PATCH"],
      `repos/{owner}/{repo}/pulls/${pullRequest.number}`,
      ...["--raw-field", `title=${title}`, "--raw-field", `body=${body}`],
    );
  } else {
    // Replaces what a closed pull request may have left behind.
    git("push", "--quiet", "--force", "origin", BRANCH);
    gh(
      ...["pr", "create", "--head", BRANCH, "--base", "main"],
      ...["--title", title, "--body", body],
    );
  }
  // GitHub does not start CI by itself for a pull request from a workflow token,
  // but it does let that token start a workflow.
  gh("workflow", "run", "ci.yml", "--ref", BRANCH);
}

function findOpenPullRequest() {
  const pullRequests = JSON.parse(
    gh(
      ...["pr", "list", "--state", "open", "--head", BRANCH, "--base", "main"],
      ...["--json", "number,isCrossRepository"],
    ),
  );
  // A fork can have a branch with the same name.
  return pullRequests.find(({ isCrossRepository }) => !isCrossRepository);
}

/**
 * The title is also the commit message, from which semantic-release works out the
 * next version. GitHub uses it for the commit on main too.
 */
function describeUpdate() {
  const before = readModels(pinned);
  const after = readModels(newest);
  const added = after.filter((model) => !before.includes(model));
  const removed = before.filter((model) => !after.includes(model));

  const type = added.length > 0 ? "feat" : "fix";
  const body = [
    `Updates libdivecomputer from ${pinned.slice(0, 7)} to ${newest.slice(0, 7)} ([all changes](${SUBMODULE_URL}/compare/${pinned}...${newest})).`,
    `### New commits\n\n${listCommits()}`,
    ...(added.length > 0 ? [`### Added models\n\n${list(added)}`] : []),
    ...(removed.length > 0 ? [`### Removed models\n\n${list(removed)}`] : []),
    ...(added.length + removed.length === 0
      ? ["No models were added or removed."]
      : []),
  ].join("\n\n");
  return {
    title: `${type}: update libdivecomputer to ${newest.slice(0, 7)}`,
    body,
  };
}

function listCommits() {
  const log = git(
    ...["-C", SUBMODULE, "log", "--reverse", "--format=%H %s"],
    `${pinned}..${newest}`,
  );
  return list(
    log.split("\n").map((line) => {
      const [commit] = line.split(" ", 1);
      // As code, so that GitHub does not link numbers to issues in this
      // repository or notify people.
      const subject = line.slice(commit.length + 1).replaceAll("`", "'");
      return `[${commit.slice(0, 7)}](${SUBMODULE_URL}/commit/${commit}) \`${subject}\``;
    }),
  );
}

/** Reads the names of the models from the table in libdivecomputer's sources. */
function readModels(commit) {
  const source = git("-C", SUBMODULE, "show", `${commit}:src/descriptor.c`);
  const rows = source.matchAll(
    /\{\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*DC_FAMILY_/g,
  );
  const models = Array.from(rows, ([, vendor, product]) =>
    `${vendor} ${product}`.trim(),
  );
  if (models.length === 0) {
    throw new Error(`No models found in src/descriptor.c of ${commit}`);
  }
  return models;
}

function list(items) {
  return items.map((item) => `- ${item}`).join("\n");
}

function gh(...args) {
  return run("gh", args);
}

function git(...args) {
  return run("git", args);
}

/** Runs a command and returns its output. */
function run(command, args) {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}
