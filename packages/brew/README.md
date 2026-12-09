# Install the Synthesis Story Review CLI with Homebrew

~~~sh
brew install synthesisengineering/tap/synthesis-story-review
synthesis-story-review --help
synthesis-story-review --list-models
~~~

These checks show the options and models shipped in the installed release and require no provider key. To analyze an article, choose a provider and set its key as described in the [CLI guide](../../cli/README.md#analyze-a-file).

## How the formula is maintained

Homebrew’s rename record maps the original `slopcheck` formula to `synthesis-story-review`. The terminal command takes the same name as the new formula. [Open Synthesis Story Review](https://storyreview.synthesiswork.org/).

The [release builder](../../scripts/build_distribution.py) generates the formula alongside the CLI archive, installer and npm package. The [release tool](../../scripts/cut_release.py) publishes the archive and submits a pull request to the [Homebrew tap](https://github.com/synthesisengineering/homebrew-tap). Its installation test checks the packaged command. The formula identifies the release archive, SHA-256 and Python dependency used by Homebrew.
