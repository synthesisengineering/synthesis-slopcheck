# SlopCheck CLI for npm and Bun

This package installs a command that reads writing from a file, standard input or a public article URL and returns a Markdown analysis. It contains a JavaScript launcher and the Python reviewer. It requires Node.js 18 or newer and Python 3.9 or newer.

~~~sh
npm install -g @synthesiswork/slopcheck
slopcheck --help
slopcheck --list-models
~~~

Bun can install the same artifact with `bun add -g @synthesiswork/slopcheck`. Check a file’s text with `slopcheck --preview article.txt` before sending it to a reviewer. Both a local file preview and the model list work without a key. To analyze a file, set the API key for the provider you chose and run, for example, `slopcheck --provider openai article.txt`. The reviewer retrieves its public instructions from GitHub and sends the draft to that provider. Provider charges and data policies apply.

CLI releases and the website ship separately. To see five passage-backed ratings and a separate fact check without installing the CLI, [open the editor](https://tools.synthesiswriting.org/slopcheck/). [CLI instructions and release differences](https://github.com/synthesisengineering/synthesis-slopcheck/blob/main/cli/README.md) · [MIT license](https://github.com/synthesisengineering/synthesis-slopcheck/blob/main/LICENSE)
