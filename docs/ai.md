# Ask the AI

Press **Ask AI** in a session. It can explain an error, write a scenario, make a mock server or draft a message, and you can
ask anything else about the traffic. The panel keeps the whole conversation of each session
until the session or the tab is closed. To keep it for longer, [save it with the session](recordings.md).

Who answers is chosen in **Settings**, **AI**: the provider, your key and the model.

It only proposes. Nothing is sent, saved or changed until you press the button under the answer.

## With your own key

Socket Tester has no AI of its own. Choose a provider, add your key, and the usage is billed to your account there:

| Provider   | Where to get a key                                                      |
| ---------- | ----------------------------------------------------------------------- |
| Claude     | [platform.claude.com](https://platform.claude.com/settings/keys)        |
| GPT        | [platform.openai.com](https://platform.openai.com/api-keys)             |
| Gemini     | [aistudio.google.com](https://aistudio.google.com/apikey)               |
| Mistral    | [console.mistral.ai](https://console.mistral.ai/api-keys)               |
| DeepSeek   | [platform.deepseek.com](https://platform.deepseek.com/api_keys)         |
| Grok       | [console.x.ai](https://console.x.ai)                                    |
| Groq       | [console.groq.com](https://console.groq.com/keys)                       |
| OpenRouter | [openrouter.ai](https://openrouter.ai/settings/keys), many in one place |

When you add the key, Socket Tester asks the provider for the models it can use. That tells you at once if the key is
wrong, and it costs nothing. Choose a model from the list, or type the name of another one. The list leaves out the ones
that cannot chat, such as those for images or voice.

Nothing is chosen for you: AI starts when you press **Save**. To change the provider or the model later, choose another one
and save again. Until then the one you had stays in use. With a new key you choose the model again.

The key stays in the tab where you wrote it, and goes from there straight to the provider. On the page you only see
asterisks and its last four characters. Reloading the page keeps the key and the model. Closing the tab, signing out or
**Remove key** forgets it, and another tab asks for its own. If you tell the browser to open a closed tab again, the key can
come back with it. You can have one key for each provider, and change between them.

### When an answer is cut

The browser cuts what it is receiving each time a network of the computer changes, and Docker changes them whenever a
project starts or stops. Socket Tester then asks again by itself, up to two times. The provider may also bill the part that
was lost.

- **If you open Socket Tester on the computer where it runs**, with an address such as `localhost` or `127.0.0.1`, it asks
  again through its own server, which does not suffer those cuts. The question and the key go through it on their way to the
  provider. It does not keep them or write them in its log, and it can only send them to the providers of the table above.
- **If you open it from another computer**, it asks again from the browser, and your key never reaches that server.

`localhost` can also be a tunnel to another computer, for example one made with SSH. In that case the server is there.

What a provider keeps of your questions depends on its terms. Anthropic, for example, keeps what is sent to Claude Opus 5.6
for 30 days. When a Claude model declines a question, Anthropic can pass it to another of its models, at the price of that
one.

## With a model on your computer

Install [Ollama](https://ollama.com), download a model and choose **This computer** as the provider. The list shows
the models you have. Choose one and press **Save**. No key is needed, and nothing leaves your computer.

Ollama only accepts pages opened from `localhost`. If you open Socket Tester with another name, start it with
`OLLAMA_ORIGINS=https://your-address`. Small models make more mistakes when they write files.

## What is shared

Each question sends the address, the names of the headers and up to 60 messages: the last ones, and the ones around the
message you have open. **See what** shows the exact text.

Before that, whatever looks like a secret is changed for `[hidden]`: tokens, passwords, keys, cookies and the values of
fields with names like those. Secret variables are already only a name. It finds the usual ones, not all the possible ones,
so look at the text first if the session has private data.
