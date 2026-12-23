# Record and compare

## Record

Press **Record** in a session. It starts with what is still in memory, so you can also keep something that already
happened. Press **Stop recording** when you have enough.

Each recording is a file in the `recordings` folder of the server, with one message per line. You can download it, send it to
someone and add it again in **Settings**, **Data**. The names of your secrets are in the file, and never their values. What
the server sent is kept as it came, so look at it before sharing it.

### Change its name

In the list of recordings, open the menu with the three dots and choose **Rename**. From there you can also download it or
delete it. The name is changed inside the file and in what you download. In the `recordings` folder the file keeps the name
it was made with, so the links to it still work. While it is recording, stop it first.

### With the chat with the AI

What you ask [the AI](ai.md) about a session is kept in its recording, with the answers and the name of the model. It
includes what you asked before pressing **Record**. When you open the recording, the chat is there, and you can go on
asking about it. Whoever gets the file can read the chat too, even without a key.

If you are not recording, press **Save the session with this chat** in the panel. It makes a recording with the messages in
memory and the chat, in one step.

## Compare with another server

Open a recording and press **Compare with another server**. The same messages are sent again at the same pace, and the
answers are compared. It is a quick way to know if a release broke something.

| Result  | Meaning                                     |
| ------- | ------------------------------------------- |
| Changed | A value, a type or a field is not the same  |
| Slower  | The answer took at least three times longer |
| Missing | It never arrived                            |
| New     | It is not in the recording                  |

Ids and times are left out, because they always change. If another field does not matter, press **Ignore**. When the data is
different every time, choose **Only the shape**: it compares which fields there are and their types.

Only the first minute of a recording is compared, and silences longer than 3 seconds are made shorter.
