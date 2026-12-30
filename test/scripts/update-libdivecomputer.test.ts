import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

const BRANCH = "update-libdivecomputer";
const SCRIPT = path.resolve("scripts/update-libdivecomputer.mjs");
const FAKE_GH = path.resolve("test/scripts/fake-gh.mjs");

interface PullRequest {
  number: number;
  state: "OPEN" | "CLOSED";
  isCrossRepository: boolean;
  headRefName: string;
  baseRefName: string;
  title: string;
  body: string;
}

interface GitHubState {
  pullRequests: PullRequest[];
  workflowRuns: { workflow: string; commit: string; conclusion: string }[];
  /** The commands that fail the next time they are used. */
  failures?: string[];
}

/**
 * A workflow token may not change workflow files. GitHub does not document whether
 * that includes changes that are already on main, so this assumes that it does.
 */
const REFUSE_WORKFLOW_CHANGES = `#!/bin/sh
[ -n "$GITHUB_ACTIONS" ] || exit 0
while read -r old new ref; do
  case "$old$new" in *0000000000000000000000000000000000000000*) continue ;; esac
  git diff --quiet "$old" "$new" -- .github/workflows || {
    echo "refusing to allow a GitHub App to create or update workflow" >&2
    exit 1
  }
done
`;

let dir: string;
let env: NodeJS.ProcessEnv;

