const messages = {
  publisher_access: "This edition is unavailable through the configured publisher. Ask your installation operator about access.",
  publisher_unavailable: "The configured publisher connection is unavailable. Try again or contact your installation operator.",
  publisher_changed: "The publisher returned a different edition. Check the current edition against your draft before requesting a review.",
  publisher_reviewer_denied: "The publisher does not permit this edition to be sent to the selected reviewer. Ask your installation operator about the permitted reviewers.",
  publisher_receipt_expired: "Please refresh the publisher preview before sending this draft for review.",
  subscriber_only: "The publisher identifies this article as subscriber-only. Paste a copy you can use, or select a passage in your browser.",
  refused: "The publisher declined Synthesis Story Review’s request. Some sites limit automated readers. Open the page in your browser and paste text you can use.",
  temporary: "Synthesis Story Review could not finish fetching the page. Try the link again or paste the article text.",
  missing: "The publisher says this page is missing or has been removed. Check the link or paste the article text.",
  unsupported: "This link did not return an HTML article page. Paste the article text or a passage you can use.",
  browser_check: "The browser check did not complete, so Synthesis Story Review did not request the article. Try again or paste the article text.",
  invalid_link: "Use a public article link beginning with https:// or http://.",
  unreadable: "Synthesis Story Review could not find readable article text on this page. Paste the article or select a passage in your browser."
};

export class ImportProblem extends Error {
  constructor(code, status = 422, message = messages[code]) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
