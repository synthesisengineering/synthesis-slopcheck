# Review writing from a terminal

The Synthesis Story Review CLI reads a file, standard input or a URL and prints a Markdown report. Starting with 0.4.0, it rates reader value, contribution, specificity, clarity and engagement. Each rating has a paragraph number, an exact quotation, a reason and a choice about what to keep, revise or check. The last section identifies claims that need independent reporting. Use the [web editor](https://storyreview.synthesiswork.org/) to compare a passage with a separate source, or the [self-hosted API](../hosting/MACHINE-REVIEW.md) for a structured review in another application.

Synthesis Story Review 0.5.0 shows a point score beside each word rating. Five scores of 90, 85, 80, 40 and 90 give a story average of 77/100. The opening summary names the dimension at 40 and lists all five scores. Tied low scores appear together. The CLI computes an equally weighted average when every dimension has a valid score. A word alone, an inapplicable dimension or insufficient evidence cannot supply a missing number. Each passage and editorial decision remains available.

## Install the released command

Starting with version 0.6.0, run `synthesis-story-review` wherever an older instruction calls the `slopcheck` command. The GitHub project keeps the [original SlopCheck releases](https://github.com/synthesisengineering/synthesis-story-review/releases/tag/v0.5.0).

Choose one method. The CLI requires Python 3.9 or newer. The npm package and Bun installation also require Node.js 18 or newer.

~~~sh
brew install synthesisengineering/tap/synthesis-story-review
~~~

~~~sh
npm install -g @synthesiswork/story-review
~~~

~~~sh
bun add -g @synthesiswork/story-review
~~~

~~~sh
curl -fsSL https://github.com/synthesisengineering/synthesis-story-review/releases/latest/download/install.sh | sh
~~~

The release installer checks the archive’s SHA-256 and writes the command to `~/.local/bin`. Check the installed version’s options with `synthesis-story-review --help` and its model choices with `synthesis-story-review --list-models`. Both commands run without a key or provider call. The [release archive](https://github.com/synthesisengineering/synthesis-story-review/releases) and the website are published separately.

## Analyze a file

Set the environment variable for the provider you intend to use. Anthropic uses `ANTHROPIC_API_KEY`, OpenAI uses `OPENAI_API_KEY`, and Google uses `GOOGLE_API_KEY`. Select the matching provider on the command line. These examples send the article to the selected provider, which can charge for the request.

~~~sh
synthesis-story-review --provider openai article.md --output analysis.md
synthesis-story-review --provider anthropic - < article.txt
~~~

The [shared editorial criteria](../editorial-rubric.json) ship inside the command. Each review prints their version and SHA-256 to standard error, so a researcher can trace the criteria behind the report. A review sends the rubric and the whole draft to your chosen provider in one request. For a conversational reply, use `--mode full-response` to include how well the reply addresses its reader’s request. The CLI writes an input estimate and any token counts returned by the provider to standard error. The Markdown report goes to standard output or the file you select.

## Preview the article before sending it

In CLI 0.3.0 or later, preview a local file or a public article URL without contacting a reviewer. A URL preview contacts the publisher. Check the headline and ending before submitting the saved text. If the page supplies only an extract or requires a login, use the text you can legitimately read.

~~~sh
synthesis-story-review --help
synthesis-story-review --preview article.md -o draft.txt
synthesis-story-review --list-models
~~~

To review the saved text, choose a model from the installed list and set the matching provider variable. To run directly from a source checkout, replace `synthesis-story-review` with `python3 cli/story_review.py`.

~~~sh
synthesis-story-review --provider anthropic --model claude-sonnet-5-5 draft.txt
synthesis-story-review --provider openai --model gpt-6.2-sol draft.txt
synthesis-story-review --provider google --model gemini-4-hydrogen draft.txt
~~~

The CLI prints the report to standard output unless you choose an output file. Your file and any saved report remain on your machine. The provider receives the submitted text and review instructions. Consult its data policy before using unpublished material.
