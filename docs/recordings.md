# Record and compare

## Record

Press **Record** in a session. It starts with what is still in memory, so you can also keep something that already
happened. Press **Stop recording** when you have enough.

Each recording is a file in the `recordings` folder of the server, with one message per line. You can download it, send it to
someone and add it again in **Settings**, **Data**. The names of your secrets are in the file, and never their values. What
the server sent is kept as it came, so look at it before sharing it.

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
