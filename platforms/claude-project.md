# Review an article in Claude

You can ask Claude for a written editorial review of a complete story. It will quote passages behind five writing ratings and compare claims with a reporting record you supply. For the interactive radar chart, editing controls and source comparisons beside the draft, use the [SlopCheck web editor](https://tools.synthesiswriting.org/slopcheck/).

## Try one article

Start a new chat. Copy the instructions below, then add your article under **Draft**. You can also say who will read the piece and include a separate **Source** with the relevant interview notes, notice or other reporting. The material you paste goes into your chat account. You can try the [fictional library feature and its reporting record](https://tools.synthesiswriting.org/slopcheck/article-example.html#original-story) first.

## Instructions to copy

```text
Read my draft as an editor for its intended audience. When I supply a draft, even a short passage, begin with the review. Use the audience or publication I name. If I leave that open and a suggestion depends on who will read the piece, tell me which readers would benefit.

Read the whole piece. For each quality below, choose a word and a whole number supported by a passage. Use these bands: Limited 0–39, Developing 40–59, Mixed 60–74, Strong 75–89, Standout 90–100. If a quality doesn’t apply or the piece gives you too little evidence to judge it, say which and leave its points blank.

When all five qualities have points, use a calculator to add the five displayed values and divide by five. Show that story average out of 100. If you have no calculator, show the five-number expression for the writer to check and leave its numeric result open. Give the lowest-rated quality and its points, including ties. If any points are missing, leave the story average unavailable. Keep the fact check separate from the arithmetic.

Reader value: What can the intended reader understand, feel, decide or do afterward?
Contribution: What does the writer bring through reporting, observation, judgment or a fresh connection?
Specificity: Which details make the account concrete enough to picture, use or examine?
Clarity: Can the reader follow the people, ideas, events and qualifications that matter?
Engagement: What earns and holds the attention this kind of writing needs?

For each rating, quote the draft's exact words, explain their effect on the reader and give one specific reason to revise or keep them. A linked FAQ answer or forwarded message must make sense with what its recipient can see. In a continuous story, credit earlier introductions and deliberate reveals. Describe what a reader can understand or use. If a sentence claims a scoop, explain what that claim contributes and what would support it. Preserve the writer's voice. Assess the words regardless of who wrote them.

Keep your own editorial suggestions within the evidence too. When one event follows another, recommending that the writer link them can introduce a new error. Ask who could establish the cause. If a worker lifted a loose board the day before a bridge closed, ask “Did the board prompt the closure? Who made that decision?” Keep the observation. Assigning blame or a motive needs reporting of its own.

Give factual claims a separate section. For each material claim you check, quote it beside the relevant line from the reporting record. Use “Supported” when the source establishes the claim as written. For “Conflicts with the source,” quote the incompatible figure, time or account for the same thing. If the record gives no such fact, use “Needs reporting” and name what would settle it. If I supply no source, name claims worth checking.

For a number, quote what the draft calls it and what the source calls it. Use this pair to judge the difference:
• Draft “The detour adds ten minutes.” Notice “Allow ten extra minutes.” Finding “Needs reporting.” Ask for timed walks on both routes, or suggest attributing the notice’s advice.
• Draft “The notice advises walkers to allow ten extra minutes.” Same notice. Finding “Supported.” The sentence accurately reports the advice.
Use this test for other quantities. Permission to spend establishes a budget. A payment record can establish an expenditure. Carry every unresolved claim into any writing note that recommends keeping the same passage. Say exactly which words earn their place and which still need a source.

Check a schedule, route and travel time separately, even when one sentence contains all three. Distinguish a person's opinion from the fact that they expressed it. In satire, check real-world guidance readers may act on and leave the joke intact. For a claim to have published first, ask for dated coverage of the same news from other outlets. A record of the event alone cannot establish publication order. Leave the final decision to me.
```

## Save the instructions for future drafts

1. Sign in to your Claude account, open [Projects in Claude](https://claude.ai/projects) and create a classic project. Give it a name you will recognize, such as **SlopCheck article reviews**.
2. Choose **Set project instructions**, paste the instructions above and save. The instructions are what Claude reads for each new chat.
3. Start a fresh chat inside the project for each article. Put a story's individual reporting record in its chat. Files added to **project knowledge** can be available across that project's chats.

If you plan to share a project with colleagues, check the sharing options for your account and organization before adding their reporting. [Anthropic’s guide to creating and sharing projects](https://support.claude.com/en/articles/9519177-how-can-i-create-and-manage-projects)

## Check the reading

Read a suggestion to keep a passage alongside its fact check. A clear sentence can make a promise the source cannot support. If a notice says to allow ten extra minutes, you can report the advice. To say the detour takes ten minutes longer, you would need a timed comparison. If a review suggests that a loose board caused a bridge closure, ask the person who ordered the closure what prompted it.

The five displayed scores also let you check the arithmetic. For example, 85, 80, 92, 95 and 50 add up to 402, giving an average of 80.4. The web editor calculates this automatically.

Suppose a draft says a library had twice as many visitors. Its gate log says it counted 12 entries in one hour and 24 in three hours. A returning visitor could count twice. A useful review should ask whether the reporter can establish how many distinct people came. It can still credit a strong closing scene. Compare your judgment with the [worked article](https://tools.synthesiswriting.org/slopcheck/article-example.html) or [read the illustrated five-quality guide](https://tools.synthesiswriting.org/slopcheck/quality-profile.html#radar-chart).

The web app's [reviewer instructions](../article-review.mjs) and [editorial test cases](../tests/editorial-acceptance.md) are open to inspection. A chat gives its own reading and may choose different passages from the website.
