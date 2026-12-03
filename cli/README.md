# Review writing from a terminal

The SlopCheck CLI reads a file, standard input or a URL and prints a Markdown report on the writing. Its detailed analysis asks the model about substance, style patterns and possible revisions. Use the [web editor](https://tools.synthesiswriting.org/slopcheck/) for five passage-backed ratings and a separate comparison against your sources. For that review in an automated workflow, use the [self-hosted API](../hosting/MACHINE-REVIEW.md).

## Install the released command

Choose one method. The CLI requires Python 3.9 or newer. The npm package and Bun installation also require Node.js 18 or newer.

~~~sh
brew install synthesisengineering/tap/slopcheck
~~~

~~~sh
npm install -g @synthesiswork/slopcheck
~~~

~~~sh
bun add -g @synthesiswork/slopcheck
~~~

~~~sh
curl -fsSL https://github.com/synthesisengineering/synthesis-slopcheck/releases/latest/download/install.sh | sh
~~~

The release installer checks the archive’s SHA-256 and writes the command to `~/.local/bin`. Check the installed version’s options with `slopcheck --help` and its model choices with `slopcheck --list-models`. Both commands run without a key or provider call. The [release archive](https://github.com/synthesisengineering/synthesis-slopcheck/releases) and the website are published separately.

## Analyze a file

Set the environment variable for the provider you intend to use. Anthropic uses `ANTHROPIC_API_KEY`, OpenAI uses `OPENAI_API_KEY`, and Google uses `GOOGLE_API_KEY`. Select the matching provider on the command line. These examples send the article to the selected provider, which can charge for the request.

~~~sh
slopcheck --provider openai article.md --output analysis.md
slopcheck --provider anthropic - < article.txt
~~~

The tool fetches the [public methodology](https://github.com/synthesisengineering/synthesis-skills/blob/main/tools/slop-detection/manifest.md) from GitHub and reads the draft as an article by default. Use `--mode full-response` when an assistant’s surrounding conversation is also part of what you want reviewed. A style resemblance in the resulting report is a model judgment. It cannot identify who wrote a passage.

## Preview an article with the source version

From the root of this checkout, run the single Python script with Python 3.9 or newer. The 0.2.0 release has a different model list and does not offer `--preview`. In this checkout the preview reads text without contacting a reviewer. Give it a local file or a public article URL. A URL preview contacts the publisher. Check the headline and ending before submitting the saved text. If the page supplies only an extract or requires a login, use the text you can legitimately read.

~~~sh
python3 cli/slopcheck.py --help
python3 cli/slopcheck.py --preview article.md -o draft.txt
python3 cli/slopcheck.py --list-models
~~~

To review the saved text from this checkout, choose one of its listed models and set the matching provider variable.

~~~sh
python3 cli/slopcheck.py --provider anthropic --model claude-sonnet-5-5 draft.txt
python3 cli/slopcheck.py --provider openai --model gpt-6.2-sol draft.txt
python3 cli/slopcheck.py --provider google --model gemini-4-hydrogen draft.txt
~~~

The CLI prints the report to standard output unless you choose an output file. Your file and any saved report remain on your machine. The provider receives the submitted text and review instructions. Consult its data policy before using unpublished material.
