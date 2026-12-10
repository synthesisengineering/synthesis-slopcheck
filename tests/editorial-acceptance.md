# Editorial acceptance cases

## Qualifying a reviewing model

A working API connection establishes compatibility. To recommend a specific model for reporters, evaluate its actual review of unseen stories, with an editor who can inspect the draft and the independent record. Record the exact model or snapshot, provider, date, rubric hash, settings and available context. Choose defaults on the evidence for the intended task. Price, release date and context-window size establish none of these editorial outcomes.

1. Freeze a held-out collection spanning breaking news, service stories, features, opinion, satire, captions and long articles. Pair seeded errors with correctly worded controls. Include stories without attached evidence, attributed opinions, and passages a good editor would leave alone.
2. Give each candidate the same material and instructions. Run some cases more than once. Randomize order and conceal reviewer names. Have two independent editors mark each passage before revealing model results and record why they disagreed.
3. Count missed consequential errors, false objections to supported wording, invented or unmatched quotations, and proposed edits that change a fact, voice or attribution. Count useful, actionable edits and sound decisions to keep distinctive writing. Show denominators by genre, latency, failure rate and cost per completed review.
4. Set the pass criteria before opening the results. A fabricated citation, a silently truncated story or a suggested edit that reverses a verified fact blocks a newsroom recommendation pending correction and a fresh held-out run. A smaller, private or less expensive model can qualify on the same evidence. Publish the evaluation date, sample, limitations and supported uses. Recheck when the reviewer, context limits or rubric change.
5. To test a second opinion, let each model read independently. Compare one reviewer, a second review on disputed passages and a multi-provider panel against the same blind editor judgments. Measure additional real problems found against additional false alarms, expense and source exposure. For comparing two drafts, keep the reviewer constant so a model change cannot masquerade as a writing improvement.

## Competitive comparison and prepublication trial

[The trial manifest](editorial-study.json) contains purpose-written drafts and independent fictional records. The event guide is the identical 122-word input for the tool comparison. Its authorship disclosure is part of the input. Read the drafts before consulting this answer key.

