// Opens a pull request that updates libdivecomputer to the newest commit on its
// main branch, or updates the one that is already open. Run by the weekly job in
// .github/workflows/update-libdivecomputer.yml.
import { execFileSync } from "node:child_process";

const SUBMODULE = "libdivecomputer";
const SUBMODULE_URL = "https://github.com/libdivecomputer/libdivecomputer";
const BRANCH = "update-libdivecomputer";
const CI_WORKFLOW = "ci.yml";

git("fetch", "--quiet", "origin", "main");
git("submodule", "--quiet", "update", "--init", "--remote", SUBMODULE);

const pinned = git("rev-parse", `origin/main:${SUBMODULE}`);
const newest = git("-C", SUBMODULE, "rev-parse", "HEAD");
if (git("-C", SUBMODULE, "rev-list", `${pinned}..${newest}`) === "") {
  console.log("libdivecomputer has no new commits.");
} else {
  // Each step only does what is missing, so that a run also completes what an
  // earlier one could not finish.
  const description = describeUpdate();
  const pullRequest = findOpenPullRequest();
  if (pullRequest) {
    updateBranch(description.title);
    updateDescription(pullRequest, description);
  } else {
    createBranch(description.title);
    createPullRequest(description);
  }
  startCi();
}

function createBranch(title) {
  git("checkout", "--quiet", "-B", BRANCH, "origin/main");
  commitUpdate(title);
  // A closed pull request may have left its branch behind. It is deleted instead of
  // overwritten, because a workflow token may not be allowed to push the workflow
  // files that changed on main since then to an existing branch.
  if (git("ls-remote", "origin", `refs/heads/${BRANCH}`) !== "") {
    git("push", "--quiet", "origin", "--delete", BRANCH);
  }
  git("push", "--quiet", "origin", BRANCH);
}

/**
 * Someone may have pushed to the branch, for example to adapt our code, so its
 * commits are kept.
 */
function updateBranch(title) {
  const remoteBranch = `origin/${BRANCH}`;
  git("fetch", "--quiet", "origin", `+${BRANCH}:refs/remotes/${remoteBranch}`);
  git("checkout", "--quiet", "-B", BRANCH, remoteBranch);
  if (git("rev-parse", `${remoteBranch}:${SUBMODULE}`) === newest) return;
  // CI runs on the branch alone, so it also needs the newest main. But a workflow
  // token may not be allowed to push the workflow files that changed there.
  const changedWorkflows = git(
    ...["diff", "--name-only", `${remoteBranch}...origin/main`],
    ...["--", ".github/workflows"],
  );
  if (changedWorkflows === "") {
    git("merge", "--quiet", "--no-edit", "origin/main");
  } else {
    console.log("Not merging main, because workflow files changed there.");
  }
  commitUpdate(title);
  git("push", "--quiet", "origin", BRANCH);
}

function commitUpdate(title) {
  git("add", SUBMODULE);
  git("commit", "--quiet", "-m", title);
}

function findOpenPullRequest() {
  const pullRequests = JSON.parse(
    gh(
      ...["pr", "list", "--state", "open", "--head", BRANCH, "--base", "main"],
      ...["--json", "number,isCrossRepository,title,body"],
    ),
  );
  // A fork can have a branch with the same name.
  return pullRequests.find(({ isCrossRepository }) => !isCrossRepository);
}

function createPullRequest({ title, body }) {
  gh(
    ...["pr", "create", "--head", BRANCH, "--base", "main"],
    ...["--title", title, "--body", body],
  );
}

function updateDescription(pullRequest, { title, body }) {
  if (pullRequest.title === title && pullRequest.body === body) return;
  // Not `gh pr edit`, which also reads projects and reviewers, for which a
  // workflow token may lack the permission.
  gh(
    ...["api", "--method", "PATCH"],
    `repos/{owner}/{repo}/pulls/${pullRequest.number}`,
    ...["--raw-field", `title=${title}`, "--raw-field", `body=${body}`],
  );
}

/**
 * GitHub only creates a CI run that waits for approval for a pull request from a
 * workflow token, but it does let that token start a workflow.
 */
function startCi() {
  const runs = JSON.parse(
    gh(
      ...["run", "list", "--workflow", CI_WORKFLOW],
      ...["--commit", git("rev-parse", "HEAD"), "--json", "conclusion"],
    ),
  );
  if (runs.some(({ conclusion }) => conclusion !== "action_required")) return;
  gh("workflow", "run", CI_WORKFLOW, "--ref", BRANCH);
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
    `Updates libdivecomputer from ${shorten(pinned)} to ${shorten(newest)} ([all changes](${SUBMODULE_URL}/compare/${pinned}...${newest})).`,
    `### New commits\n\n${listCommits()}`,
    ...(added.length > 0
      ? [`### Added models\n\n${toMarkdownList(added)}`]
      : []),
    ...(removed.length > 0
      ? [`### Removed models\n\n${toMarkdownList(removed)}`]
      : []),
    ...(added.length + removed.length === 0
      ? ["No models were added or removed."]
      : []),
  ].join("\n\n");
  return {
    title: `${type}: update libdivecomputer to ${shorten(newest)}`,
    body,
  };
}

function listCommits() {
  const log = git(
    ...["-C", SUBMODULE, "log", "--reverse", "--format=%H %s"],
    `${pinned}..${newest}`,
  );
  return toMarkdownList(
    log.split("\n").map((line) => {
      const [commit] = line.split(" ", 1);
      // As code, so that GitHub does not link numbers to issues in this
      // repository or notify people.
      const subject = line.slice(commit.length + 1).replaceAll("`", "'");
      return `[${shorten(commit)}](${SUBMODULE_URL}/commit/${commit}) \`${subject}\``;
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

function shorten(commit) {
  return commit.slice(0, 7);
}

function toMarkdownList(items) {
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