// The fake gh is a script with a shebang, which Windows cannot start. The script
// under test only runs on Linux, in GitHub Actions.
describe.skipIf(process.platform === "win32")("the weekly update", () => {
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "update-libdivecomputer-"));
    env = {
      PATH: `${dir}/bin:${process.env.PATH}`,
      HOME: dir,
      FAKE_GH_STATE: `${dir}/github.json`,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Owner",
      GIT_AUTHOR_EMAIL: "owner@example.com",
      GIT_COMMITTER_NAME: "Owner",
      GIT_COMMITTER_EMAIL: "owner@example.com",
    };
    mkdirSync(`${dir}/bin`);
    writeFileSync(
      `${dir}/bin/gh`,
      `#!/bin/sh\nexec "${process.execPath}" "${FAKE_GH}" "$@"\n`,
    );
    chmodSync(`${dir}/bin/gh`, 0o755);
    writeGitHub({ pullRequests: [], workflowRuns: [] });

    git(dir, "config", "--global", "protocol.file.allow", "always");
    git(dir, "config", "--global", "init.defaultBranch", "main");
    git(dir, "init", "--quiet", "--initial-branch=master", "upstream");
    commitUpstream("Initial import", ["Shearwater Peregrine", "Suunto Vyper"]);

    git(dir, "init", "--quiet", "--bare", "origin.git");
    writeFileSync(
      `${dir}/origin.git/hooks/pre-receive`,
      REFUSE_WORKFLOW_CHANGES,
    );
    chmodSync(`${dir}/origin.git/hooks/pre-receive`, 0o755);
    git(dir, "clone", "--quiet", "origin.git", "maintainer");
    git(
      `${dir}/maintainer`,
      ...["submodule", "--quiet", "add", "--branch", "master"],
      ...[`${dir}/upstream`, "libdivecomputer"],
    );
    commitAsMaintainer("main", "README.md", "First version");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("does nothing when libdivecomputer has no new commits", () => {
    runUpdate();

    expect(readGitHub()).toEqual({ pullRequests: [], workflowRuns: [] });
    expect(listBranches()).toEqual(["main"]);
  });

  test("opens a pull request with the newest commit and starts CI on it", () => {
    commitUpstream("Fix a memory leak");
    const newest = commitUpstream("Accept a dive without profile data");

    runUpdate();

    const title = `fix: update libdivecomputer to ${newest.slice(0, 7)}`;
    const { pullRequests } = readGitHub();
    expect(pullRequests).toMatchObject([
      { headRefName: BRANCH, baseRefName: "main", title },
    ]);
    expect(readOrigin("log", "--format=%s", `main..${BRANCH}`)).toBe(title);
    expect(readOrigin("rev-parse", `${BRANCH}:libdivecomputer`)).toBe(newest);
    expect(listTestedCommits()).toEqual([readOrigin("rev-parse", BRANCH)]);
  });

  test("lists the new commits in the pull request, oldest first", () => {
    const first = commitUpstream("Fix a memory leak");
    const second = commitUpstream("Fix #12 in `dc_open`, thanks to @someone");

    runUpdate();

    const { body } = readGitHub().pullRequests[0]!;
    // As code, so that GitHub does not link the number or notify the person.
    expect(body).toContain(
      [
        `- [${first.slice(0, 7)}](https://github.com/libdivecomputer/libdivecomputer/commit/${first}) \`Fix a memory leak\``,
        `- [${second.slice(0, 7)}](https://github.com/libdivecomputer/libdivecomputer/commit/${second}) \`Fix #12 in 'dc_open', thanks to @someone\``,
      ].join("\n"),
    );
    expect(body).not.toContain("Initial import");
  });

  test("says when no models were added or removed", () => {
    commitUpstream("Fix a memory leak");

    runUpdate();

    expect(readGitHub().pullRequests[0]!.body).toContain(
      "No models were added or removed.",
    );
  });

  test("lists added and removed models, and releases added ones as a feature", () => {
    const newest = commitUpstream("Change the models", [
      "Shearwater Peregrine",
      "Shearwater Perdix 3",
      "Mares Sirius L",
    ]);

    runUpdate();

    const { title, body } = readGitHub().pullRequests[0]!;
    expect(title).toBe(`feat: update libdivecomputer to ${newest.slice(0, 7)}`);
    expect(body).toContain(
      "### Added models\n\n- Shearwater Perdix 3\n- Mares Sirius L",
    );
    expect(body).toContain("### Removed models\n\n- Suunto Vyper");
    expect(body).not.toContain("Peregrine");
  });

  test("fails when it cannot read the models", () => {
    commitUpstream("Remove all models", []);

    expect(runUpdate).toThrow("No models found");
    expect(readGitHub().pullRequests).toEqual([]);
  });

  test("updates an open pull request, and keeps what was added to it", () => {
    commitUpstream("Fix a memory leak");
    runUpdate();
    commitAsMaintainer(BRANCH, "fix.txt", "Adapts to the new commit");
    commitAsMaintainer("main", "README.md", "Second version");
    const newest = commitUpstream("Accept a dive without profile data");

    runUpdate();

    const { pullRequests } = readGitHub();
    expect(pullRequests).toMatchObject([
      { title: `fix: update libdivecomputer to ${newest.slice(0, 7)}` },
    ]);
    expect(pullRequests[0]!.body).toContain("Fix a memory leak");
    expect(pullRequests[0]!.body).toContain(
      "Accept a dive without profile data",
    );
    expect(readOrigin("rev-parse", `${BRANCH}:libdivecomputer`)).toBe(newest);
    expect(readOrigin("show", `${BRANCH}:fix.txt`)).toBe(
      "Adapts to the new commit",
    );
    // CI runs on the branch alone, so it has to contain the newest main.
    expect(readOrigin("show", `${BRANCH}:README.md`)).toBe("Second version");
    expect(listTestedCommits()).toHaveLength(2);
    expect(listTestedCommits()[1]).toBe(readOrigin("rev-parse", BRANCH));
  });

  test("does nothing when the open pull request has the newest commit", () => {
    commitUpstream("Fix a memory leak");
    runUpdate();
    const before = {
      github: readGitHub(),
      commit: readOrigin("rev-parse", BRANCH),
    };

    runUpdate();

    expect({
      github: readGitHub(),
      commit: readOrigin("rev-parse", BRANCH),
    }).toEqual(before);
  });

  test.each(["pr create", "workflow run"])(
    "finishes what is missing after `gh %s` failed",
    (command) => {
      commitUpstream("Fix a memory leak");
      writeGitHub({ ...readGitHub(), failures: [command] });
      expect(runUpdate).toThrow("HTTP 502");

      runUpdate();

      expect(readGitHub().pullRequests).toHaveLength(1);
      expect(listTestedCommits()).toEqual([readOrigin("rev-parse", BRANCH)]);
    },
  );

  test("describes an open pull request again when main moved to a newer commit", () => {
    const first = commitUpstream("Add a model", [
      "Shearwater Peregrine",
      "Suunto Vyper",
      "Mares Sirius L",
    ]);
    const newest = commitUpstream("Fix a memory leak");
    runUpdate();
    git(`${dir}/maintainer/libdivecomputer`, "fetch", "--quiet");
    git(`${dir}/maintainer/libdivecomputer`, "checkout", "--quiet", first);
    git(`${dir}/maintainer`, "add", "libdivecomputer");
    commitAsMaintainer("main", "README.md", "Second version");

    runUpdate();

    const { title, body } = readGitHub().pullRequests[0]!;
    expect(title).toBe(`fix: update libdivecomputer to ${newest.slice(0, 7)}`);
    expect(body).toContain("Fix a memory leak");
    expect(body).not.toContain("Add a model");
  });

  test("starts from main again after a pull request was closed", () => {
    commitUpstream("Fix a memory leak");
    runUpdate();
    commitAsMaintainer(BRANCH, "fix.txt", "Adapts to the new commit");
    const { pullRequests, workflowRuns } = readGitHub();
    pullRequests[0]!.state = "CLOSED";
    writeGitHub({ pullRequests, workflowRuns });
    const newest = commitUpstream("Accept a dive without profile data");

    runUpdate();

    expect(readGitHub().pullRequests).toMatchObject([
      { state: "CLOSED" },
      { state: "OPEN", headRefName: BRANCH },
    ]);
    expect(readOrigin("log", "--format=%s", `main..${BRANCH}`)).toBe(
      `fix: update libdivecomputer to ${newest.slice(0, 7)}`,
    );
  });

  test("updates an open pull request without main when main changed a workflow", () => {
    commitUpstream("Fix a memory leak");
    runUpdate();
    commitAsMaintainer("main", ".github/workflows/ci.yml", "Second version");
    const newest = commitUpstream("Accept a dive without profile data");

    runUpdate();

    expect(readOrigin("rev-parse", `${BRANCH}:libdivecomputer`)).toBe(newest);
    expect(listTestedCommits()[1]).toBe(readOrigin("rev-parse", BRANCH));
  });

  test("starts from main again when main changed a workflow since a pull request was closed", () => {
    commitUpstream("Fix a memory leak");
    runUpdate();
    const { pullRequests, workflowRuns } = readGitHub();
    pullRequests[0]!.state = "CLOSED";
    writeGitHub({ pullRequests, workflowRuns });
    commitAsMaintainer("main", ".github/workflows/ci.yml", "Second version");

    runUpdate();

    expect(readGitHub().pullRequests).toHaveLength(2);
    expect(readOrigin("show", `${BRANCH}:.github/workflows/ci.yml`)).toBe(
      "Second version",
    );
  });

  test("ignores a pull request from a fork with the same branch name", () => {
    const fork: PullRequest = {
      number: 1,
      state: "OPEN",
      isCrossRepository: true,
      headRefName: BRANCH,
      baseRefName: "main",
      title: "Something else",
      body: "",
    };
    writeGitHub({ pullRequests: [fork], workflowRuns: [] });
    commitUpstream("Fix a memory leak");

    runUpdate();

    const { pullRequests } = readGitHub();
    expect(pullRequests).toHaveLength(2);
    expect(pullRequests[0]).toEqual(fork);
  });
});

