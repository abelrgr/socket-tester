# Ask the AI

Press **Ask AI** in a session. It can explain an error, write a scenario, make a mock server or draft a message, and you can
ask anything else about the traffic.

It only proposes. Nothing is sent, saved or changed until you press the button under the answer.

## With your own key

Socket Tester has no AI of its own. You add your key of the [Anthropic API](https://platform.claude.com), and the usage is
billed to your account.

The key stays in the memory of the tab. It goes from there straight to Anthropic, and the server of Socket Tester never
sees it. When you close or reload the tab, it is gone.

The model is Claude Opus 5.6, and you can write another one in **Settings**, **AI**. Anthropic keeps what is sent to this
model for 30 days. When it declines a question, Anthropic can pass it to another of its models, at the price of that one.

## With a model on your computer

Install [Ollama](https://ollama.com), download a model and choose **Local model** in **Settings**, **AI**. No key is needed,
and nothing leaves your computer.

Ollama only accepts pages opened from `localhost`. If you open Socket Tester with another name, start it with
`OLLAMA_ORIGINS=https://your-address`. Small models make more mistakes when they write files.

## What is shared

Each question sends the address, the names of the headers and up to 60 messages: the last ones, and the ones around the
message you have open. **See what** shows the exact text.

Before that, whatever looks like a secret is changed for `[hidden]`: tokens, passwords, keys, cookies and the values of
fields with names like those. Secret variables are already only a name. It finds the usual ones, not all the possible ones,
so look at the text first if the session has private data.
