# repo-ops

Shared release scripts and workflow templates for DecibillyJoel repositories.

Each managed repository contains `.github/repo-release.json`. It copies the workflow templates it needs into `.github/workflows/`.

## Configuration

The scripts read `.github/repo-release.json`. The legacy file `.github/fork-release.json` also works.

Example config:

```json
{
  "tagFormat": "v{version}",
  "version": {
    "kind": "semver",
    "fields": [
      { "path": "package.json", "field": "version" },
      { "path": "manifest.json", "field": "version" },
      { "path": "versions.json", "addEntry": true, "minAppVersionFrom": "manifest.json" },
      { "path": "packaging/PKGBUILD", "format": "pkgbuild", "field": "pkgver" }
    ],
    "lockfile": "package-lock.json",
    "prereleaseLabel": "rc"
  },
  "build": {
    "nodeVersion": "22",
    "install": "npm ci",
    "test": "npm test",
    "build": "npm run build",
    "pack": "",
    "artifactPaths": ["dist/**"]
  },
  "release": {
    "enabled": true,
    "assets": ["main.js", "manifest.json", "styles.css"],
    "packageWorkflow": "package.yml"
  }
}
```

### Config Keys

| Key | Meaning |
| --- | --- |
| `tagFormat` | String with one `{version}` placeholder. Example: `v{version}`. |
| `version.kind` | `semver` or `fork`. The default is `semver`. |
| `version.fields` | List of version files. The list can be empty. |
| `version.lockfile` | `package-lock.json`, `pnpm-lock.yaml`, or `none`. |
| `version.prereleaseLabel` | Default prerelease label. The default is `rc`. |
| `build.nodeVersion` | Node version for workflows. The default is `22`. |
| `build.install` | Install command. |
| `build.test` | Test command. |
| `build.build` | Build command. |
| `build.pack` | Pack command. A non-empty value adds `*.tgz` to release assets. |
| `build.artifactPaths` | Patterns for the build workflow artifact upload. |
| `release.enabled` | Set to `false` to disable GitHub releases. |
| `release.assets` | Files or patterns to attach to a release. |
| `release.packageWorkflow` | Workflow file to start after a new tag. |

Version field entries have these rules:

- An entry has `path` and `field`. The script writes the version to that field.
- The `format` value is `json`, `yaml`, `pkgbuild`, or `toml`. The script infers the format from the path when `format` is absent.
- A `toml` entry uses a dotted `field` path. `project.version` selects `version` in the `[project]` table. The writer keeps the rest of the file.
- The `addEntry` form supports `json` and `yaml` only.
- An entry with `addEntry: true` adds a key for the version to a JSON file. It has no `field` key. `minAppVersionFrom` selects the file that provides `minAppVersion`. The default is `manifest.json`.

`scripts/config.mjs` rejects an invalid section or a bad key with a clear error. The workflow templates stop on that error before they run any release step.

When version fields exist, they must match before a catch-up or release. A mismatch fails and lists each path and value.

### Legacy Mapping

`.github/fork-release.json` maps to the shared model:

- `versionFields` becomes `version.fields`.
- `kind` defaults to `fork` for `.github/fork-release.json`. `kind` defaults to `semver` for `.github/repo-release.json`.
- `assets`, `install`, `test`, `build`, `pack`, `nodeVersion`, `tagFormat`, and `lockfile` keep the same meaning.
- `release.enabled` defaults to `true` when `assets` is present or `kind` is `fork`.
- `upstream` and `upstreamBranch` stay in `.github/fork-release.json`. `repo-ops` ignores them.

## Version Rules

Known versions come from committed version fields, git tags that match `tagFormat`, and GitHub release tag names. A candidate must be greater than every known version.

### Semver Kind

- `kind: semver` uses semver versions.
- The base comes from the highest known stable version.
- `patch`, `minor`, and `major` calculate the next base from that stable version.
- With `prerelease=false`, the candidate is that base.
- With `prerelease=true`, the candidate is `<base>-<label>.<N>`. `N` is one above the highest known prerelease for that base and label. `N` starts at 1.
- `prerelease` fails for fork repos.
- `fork` fails for semver repos.
- `explicit` accepts a version without a fork suffix. The version must be greater than every known version.

Example from stable `0.1.0` with `0.2.0-rc.1` known:

- `minor` with `prerelease=true` gives `0.2.0-rc.2`.
- `minor` gives `0.2.0`.
- `major` gives `1.0.0`.
- `major` with `prerelease=true` gives `1.0.0-rc.1`.
- `patch` gives `0.1.1` and fails.
- `patch` with `prerelease=true` gives `0.1.1-rc.1` and fails.

### Fork Kind

- `kind: fork` requires `-fork.N` in every fork version.
- The base is `major.minor.patch`. The counter is `N`.
- The base comes from the highest known fork version.
- `fork` keeps the base and adds 1 to the highest counter for that base.
- `patch`, `minor`, and `major` bump the base and set the counter to 1.
- `prerelease` fails.
- `explicit` requires `-fork.N`.
- Plain upstream tags and releases do not block a fork bump.

Example from `2.3.1-fork.4`:

- `fork` gives `2.3.1-fork.5`.
- `patch` gives `2.3.2-fork.1`.
- `minor` gives `2.4.0-fork.1`.
- `major` gives `3.0.0-fork.1`.

When known versions include `2.3.1-fork.4` and `2.4.0-fork.1`, the base is `2.4.0`. `fork` gives `2.4.0-fork.2`. `patch` gives `2.4.1-fork.1`.

