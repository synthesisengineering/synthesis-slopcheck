# Review with your own account

A reporter with an eligible ChatGPT Plus or Pro account can run Story Review on their computer, sign in with OpenAI and get a review in the editor. The review uses the writer’s authorized plan allowance or available credits. Choosing a model, seeing which passages it quoted and applying an edit all happen in Story Review. OpenAI handles sign-in and consent.

## Connect ChatGPT on your computer

From a checkout of this source revision, install the two locked dependency sets and start the personal editor with Node 22.13 or newer. The second dependency set supports previewing a public article link.

~~~sh
npm ci --prefix hosting --ignore-scripts
npm ci --prefix article-input --ignore-scripts
node hosting/personal-editor.mjs
~~~

1. Open the private launch link printed in the terminal in the browser profile you use for ChatGPT. Choose **Open Story Review**. In the editor, **Connect ChatGPT** opens a second tab. Anything you have entered in the draft or reporting fields stays in the first tab.
2. In the second tab, select an account if asked, then choose **Continue with ChatGPT**. OpenAI handles verification and asks whether Story Review may use your plan. If the sign-in expires, choose **Connect ChatGPT** in the draft tab to start again.
3. When the confirmation appears, return to your draft. **Check connection** shows the connected account and available review models. Choose a model, add the article and any reporting, then choose **Review my draft**.
4. Read the five ratings and the passages behind them. **Manage usage in ChatGPT** opens OpenAI’s usage controls. **Disconnect** signs out locally and requests revocation. To switch accounts, disconnect and choose **Connect ChatGPT** again. A plan limit leaves the draft in the editor.

The local process listens on the loopback interface. A private, single-use launch link opens a browser session. It records the installation identifier and account registration in the user’s home directory. The process holds access and refresh tokens in memory. Restarting the process requires signing in again. Review requests go to OpenAI’s documented Responses API with storage disabled for the request. OpenAI’s own policies govern its handling of submitted material. Story Review has no access to previous ChatGPT conversations. [OpenAI’s plan-usage guide](https://developers.openai.com/siwc/token-sharing-open-source/) · [Account and usage controls](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)

## On a public website or a shared installation

A sponsored review takes place in the editor using the site’s configured reviewer. A separate choice under **Review options** prepares a request for a chat you already use. Copy the request, paste it into ChatGPT, Claude or Gemini, then bring the complete reply back to the editor. The request includes the text and sources you provided. You control when to send them. The editor verifies the returned request identifier and matches quotations to the draft and reporting. A private publisher edition can go only to its installation’s authorized reviewer.

OpenAI requires partner approval to offer direct ChatGPT plan usage on a remotely hosted website. A local registration is for its own installation. A hosted operator needs a registered web client, an approved callback and permission for inference as well as identity. [Partner interest form](https://openai.com/form/sign-in-with-chatgpt-interest/) · [Website integration guide](https://developers.openai.com/siwc/website)

## Claude and Gemini

People can use their consumer Claude or Gemini accounts through their normal chat. For a direct review in the web editor, each provider also offers API credentials. Anthropic’s **linked billing** beta lets an eligible Claude Console organization pay Anthropic for requests from a registered app. An administrator or billing owner approves the connection. The review runs under the operator’s data arrangements. A personal Claude subscription cannot fund a third-party app through that program. Google documents project billing for direct Gemini API requests. [Anthropic’s account guide](https://support.claude.com/en/articles/18467148-use-your-claude-platform-account-in-a-third-party-app) · [Claude linked billing](https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing) · [Gemini API billing](https://ai.google.dev/gemini-api/docs/billing)

## How to choose a reviewer

One model reads your article. A source-grounded judgment about a disputed figure can call for different skills from advice about rhythm or a transition. Give the reviewer the assignment, intended reader and records that would let a human editor assess the claim. Decide whether the reason for an edit holds up when you read the quotation in context.

Choose the same model, version or snapshot where available, and rubric when comparing a revision. Another model may help resolve a disputed interpretation. Read each review independently and compare the passages behind the disagreement. If the record is silent, further reporting is the way to resolve the factual question. [Editorial acceptance cases](../tests/editorial-acceptance.md) · [Blinded comparisons](../evaluation/README.md)
