# Arch Linux packaging recipe

This directory contains [a package recipe](PKGBUILD) for maintainers. The Synthesis Story Review release tool publishes a GitHub archive and updates Homebrew. It does not publish an AUR package. To install the published CLI on Linux, follow the [release installation instructions](../../cli/README.md#install-the-released-command).

Before distributing a package built from the recipe, check its version, source URL and SHA-256 against the chosen [GitHub release](https://github.com/synthesisengineering/synthesis-story-review/releases), build it in an isolated Arch environment and run `synthesis-story-review --list-models` from the installed package.
