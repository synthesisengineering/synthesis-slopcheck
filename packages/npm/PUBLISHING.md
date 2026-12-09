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

npm publication is a separate owner-approved action. Inspect the generated npm directory with the `npm pack --dry-run --json` command printed by the tool. Publish that generated package, which includes the vendored Python script. The package source directory in this checkout is an input to the build. Verify the exact registry version with `npm view @synthesiswork/story-review@VERSION version` and test clean npm and Bun installs. Both consumers use the same npm artifact.

## Moving from the SlopCheck name

The first release under the new package name uses the same GitHub project as SlopCheck. Complete the tap rename before cutting the release. Its change renames the formula class and file and maps `slopcheck` to `synthesis-story-review` in the tap’s `formula_renames.json`. Test both names against the published tap.

After publishing to npm, use an empty directory and a fresh cache for each installation. Run `synthesis-story-review --preview article.txt` from the installed npm and Bun packages. Run `npx @synthesiswork/story-review --preview article.txt` and compare the output with the input. Once all three paths work, the old npm entry can carry a deprecation message directing readers to `@synthesiswork/story-review` and [the public editor](https://storyreview.synthesiswork.org/). Changing that registry message requires the owner’s approval.

Retain each historical version, its assets and checksums. The old package and tagged releases let people reproduce a past result.
