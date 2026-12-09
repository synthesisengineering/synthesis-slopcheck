# Synthesis Story Review CLI for npm and Bun

This package installs a command that reviews an article from a file, standard input or a public URL. Each of five writing ratings comes with the author’s exact words, an explanation and a suggested editorial decision. A separate section lists claims that need checking. The launcher requires Node.js 18 or newer and Python 3.9 or newer.

~~~sh
npm install -g @synthesiswork/slopcheck
slopcheck --help
slopcheck --list-models
~~~

Bun can install the same package with `bun add -g @synthesiswork/slopcheck`. Check a file’s text with `slopcheck --preview article.txt` before sending it to a reviewer. Both a local file preview and the model list work without a key. To review a file, set the API key for your provider and run, for example, `slopcheck --provider openai article.txt`. The CLI sends its bundled rubric and your draft to that provider. Provider charges and data policies apply.

To see the ratings on a radar chart or check a claim against a reporting record you supply, [open the editor](https://storyreview.synthesiswork.org/). [CLI guide](https://github.com/synthesisengineering/synthesis-story-review/blob/main/cli/README.md) · [MIT license](https://github.com/synthesisengineering/synthesis-story-review/blob/main/LICENSE)
