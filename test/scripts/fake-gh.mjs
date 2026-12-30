// Stands in for the GitHub CLI in the tests of the scripts. It keeps the pull
// requests and started workflows in the JSON file FAKE_GH_STATE, and refuses what
// GitHub would refuse.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { parseArgs } from "node:util";

const stateFile = process.env.FAKE_GH_STATE;
const state = JSON.parse(readFileSync(stateFile, "utf8"));
const [group, command, ...args] = process.argv.slice(2);

const failure = state.failures?.indexOf(`${group} ${command}`) ?? -1;
if (failure >= 0) {
  state.failures.splice(failure, 1);
  save();
  throw new Error("HTTP 502: Bad Gateway");
}

const string = { type: "string" };
const { values, positionals } = parseArgs({
  args,
  allowPositionals: true,
  options: {
    base: string,
    body: string,
    commit: string,
    head: string,
    json: string,
    "raw-field": { type: "string", multiple: true },
    ref: string,
    state: string,
    title: string,
    workflow: string,
  },
});

switch (`${group} ${command}`) {
  case "pr list": {
    const fields = values.json.split(",");
    const matches = state.pullRequests.filter(
      (pullRequest) =>
        pullRequest.state === (values.state ?? "open").toUpperCase() &&
        pullRequest.headRefName === values.head &&
        pullRequest.baseRefName === values.base,
    );
    console.log(
      JSON.stringify(
        matches.map((pullRequest) =>
          Object.fromEntries(fields.map((name) => [name, pullRequest[name]])),
        ),
      ),
    );
    break;
  }
  case "pr create": {
    const commit = findPushedCommit(values.head);
    if (
      state.pullRequests.some(
        (pullRequest) =>
          pullRequest.state === "OPEN" &&
          !pullRequest.isCrossRepository &&
          pullRequest.headRefName === values.head,
      )
    ) {
      throw new Error(`a pull request for ${values.head} already exists`);
    }
    state.pullRequests.push({
      number: state.pullRequests.length + 1,
      state: "OPEN",
      isCrossRepository: false,
      headRefName: values.head,
      baseRefName: values.base,
      title: values.title,
      body: values.body,
    });
    // GitHub creates this run for a workflow token too, but it waits for approval.
    state.workflowRuns.push({
      workflow: "ci.yml",
      commit,
      conclusion: "action_required",
    });
    break;
  }
  case "api --method": {
    const [method, endpoint] = positionals;
    const [, number] =
      endpoint.match(/^repos\/\{owner\}\/\{repo\}\/pulls\/(\d+)$/) ?? [];
    const pullRequest = state.pullRequests.find(
      (pullRequest) => pullRequest.number === Number(number),
    );
    if (method !== "PATCH" || !pullRequest) {
      throw new Error(`Not Found: ${method} ${endpoint}`);
    }
    for (const field of values["raw-field"]) {
      const [name] = field.split("=", 1);
      pullRequest[name] = field.slice(name.length + 1);
    }
    break;
  }
  case "workflow run":
    state.workflowRuns.push({
      workflow: positionals[0],
      commit: findPushedCommit(values.ref),
      conclusion: "",
    });
    break;
  case "run list":
    console.log(
      JSON.stringify(
        state.workflowRuns
          .filter(
            (run) =>
              run.workflow === values.workflow && run.commit === values.commit,
          )
          .map(({ conclusion }) => ({ conclusion })),
      ),
    );
    break;
  default:
    throw new Error(`Unexpected command: gh ${group} ${command}`);
}
save();

function save() {
  writeFileSync(stateFile, JSON.stringify(state));
}

/** Fails if the branch has not been pushed. */
function findPushedCommit(branch) {
  return execFileSync("git", ["ls-remote", "--exit-code", "origin", branch], {
    encoding: "utf8",
  }).split("\t")[0];
}
