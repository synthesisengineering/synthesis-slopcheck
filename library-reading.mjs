// Purpose-written feature, reporting record and editorial reading for the tutorial.
// The footbridge exercise uses a separate source record and worked ratings.
export const libraryStory = {
  input: {
    genre: "Feature or review",
    draft: `At six on Thursday evening, the branch librarian took the brass key out of her cardigan pocket, looked at it and put it back. For eleven years that key had turned in the front door at six. Across the room, a man in paint-spattered trousers was laying out a job application beside the only scanner that would take two pages at once.

Longer Thursday hours brought twice as many people to the library. The branch is trying an eight o’clock closing for six weeks. At the end of the trial the board will decide whether to pay for a second evening every week. What it knows about the first Thursday depends on which side of the front door you were standing.

The man at the scanner had come straight from work. He had photographed his references on a phone, but the application asked for a single file. The desk assistant showed him the button that joined the pages. Then she went back to the returns cart and let him type his cover letter in private. He had an interview shirt folded over the back of his chair.

From her desk the assistant could see the top of the scanner lid and the strip of tape that marks the security gate. She could hear every crossing. A delivery driver set the gate off twice, once with a box of printer paper against his chest and again on his way out. Only the inward crossing went into the log.

The gate logged 24 entries on the first late Thursday and 12 the Thursday before. Both counts began at five and stopped when the doors shut. An entry tells you that somebody came in. A reader who went out for dinner and came back made two entries. The counter has no way to tell whether either entry belonged to someone who had never used the branch before.

The board has set aside money for the six Thursdays. That covers the second person the branch needs to keep the doors open after dark. The librarian can move other work to her evening shift. There still has to be someone at the desk when she walks a reader downstairs to the large-print shelves, where the lift opens out of sight of the gate.

At seven, the man sent his application and slid the originals back into a clear plastic sleeve. On his way out, he held the door for a woman in a bakery apron. She asked if there was time to use the copier. The assistant looked at the clock and told her she had nearly an hour. Neither visitor asked to borrow a book.

The librarian is keeping a second record on a clipboard next to the key. There is a line for what somebody needed after six and a box for whether the staff could help. Visitors can pass the clipboard without writing anything. The answers may give the board some idea of which errands fit into an evening that do not fit into a lunch break.

Just before eight, the woman from the bakery brought a warm stack of copies to the desk. The assistant found a rubber band in the till and fitted it around them. This time when the librarian pulled out the brass key, nobody was still standing at the copier.`,
    source: {
      name: "Branch desk log and board trial notice",
      text: `Thursday gate log: 12 entries from 5 p.m. to the 6 p.m. close on April 2. On April 9, the first late Thursday, 24 entries from 5 p.m. to the 8 p.m. close. The gate counts each inward crossing, including a return by the same visitor. It does not identify people.

Board trial notice: The branch will close at 8 p.m. on Thursdays for six weeks. Money for a second staff member on those six evenings is approved. At the end of the trial the board will consider whether to fund a second evening each week.`,
    },
  },
  reply: {
    genre: "Feature or review",
    profile: [
      {id:"reader-value", rating:"Strong", paragraph:8, quote:"There is a line for what somebody needed after six and a box for whether the staff could help.", reason:"The clipboard shows residents what the board could learn about evening visits beyond a door count.", nextStep:"Keep the clipboard and its two questions so readers can follow the board’s decision."},
      {id:"contribution", rating:"Strong", paragraph:3, quote:"He had photographed his references on a phone, but the application asked for a single file.", reason:"The reporter shows what this visitor needed after work and why a phone alone had not solved it.", nextStep:"Keep the detail about combining two pages into one file. It explains why the visitor needed the scanner."},
      {id:"specificity", rating:"Strong", paragraph:5, quote:"Both counts began at five and stopped when the doors shut.", reason:"The common start and different closing times let a reader see what the two counts measured.", nextStep:"Keep the start and closing times alongside the two counts."},
      {id:"clarity", rating:"Developing", paragraph:2, quote:"Longer Thursday hours brought twice as many people to the library.", reason:"The main claim counts people and credits the longer hours. The gate recorded entries over two different spans of time.", nextStep:"Say that the gate logged 12 entries in one hour and 24 in three. To claim that more people came because of the hours, you would need different reporting."},
      {id:"engagement", rating:"Standout", paragraph:9, quote:"This time when the librarian pulled out the brass key, nobody was still standing at the copier.", reason:"The key went back in the librarian’s pocket at six. When it comes out again, we know what two people did with the extra time.", nextStep:"Keep the brass key in the opening and the ending. The second appearance lets the visitors’ errands make the point."},
    ],
    structure: {
      passages:[
        {paragraph:2, quote:"Longer Thursday hours brought twice as many people to the library."},
        {paragraph:5, quote:"A reader who went out for dinner and came back made two entries."},
      ],
      reason:"The lead counts people. Three paragraphs later the reporter shows that the same reader can count twice. Bringing the gate’s unit into the lead would let the reporting agree with itself.",
    },
    findings:[
      {paragraph:2, quote:"What it knows about the first Thursday depends on which side of the front door you were standing.", reason:"A reader may still be wondering what the board counted. The reporter has the unit and the time windows in paragraph five.", action:"explain-link"},
    ],
    facts:[
      {paragraph:2, quote:"brought twice as many people", kind:"unconfirmed", reason:"The gate records repeat entries. A count of distinct visitors and reporting about why they came would be needed to support this claim."},
      {paragraph:5, quote:"24 entries on the first late Thursday", kind:"supported", reason:"The April 9 log gives 24 inward entries for the first extended evening.", evidence:{paragraph:1,quote:"On April 9, the first late Thursday, 24 entries from 5 p.m. to the 8 p.m. close."}},
      {paragraph:6, quote:"The board has set aside money for the six Thursdays.", kind:"supported", reason:"The trial notice approves the additional staff member for those six evenings.", evidence:{paragraph:2,quote:"Money for a second staff member on those six evenings is approved."}},
    ],
  },
};

// An editorial example with independently assigned points for this revision.
// The earlier saved reading above retains its original word-only judgments.
const examplePoints = {"reader-value":82, contribution:84, specificity:86, clarity:48, engagement:94};
export const libraryTrial = {
  input: libraryStory.input,
  reply: {
    ...libraryStory.reply,
    profile: libraryStory.reply.profile.map(row => ({...row, points:examplePoints[row.id]})),
    plan: [
      {kind:"replace", paragraph:2, quote:"Longer Thursday hours brought twice as many people to the library.",
        direction:"Say what the gate counted.", reason:"One reader could enter twice, and the two counts cover different hours.",
        replacement:"The gate logged 12 entries in one hour on April 2 and 24 in three hours on April 9. A visitor who returned counted twice."},
      {kind:"replace", paragraph:5, quote:"An entry tells you that somebody came in. A reader who went out for dinner and came back made two entries.",
        direction:"Keep the dinner example and cut the repeated explanation.", reason:"The reader who comes back after dinner shows how one person makes two entries. The preceding sentence can go.", replacement:"A reader who returned after dinner counted twice."},
      {kind:"move", paragraph:5, quote:"Both counts began at five and stopped when the doors shut.", beforeParagraph:3,
        direction:"Another option is to put the gate figures just after the opening claim.", reason:"Readers would see what the gate measured before they follow the man at the scanner."},
    ],
  },
};
