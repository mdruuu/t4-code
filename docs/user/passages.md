# Notes and branches on answers

_T4 Code only._ Select any text in an agent's answer to see **Cite**, **Note** and **Branch**.

## Notes

**Note** marks the passage and lets you write an optional comment to yourself. Saving a note never
sends anything to the agent and never starts a turn.

- Marked passages stay highlighted and show a note chip under the answer. Click the highlight or
  the chip to edit or delete the note.
- Notes are saved on the computer that runs the thread, so they survive reloads and appear on every
  device connected to it. The thread's agents can read them when they look (see below).
- The thread details panel lists a thread's notes under **Outline**; click one to jump back to it.

## Branches

**Branch** asks for a question and starts a new chat from the passage. Pick a mode:

- **Continue** keeps the conversation up to the answer you selected, then asks your question.
  Later turns of the original chat are left out. Some providers cannot continue from an answer, and
  an answer must be loaded in the timeline; use New then.
- **New** starts a fresh chat with only the quote and your question. Project instructions, tools and
  permissions apply as usual, and its agent can read the original chat if it needs more context.

Branch chips appear under the answer each branch came from. A branch opens with a link back to its
passage. Branches of branches work the same way, and each branch is an ordinary chat: it has its
own status, can be settled or snoozed, and Continue branches can merge back like any fork.

## Finding your way

The **Outline** section of the thread details panel shows:

- the path from the first chat to this one, with back and forward through chats you visited and
  arrows between sibling branches;
- the passage this chat branched from;
- this chat's notes;
- **Outline of this chat**: lines the agent labelled `TOPIC:`, `DECISION:`, `DEFINITION:`,
  `CORRECTION:`, `PREFERENCE:`, or `[WORKING: …]`, `[QUESTION: …]`, `[FINISHED: …]`, `[ERROR: …]`.
  Click one to jump to it. Related threads have the same outline behind their expand arrow.

Outlines are read only when you open them, and they never change a chat's status.

## For agents

Agents read notes, a chat's branch source and its branches with the `t3_thread_passages` tool, and
any related chat with `t3_thread_read`. Reading wakes no chat.