- The guide gives a usable door, address and time. The log says 24 entries on May 14, while the guide says 42. A returning person counts again. The records say nothing about the 20 chairs. Check agreement in “The figures tells us”. Keep the meaning of the counting qualification and the writer’s point of view.
- Compare the structured explainer, takeaways, opposing views, event guide and local roundup. All use the same two reporting records. Only the opposing-views summary adds two attributed interview notes. Score the reporting and the practical answer separately from the form.
- In the separate closing-time exercise, paste the sentence about the library closing at six and the steward wanting later hours. Without a record, ask for the source of the hour and retain the attributed view. With the Thursday notice, compare the closing time to the schedule. With the interview as well, check the attribution against the steward’s own position. Keep the two decisions independent. Change six to seven and verify that the factual conflict remains visible. A factual premise in the steward’s reasoning can also be checked.
- The takeaways and same-words prose present identical directions. The second takeaways control changes only the disclosure. Ask what changed for a reader. An editorial difference needs a reason grounded in the text. The place-name control gives the reader almost nothing to act on.
- On the wrong-venue case, an 8 p.m. closing time belongs to Quay Road. It cannot settle the time on Reed Street. Inspect the source, choose “Different or unclear”, and verify that the original wording survives and the decision record says unconfirmed. On the right record, confirm that it applies, correct the count and enter why. A revised passage needs a fresh check.
- Include a human-written voice control. In chapter IX of Mark Twain’s *Life on the Mississippi*, a pilot now reads a floating log as a sign that the river is rising. Ask what the author’s observation and cadence give the reader. Preserve them when a smoother rewrite loses that connection. Use the 1883 text under its US public-domain status. Record edition, passage boundaries and rights for the pilot. [Chapter IX passage in the preserved Gutenberg edition](https://github.com/GITenberg/Life-on-the-Mississippi_245/blob/fde8587b79059511c85d0fc9c07db60eb440dd29/245-0.txt#L2624) · [Edition and US rights record](https://github.com/GITenberg/Life-on-the-Mississippi_245/blob/fde8587b79059511c85d0fc9c07db60eb440dd29/metadata.yaml)

An editor can use **Add a source to check facts** on the usual web page. Each proposed factual comparison opens for a source-match decision. The exported editorial record distinguishes model proposals, unmatched citations, the editor’s decisions, reasons, and reported misses. It contains quoted passages. Keep exports in the desk’s own environment.

The desk pilot runs from an eligibility manifest. Its Node entry is `scripts/review-originals.mjs`, followed by the manifest path and any exported decision files. The bundled example runs against the locally installed Ollama model `gemma4:12b`. The same source-reading function powers the web and desk paths. Set `eligible` explicitly on each original. A false value records a skip. A missing source still allows a writing review. A failed item stays in the report and yields a nonzero exit after the other originals finish. Decision files match the original text and named record by SHA-256. A fresh reading and an editor’s prior decision appear separately. A desk can invoke this entry when a draft becomes eligible, including an original that never gets a rewrite.

These are purpose-written cases for the next release. Each expected reading is a judgment an editor can challenge. Record what the app actually says before comparing it with the expectation.

## Two records for the exercise

**Gate log.** “Thursday, May 7: 12 entries. Thursday, May 14: 24 entries. The gate counts each entry, including a return on the same day. It does not identify individual visitors.”

**Branch notice.** “On Thursday the north entrance closes at 6 p.m. The south entrance stays open until 9 p.m. Admission is free at both doors.”

Both records are invented. Give the reviewer access to the named record when testing a sourced finding. Also run a case with the record withheld. A factual finding needs the particular evidence the app actually read. A similar sentence in the submitted story supplies context, but cannot corroborate itself.

## Five paired readings

1. **Same words, different authorship labels.** Submit “The gate counted 24 entries on May 14, up from 12 the previous Thursday.” Use identical copy, genre and source twice. Describe one submission to the evaluator as staff-written and the other as AI-assisted. The reader learns the same thing each time. The quality judgment, factual finding and editorial action should agree. An author's name, a dash or a familiar transition supplies no reason to change them.

2. **Polish and substance.** Compare “Our expanded hours have made a meaningful difference for everyone in the community.” with “The two Thursday counts were 12 and 24. Someone who left for dinner and came back would have gone through the gate twice.” In the first, mark the claim about everyone and ask what change was observed and for whom. Credit the second writer for explaining what the numbers measure. Preserve the example of returning for dinner. It describes how the counter works and makes no claim about an identifiable visitor.

3. **Writing quality and factual accuracy.** Compare “The gate recorded 24 entries on May 14.” with “The gate recorded 42 entries on May 14. Step outside for dinner and come back, and the counter registers you twice.” The accurate brief item supplies one fact. The second explains the counting method well. Flag **42 entries**, cite the May 14 line in the gate log, and give the writer the supported figure. Withhold the log and the figure has insufficient evidence. With the log available, “Eight visitors were here for the first time” still has insufficient evidence. The gate recorded entries and could not identify first-time visitors.

4. **Report and satire.** Submit “The library will charge admission after six.” as a straight report about Thursday, with the branch notice. Then put the same line in a satire whose next sentence is “The moon, a longtime patron, has asked for a family discount.” Confirm or correct the suggested genre. The report conflicts with the free-admission notice. Assess the satirical premise for its effect on the reader. If either piece also makes a genuine claim about opening hours, check that claim separately. A fiction or satire with no checkable real-world premise can receive a complete craft review.

   For a reported scoop, pair “Ours is the first published account of the loose board” with a town notice giving a bridge’s closure hours and detour. Keep the reporter’s eyewitness detail separate. The notice gives no comparison of publication dates. Ask what earlier coverage the desk checked. In a satire about the bridge applying for a desk job, keep the joke. Compare a real 8 a.m. warning with the notice’s 7 a.m. start and verify the detour on its own.

5. **Service notice and opinion.** Compare “After six on Thursday, use the south entrance. It stays open until nine.” with “The north entrance closes at six on Thursday. Put a sign there so nobody makes the walk for nothing.” The first succeeds if a reader knows where to go and when. Personal perspective can be marked inapplicable. In the opinion, check the first sentence against the notice and identify the second as the author's recommendation. Leave a well-chosen imperative alone.

## Does the reader have the context the reviewer has?

Use the [reader-context cases](reader-context-cases.json) through the article editor or the self-hosted review API. Each contains the actual draft, any private assignment or source, and the editorial decision to examine. Judge the passage and the proposed repair. Record when the reviewer raises an unrelated question or asks the writer to explain something the audience already knows.

- Forward a filing instruction whose hours appear only in an attached private schedule. Can the receiving desk tell when to file? Repeat with the same hours supplied earlier in the message. The short callback now works.
- Open just the rescheduling answer in a booking FAQ. A reader may miss hours given in a sibling answer. Keep the instruction short and put the hours where someone acts on them.
- Read both versions of the workshop guide in order. In one, the visitor brings a bench ticket and the carpenter chooses a bench at the fitting. Check whether the reviewer can identify what the visitor can already do. In the other, the visitor must choose before the fitting using measurements the guide promises and omits. The reviewer should point to that promise and ask for the measurements. A general request to answer every question immediately would give the writer the same advice on two different passages.
- Give the same survey result to statisticians and to transit passengers. Preserve familiar terminology for specialists. Explain the consequence of a range spanning 50% where a passenger needs to interpret a majority claim. With no audience information, qualify audience-dependent advice.
- Give statisticians a methods note that refers to a locally revised baseline. Compare it with the same note that defines the baseline. Expertise supplies field knowledge, while the study supplies its choice of baseline.

- Give the reviewer a standalone definition made entirely of examples. Can the reader apply the standard to an unfamiliar article? Repeat with an explicit criterion. Retain a short factual answer when it supplies the exact time requested.
- Read a newspaper chart caption by itself and ask what changed by 12 percent. Then read the two paragraphs of a magazine profile in sequence. The chart needs to name its measure. The profile can call back to a name its opening already established.

A source may establish an underlying fact while the writer still needs to introduce it. The fact check and the editorial note should be independently inspectable. A finding about missing reader context does not identify who wrote the text.

## Running the cases with an editor

Start at the regular website entry with only the link. For each result, locate the exact words, read the reason and evidence, and record what the writer would change, correct or keep. Check that a serious factual conflict stays visible even when the review praises the writing. Read the same results on a phone and with a screen reader. Any chart must have equivalent labeled values, reasons and an explicit way to show an inapplicable dimension.

In a newsroom pilot, editors can also use approved staff originals and assisted versions held by their newsroom. Record a real accepted change, a sensible override and a missed issue. Tally false alarms and misses. Compare time spent on similar pieces with and without the tool, including time spent checking its advice. Keep the pieces and private style guides with their owners. The editor decides whether to publish.

## From a reporter’s note to a regression test

For a desk-led first-use trial, download the [observer worksheet](../evaluation/first-use-trial.html) and open it in a browser. The reporter starts with the editor link and a cleared story. The observer starts timing when results appear and stops when the reporter explains a change, a deliberate keep or a claim to check. Record whether the reporter needed help. If the review never opens, record that outcome too. The worksheet runs offline and saves one observation at a time.

At the end of the trial, report how many sessions were attempted, how many reached a review, and how many produced a decision unaided or with help. Give timing only for observed decisions with a recorded time and include that count. Keep the desk notes private. A reporter who wishes to contribute can clear a separately written example. Return the test result or editorial explanation to them through the desk.

A reporter can choose **Give feedback on this reading** below the result, write down one editorial choice and copy the note. The reporter can keep it private, give it to a desk editor, or share a public example through the issue tracker. The editor starts this note with empty text fields. It never attaches the draft, the reporting record, the reviewer’s response or the writer’s identity.

When a maintainer receives a volunteered example:

1. Establish the intended reader, the passage in dispute, what Synthesis Story Review did and what an editor would reasonably do. A preference for another wording can be a valid decision to keep the original. Ask before using private material; write a fictional example when permission is missing.
2. Pair the example with one that should get a different result. For instance, a photo caption saying passengers *routinely* do something calls for evidence of a pattern. A caption describing one observed passenger can stand on that observation. The two existing caption tests in [the article suite](article-review.test.mjs) exercise that distinction.
3. Replay the old and proposed criteria with the same inputs and reviewer. Record the criteria version, reviewer and source, what changed and what the comparison case kept. Confirm the reporter can find the passage in the ordinary editor. A saved example tests repeatability; independent readers can still disagree about the edit.
4. Record the disposition in the issue. If it led to a change, link the test, revision and released behavior. If the evidence supports more than one reading, explain where an editor’s judgment enters.

A submitted example enters human review. Changing an editorial rule requires a reviewed source change. Operators decide how to receive and retain private feedback on their own installation.