/** Runs the script in a new clone, like the weekly job. */
function runUpdate() {
  rmSync(`${dir}/checkout`, { recursive: true, force: true });
  git(
    dir,
    "clone",
    "--quiet",
    "--recurse-submodules",
    "origin.git",
    "checkout",
  );
  execFileSync(process.execPath, [SCRIPT], {
    cwd: `${dir}/checkout`,
    env: { ...env, GITHUB_ACTIONS: "true" },
    stdio: "pipe",
  });
}

/** Commits to libdivecomputer, where `models` replaces the list of models. */
function commitUpstream(subject: string, models?: string[]): string {
  const repository = `${dir}/upstream`;
  if (models) {
    const rows = models.map((model) => {
      const [vendor, ...product] = model.split(" ");
      return `\t{"${vendor}", "${product.join(" ")}", DC_FAMILY_NULL, 0, DC_TRANSPORT_BLE, NULL},\n`;
    });
    mkdirSync(`${repository}/src`, { recursive: true });
    writeFileSync(
      `${repository}/src/descriptor.c`,
      `static const dc_descriptor_t g_descriptors[] = {\n${rows.join("")}};\n`,
    );
    git(repository, "add", ".");
  }
  git(repository, "commit", "--quiet", "--allow-empty", "-m", subject);
  return git(repository, "rev-parse", "HEAD");
}

/** Commits and pushes a file to a branch of this repository. */
function commitAsMaintainer(branch: string, file: string, content: string) {
  const repository = `${dir}/maintainer`;
  if (branch !== "main") {
    git(repository, "fetch", "--quiet", "origin");
    git(repository, "checkout", "--quiet", "-B", branch, `origin/${branch}`);
  }
  mkdirSync(path.dirname(`${repository}/${file}`), { recursive: true });
  writeFileSync(`${repository}/${file}`, content);
  git(repository, "add", file);
  git(repository, "commit", "--quiet", "-m", `Change ${file}`);
  git(repository, "push", "--quiet", "origin", branch);
  if (branch !== "main") {
    git(repository, "checkout", "--quiet", "main");
  }
}

function listBranches(): string[] {
  return readOrigin(
    ...["for-each-ref", "--format=%(refname:short)", "refs/heads"],
  ).split("\n");
}

/** Runs a Git command in this repository on GitHub. */
function readOrigin(...args: string[]): string {
  return git(`${dir}/origin.git`, ...args);
}

/** Returns the commits that CI was started on, without runs that wait for approval. */
function listTestedCommits(): string[] {
  return readGitHub()
    .workflowRuns.filter(({ conclusion }) => conclusion !== "action_required")
    .map(({ commit }) => commit);
}

function readGitHub(): GitHubState {
  return JSON.parse(readFileSync(`${dir}/github.json`, "utf8")) as GitHubState;
}

function writeGitHub(state: GitHubState) {
  writeFileSync(`${dir}/github.json`, JSON.stringify(state));
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}
