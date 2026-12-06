# Open an article from the Apple share sheet

On iPhone, iPad or Mac you can make a Shortcut that opens the Synthesis Story Review editor with a published article link ready to preview. Use the publisher’s public link. For a private draft or selected passage, copy the text, open the editor and paste into **Your draft**.

1. In Shortcuts, create **Preview in Synthesis Story Review**. Turn on **Show in Share Sheet** and accept URLs and Safari web pages.
2. Add **Get URLs from Input**. Use **Get Item from List** to take the first URL, then **URL Encode** it.
3. Add a **Text** action. Enter `https://storyreview.synthesiswork.org/#url=` followed immediately by the **URL Encoded Text** variable. Add **Open URLs** with that Text as input.
4. Share a public article in Safari and choose your shortcut. In Synthesis Story Review, choose **Preview article**, check the headline and last paragraph, and edit anything the importer missed. **Review my draft** requests the model reading.

Only the article’s link travels through the share address. If a publisher requires sign-in, the editor offers paste or a selected passage. An organization hosting Synthesis Story Review can substitute its own editor address in step 3.
