// How semantic-release works out the next version and publishes it, in the release job
// of .github/workflows/ci.yml. CONTRIBUTING.md explains it.
import process from "node:process";

/** Without this, every run is a dry run, which also stays away from npm. */
const publish = process.env.PUBLISH_RELEASES === "true";

// The default preset does not understand "feat!: …".
const preset = "conventionalcommits";

/** @type {import("semantic-release").GlobalConfig} */
export default {
  branches: ["main"],
  tagFormat: "v${version}",
  dryRun: !publish,
  plugins: [
    [
      "@semantic-release/commit-analyzer",
      {
        preset,
        // These come on top of the default rules, which replace them only for commits
        // that none of these match.
        releaseRules: [
          // Remove this rule to let the next breaking change release 1.0.0.
          { breaking: true, release: "minor" },
          // By default, a revert only counts if the message names the commit. Ours
          // only have a title.
          { type: "revert", release: "patch" },
        ],
      },
    ],
    { verifyRelease: requireEarlierVersion },
    ["@semantic-release/release-notes-generator", { preset }],
    // The dry run would check the login to npm, too.
    ["@semantic-release/npm", { npmPublish: publish }],
    [
      "@semantic-release/github",
      // Only releases, no comments, labels or issues.
      {
        successComment: false,
        failComment: false,
        failTitle: false,
        releasedLabels: false,
      },
    ],
  ],
};

/** Without the tag of an earlier version, semantic-release would choose 1.0.0. */
function requireEarlierVersion(_options, { lastRelease, nextRelease }) {
  if (!lastRelease.version) {
    throw new Error(
      `Found no tag of an earlier version, such as v0.0.0, so the next one would be ${nextRelease.version}.`,
    );
  }
}