### Defaults

- `bump=default` selects `fork` for fork repos and `patch` for semver repos.
- `prerelease` defaults to `false`.
- `prereleaseLabel` defaults to `version.prereleaseLabel`, then `rc`.
- An empty `version.fields` list skips the file write and commit. A bump tags the current default branch HEAD. A catch-up requires the `version` input.

## Workflow Templates

Copy the needed files from `templates/` into `.github/workflows/`.

### Workspace Layout

Each workflow checks out the target repository into the `repo` directory. It checks out `repo-ops` into the `.repo-ops` directory beside `repo`. Each workflow sets up Node, then enables Corepack. Corepack activates the package manager in the `packageManager` field. Each script step runs in the `repo` directory with a `../.repo-ops/scripts/` path. The build workflow prefixes artifact patterns with `repo/` for upload from the workspace root.

### `manual-release.yml`

Inputs:

- `mode`: `bump` or `catch-up`. The default is `bump`.
- `bump`: `default`, `patch`, `minor`, `major`, `fork`, or `explicit`. The default is `default`.
- `prerelease`: boolean. The default is `false`.
- `prereleaseLabel`: string. The default is `""`.
- `protectedBranchAction`: `pr` or `bypass`. The default is `pr`.
- `version`: string. The default is `""`.

The workflow calculates a version, writes the version files, and verifies them. It commits the version change and attempts to push the default branch. When the push is rejected because the branch is protected and `protectedBranchAction` is `pr`, it pushes branch `repo-ops-release/manual-release/<tag>`, opens a pull request, and stops. A `pull_request: closed` job creates the tag, builds, and creates the GitHub release after the pull request merges.

When the branch is unprotected, or when `protectedBranchAction` is `bypass`, the workflow commits, tags, builds, and releases in one run. A bypass push needs a credential or branch protection rule that allows the push. The automatic `GITHUB_TOKEN` cannot bypass a required pull request.

The workflow checks protection by attempting the push. The automatic `GITHUB_TOKEN` cannot read classic branch protection because that API requires Administration read permission.

In `catch-up` mode, the workflow verifies the tag and the release separately. It creates a missing tag and builds or creates a missing release. Catch-up does not push to the default branch, so branch protection does not block it.

### `version.yml`

Inputs:

- The same version inputs as `manual-release.yml`.
- `release`: boolean. The default is `false`.

The workflow calculates and tags the version. It runs build and release only when `release` is `true`. After a new tag, it starts `release.packageWorkflow` through `workflow_dispatch`.

The `protectedBranchAction` and pull request flow match `manual-release.yml`. It pushes branch `repo-ops-release/version/<tag>`. The pull request body records the `release` input so the publish job knows whether to build and create the release after merge.

### `build.yml`

Input:

- `ref`: string. The default is `""`. An empty value uses the default ref.

The workflow runs the configured build steps. It uploads files that match `build.artifactPaths` as an artifact.

### Input Rules

- In `catch-up` mode, `bump`, `prerelease`, and `prereleaseLabel` do not change the version. A `version` value must match the committed version fields.
- In `bump` mode with `bump=explicit`, set `version`.
- In `bump` mode with another bump, `version` must be empty.
- `bump=default` selects `fork` for fork repos and `patch` for semver repos.
- `prerelease=true` fails for `kind: fork`.
- `bump=fork` fails for `kind: semver`.

## Token Rules

All workflow pushes use the automatic `GITHUB_TOKEN`. Do not add a personal access token. The workflows set `GH_TOKEN` to `${{ github.token }}`.

The PR path uses `pull-requests: write` only in the dispatch job that opens the pull request. The publish job uses `contents: write`. The automatic `GITHUB_TOKEN` can push unprotected branches, open pull requests, create tags, and create releases. It cannot approve its own pull request or bypass branch protection. A human must approve and merge the release pull request.

A tag push from `GITHUB_TOKEN` does not start a tag-triggered workflow. For Arch repositories, the version workflow starts the package workflow explicitly.

## Arch Repositories

Arch repositories set `release.enabled` to `false`. They set `release.packageWorkflow` to the package workflow file name. The version workflow does not create a GitHub release.

After it creates a new tag, the version workflow runs:

```sh
gh workflow run <workflow> -f ref=<tag>
```

The package workflow must accept `workflow_dispatch` with a `ref` input.

## Scripts

`repo-ops` provides these Node CLI scripts:

- `scripts/config.mjs`: prints the resolved config as JSON.
- `scripts/version-plan.mjs`: calculates a candidate version and tag.
- `scripts/write-version.mjs`: writes the version files and the lockfile.
- `scripts/verify-version.mjs`: verifies the version fields.
- `scripts/release-git.mjs`: commits the version change and pushes the default branch. When the push hits branch protection and `protectedBranchAction` is `pr`, it pushes branch `repo-ops-release/<workflow>/<tag>` and opens or reuses a release pull request. Otherwise it creates and pushes the tag. It reports a clear error when `protectedBranchAction` is `bypass` and the push hits branch protection.
- `scripts/version-git.mjs`: commits the version change, creates the tag, and pushes both. It reports a clear error when branch protection rejects the push.
- `scripts/catch-up-state.mjs`: reports tag and release state.
- `scripts/create-tag.mjs`: creates a tag. The `--repair` flag uses the release target commit when it resolves.
- `scripts/build.mjs`: runs the install, test, build, and pack commands.
- `scripts/assets.mjs`: prints release asset or build artifact patterns.
- `scripts/create-release.mjs`: creates a GitHub release.
