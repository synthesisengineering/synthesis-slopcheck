# Publish the Synthesis Story Review CLI

A CLI release has a GitHub archive, a Homebrew formula and an npm package. The website and email Worker have their own deployment procedures. Run the [release tool](../../scripts/cut_release.py) from a clean checkout of the merged release revision after the owner approves publication.

## Check the release before publishing

The version in [the package metadata](package.json) must be new. The release tool checks that the checkout matches the current GitHub `main`, its required CI succeeded, and the proposed tag and release are available. Its dry run checks those conditions and prints the plan without publishing.

~~~sh
python3 scripts/cut_release.py --output /absolute/path/to/new-release-directory --dry-run
~~~

## Build and publish the approved version

~~~sh
python3 scripts/cut_release.py --output /absolute/path/to/new-release-directory
~~~

The tool builds the archive, checksum record, installer, formula and npm package from the same public commit. It reads the uploaded assets back before publishing the GitHub release. It then opens the Homebrew tap change, waits for its installation tests and merge, and checks the published formula. The release is complete when the tool exits successfully.

npm publication is a separate owner-approved action. Inspect the generated npm directory with the `npm pack --dry-run --json` command printed by the tool. Publish that generated package, which includes the vendored Python script. The package source directory in this checkout is an input to the build. Verify the exact registry version with `npm view @synthesiswork/slopcheck@VERSION version` and test clean npm and Bun installs. Both consumers use the same npm artifact.
