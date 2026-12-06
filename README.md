# Toolbox for SillyTavern

Special storytelling prompts behind one button, for SillyTavern. Works best with a **Chat Completion** connection.

| Tool | What it does | Where the result goes |
| --- | --- | --- |
| **CYOA** | Asks the AI for 4 possible next actions (one sentence each, third person) for whoever you pick. | Always shown for you to pick from (in the Toolbox or a pop-up), as editable text. Post one to send `[option]` to the chat as a visible message. |
| **Snapshot** | A purely visual description of anything, with a camera distance (internal view … bird's-eye view) and level of detail. | Chat. Visible to you, **hidden from the AI** by default. |
| **Mindview** | A first-person look inside anyone (your persona by default): internal monologue, thoughts, emotions or sensations. | Chat. Visible to you, **hidden from the AI** by default. |
| **Fast Forward** | Jumps the story to a point you name (the next scene by default) and summarises what happened in between. | Chat. Visible to you **and** the AI. |
| **Direct** | Tells someone what to do next: a character, your persona or the narrator. | A character replies as usual (following your direction); your persona or the narrator gets a message written for them. |
| **Lore** | Writes a lorebook entry: a title and the entry, plus keywords if it isn't Constant. | Added to the lorebook you choose, after you review it. |
| **Picture** | The AI writes an image prompt from the context you choose; SillyTavern's Image Generation draws it. | Chat, as a picture. Visible to you, hidden from the AI by default. |
| **Character** | Creates a character card (or persona) that fits the story: basic details, appearance, personality, background and speech examples. | A new character, after you review it. It joins the group chat, or turns this chat into a group chat. |

## Requirements

- SillyTavern 1.19 or newer.
- The **[Extension Framework](https://github.com/FaraC-Creations/SillyTavern-Framework)** extension (`SillyTavern-Framework`), version 2.x. Without it, the Toolbox doesn't start and its settings drawer says what to install.
- Optional: SillyTavern's **Image Generation** extension, for Picture and portraits.

## Install

1. Install the **[Extension Framework](https://github.com/FaraC-Creations/SillyTavern-Framework)** first.
2. **Extensions → Install extension** → paste the repository URL. Or copy this folder into `data/<user>/extensions/` (current user) or `public/scripts/extensions/third-party/` (all users).
3. Reload SillyTavern.

## Use

- **Wand menu → Toolbox**, or the optional **toolbox button** to the right of the wand (off by default; turn it on in settings), or `/toolbox [tool-id]`.
- **Quick bar:** hover the toolbox button for half a second (or press and hold it on a touch screen, or focus it and press ↑) to get a row of tool buttons. Each one runs that tool straight away, exactly like its slash command with no text. Clicking the toolbox button itself still opens the Toolbox.
- Pick a tool. The pop-up expands with the tool's description, a request line, its options and the editable prompt.
- Press **Generate** (or Enter in the request line).
- The request line is remembered **per chat**, in the chat file. A new chat, or one where you haven't used the tool yet, starts with an empty box, which means the tool's default (such as "the current scene").

Per tool you can set:

- **Review before posting** and **Close immediately** (two small checkboxes at the top of every tool; hover for an explanation). *Close immediately* closes the Toolbox as soon as the request is sent; with review on as well, the result opens in a small pop-up, just as with slash commands. After anything is posted, saved or created, the Toolbox always closes. Defaults:

  | Tool | Review | Close immediately |
  | --- | --- | --- |
  | CYOA | always (you pick) | on |
  | Snapshot, Mindview, Fast Forward, Direct | off | on |
  | Lore, Character | on | off |
  | Picture | on | off |

  CYOA has no Review switch: its options are always shown for you to pick one, also with Close immediately, slash commands and the quick bar.

- **Word target** (every text tool and custom tools): leave it empty for no target, or enter a number of words. The AI is asked for 85–115 % of it, rounded to the nearest 5 (100 → "between 85 and 115 words"), and the response length is raised to fit. It counts the whole result, except per option for CYOA, per section for Character, and the image prompt for Picture (replacing the style's usual length). If you edited a prompt and it has no `{{words}}`, the target is added to its end.
- **Character or persona** (CYOA, Mindview): pick your persona or anyone in the chat. It fills in the request; for CYOA it also sets **Post to chat as**, so the chosen action is posted as that person. You can still type any name.
- **Request**: what fills `{{request}}` in the prompt and output format.
- **Tool options**: drop-downs, numbers or checkboxes; each fills its own `{{placeholder}}`.
- **Prompt spoken by**: System, User or Assistant. The tool prompt is sent as the last message with that role. (Chat Completion only.)
- **Post to chat as**: Narrator, the character (in group chats, any member, with their own avatar), or you.
- **Visible to you / Visible to the AI**: "hidden from the AI" posts the message as a hidden (ghost) message, which you can unhide later with the eye icon.
- **Prompt** and **Chat message format**: fully editable, with a placeholder list. Edited tools show a *Custom* badge and can be reset.

All settings are remembered per tool. When you close the Toolbox, its results are cleared, so it opens fresh next time. If you close it while something is still being written, the result opens in its own pop-up when it's ready.

### Tool Responses

A character can use a tool **instead of replying**: whenever they would reply in the chat, the tool runs and its result is posted as them.

- **Set up:** the toolbox button on a character: in SillyTavern's group member list, its character editor (next to the star), UI Additions' group panel and character pop-up, or Extensions → Toolbox → Tool Responses. The window is the tool's Toolbox panel: pick a tool (CYOA, Snapshot, Mindview, Fast Forward, Picture, or a custom tool), set its request, options, prompt role, reasoning, visibility, prompt and chat message format, and press **Save Tool Response**. It starts as a copy of the tool's current Toolbox settings, with Review off; tools with a character picker start with the character as the subject. **Post to chat as** is locked to the character.
- **On and off per chat:** the switch at the top of the window, the tick in the drawer list, or `/toolresponse` (`state=on|off|toggle`, toggle by default; name the character in a group chat). The setup itself belongs to the character, in every chat. The button is lit while it's on in the open chat.
- **When it runs:** every time the character would reply: after your message, their turn in a group (auto-mode too), Regenerate, the "reply now" buttons, Everyone reply. It runs inside SillyTavern's own reply, so a group waits for it before the next member, SillyTavern's Stop stops it, and `{{char}}` is the character.
- **When it doesn't:** Continue, Impersonate, background requests, swipes of ordinary messages. **Direct** aimed at the character always wins: they reply in their own voice, following your direction. A tool you run yourself with *Post to chat as* set to the character is simply posted (it is never replaced).
- **With RPG Kit:** when you choose an action for the character in RPG Kit (an ability, an item, a roll, or its **Pick for me** button), they reply to that action and the Tool Response is skipped for that reply. Otherwise RPG Kit takes no action for a character with a Tool Response: no automatic picks and no dice on their turns.
- **Context:** not part of the setup. Tools with a context section (Picture, custom tools with a context selector) use this chat's current context for that tool, as ticked in the Toolbox when the turn comes.
- **Review:** if you turn it on, the review pop-up opens on their turn and the chat waits for you. **CYOA** always opens its options for you to pick what the character does; closing without picking posts nothing.
- **Swipes and Regenerate** of a Tool Response's message use that character's Tool Response settings. CYOA messages get fresh options to pick from.
- If the tool can't run (it was deleted or turned off, another Toolbox tool is still generating, or a required request is empty), the character replies normally and you get a notice.

### Interfaces

There are three ways to start a tool (slash command, quick-bar button, big button in the Toolbox) and three interfaces, paired in Extensions → Toolbox → **Interfaces**:

- **Instant**: runs at once with the tool's saved settings (default for slash commands).
- **Quick pop-up**: a small window with the tool's name, the request (and the character picker for tools that have one) and a few essential options, such as Distance and Level of detail for Snapshot. Enter or **Generate** runs it; choices are saved like the full panel's. The small sliders button opens the full panel (default for quick-bar buttons).
- **Full Toolbox**: the whole panel (default for big buttons). A slash command set to Full opens it with the text filled in.

When big buttons are set to Instant or Quick, each has a small sliders button that opens the tool's full panel.

### Swipes and Regenerate

- Swiping right on a message the Toolbox posted runs the same tool again, with the settings stored on that message (the request, options, prompt role and who posted it) and the tool's current prompt, and puts the result in the new swipe. It doesn't show a review pop-up. Picture draws the same prompt again with a new seed.
- Every Toolbox message has a **Regenerate** button (arrows icon) among its message buttons. On the last message it adds a new swipe; on your persona's messages (which SillyTavern can't swipe) and on older messages it replaces the text, with Undo in the notice. For CYOA, it offers fresh options to pick from.
- A regeneration sees the chat only up to the message it replaces, as when it was first written: the message itself and anything after it are left out of the prompt.

### Streaming and posting

- With **streaming** switched on in your Chat Completion settings, results appear as they are written: in the Toolbox, in review pop-ups and in the /cyoa options pop-up. Wrappers (such as the `***` lines) and other finishing touches are added once the text is complete. SillyTavern still builds the prompt as usual (preset, cards, lorebooks, Author's Note); the Toolbox then sends it and streams the reply.
- With **Review** off and **Close immediately** on, the Toolbox closes as soon as you press Generate. The reply streams straight into the chat, and SillyTavern's Stop button stops it (what was written so far is kept). Slash commands and the quick bar work the same way whenever review is off.
- Result pop-ups have **Regenerate** (CYOA's has **New options**) to write a fresh result in place.
- Streaming text never scrolls itself to the bottom, so you can read from the top at your own pace.
- If your provider refuses a request with **400 Bad Request** (for example Z.ai/GLM's "The messages parameter is illegal"), the Toolbox retries once with a strict layout: System only at the start, then alternating User/Assistant messages, ending with a User message. Z.ai gets that layout from the start. If it is still refused, you get a plain explanation with the provider's own words. A person is named only when the error points at their message (for example OpenAI's `messages[N].name` error).
- Results are framed with `***` lines (which show as thin dividers). Formats you edited yourself are not changed.
- If a character in the chat is named **Narrator**, **Game Master**, **GM**, **Dungeon Master**, **DM** or **Storyteller** (or the narrator name from the settings; any capitalisation), choosing *Narrator* posts as that character instead of as a system message.

### Direct

- **Who acts:** your persona, the narrator, or any character in the chat. **What should they do?** defaults to "Take the most sensible action for the current situation."
- A character replies through SillyTavern's own reply generation, with your direction added for that one reply, so it uses that character's own card, streams as usual and can be swiped. **Swiping that reply uses the same direction again.**
- Your persona or the narrator gets a message written by the Toolbox (with review, if that is switched on). Review applies only to these; characters always reply in the chat themselves.
- If the character's reply doesn't arrive (some providers refuse a System message in the middle of the chat), the direction is sent once more as a User message, and you're told so.

### Picture

- **What to picture**, **Framing** (portrait, full body, scene, wide, close-up) and **Prompt format**: natural sentences (for Flux, DALL·E and similar) or comma-separated tags (for Stable Diffusion and Pony). Both follow the same order: subject + pose/action → appearance/clothing/details → props/materials → composition/framing/perspective → environment/background → lighting/color/mood. Natural sentences are written as flowing paragraphs, with a new paragraph for each new subject.
- **Two stages:** Picture's prompt (editable as usual) first asks for a rich prose **description** of the picture, from the chosen context. The picture module then converts the description into the image prompt in a second request, which sees only the description. The conversion drops what is out of frame or hidden, makes poses and positions unambiguous, simplifies confusing details, removes names, and applies the format, filter and length. **Word target:** the description aims for your number of words, and the prompt for a quarter more. Without one, the description is 150–250 words.
- **Art style**: None (the default, leaving the style to your Image Generation settings), Photorealistic, 3D render, Anime, Manga, Cartoon, Drawing, Painting, Watercolour, Pixel art or Fantasy concept art. The AI doesn't write it: a fixed style line (camera and lens for photos, screentone and ink for manga, and so on, as a sentence or as tags) is added to the end of the prompt when the picture is drawn. It is shown under the prompt box as "Added when drawing: …". So you can change the style and press **Draw again** to see the same prompt in another style, without writing a new prompt. The posted picture's saved prompt includes the style line.
- **Filter**: None (the default), Anime, Black and white, Cinematic, Photographic, Storybook, Dark and moody or Soft and pastel. It changes how the AI writes the prompt: Anime asks for vivid colour words, large expressive eyes and exaggerated expressions; Black and white leaves out every colour word and includes "black and white" and "monochrome"; and so on. A filter applies when the description is converted, so after changing it, press **Convert again** to rewrite the prompt without a new description.
- **Image settings** (collapsed): **Aspect ratio** (Auto from the framing by default: portrait and full body 2:3, scene 3:2, wide 16:9, close-up 1:1; or your Image Generation setting, or a fixed ratio). It keeps the number of pixels of your Image Generation size, in multiples of 64, so it suits SD 1.5 as well as SDXL or Flux. **Steps**, **CFG scale** and **Seed** are empty by default, meaning your Image Generation settings are used. These apply to that one picture only; Image Generation restores its own settings afterwards. Some sources only allow certain sizes (DALL·E) or ignore steps and CFG. If your SillyTavern's `/imagine` doesn't accept these options, the section is hidden.
- **Context for the prompt writer** (collapsed): Picture writes from a focused prompt, not the full roleplay prompt, so only what is ticked here is sent. See **Context** below.
- The prompt writer never uses names (image models don't know your characters, and a name can pull in someone else or be drawn as text). It describes each person by their looks and covers age, build, hair colour and style, eye colour, skin tone, distinctive features, clothing with colours, and expression, taken from the context. Character portraits follow the same rules.
- **In the full Toolbox** (Review on, Close immediately off, the defaults): Generate writes the description and then the image prompt, with **Regenerate** beside Generate for a fresh one. The description comes first, collapsed, above the editable prompt box. You can open it, edit it and press **Convert again** to rewrite only the prompt. Each step's progress shows just above its box ("Describing the scene…" above the description, "Writing the image prompt…" above the prompt, "Drawing the picture…" above the picture). You can also type or paste your own prompt. **Draw picture** (greyed while the box is empty) draws it in the same window, between the box and the button, which then reads **Draw again**. **Post to chat** sits beside it and closes the Toolbox. Everything is kept until you post or switch chats.
- From slash commands, the quick bar, or with Close immediately on, the same workbench opens in a pop-up: the prompt is converted from the description as it opens.
- Without review, the prompt goes straight to Image Generation and the picture is posted. With review on, you can edit the prompt or ask for a **New prompt**, **Draw** the picture, **Draw again**, and then **Post to chat**. Once drawn, **Open image file** opens the saved picture in a new tab and **Copy file location** copies where it is saved.
- It uses your Image Generation settings (source, model, size, style, negative prompt). If Image Generation isn't set up, the tool explains how and shows the prompt so you can copy it.

### Lore

- **Add to lorebook** defaults to the chat's lorebook, then the first globally active lorebook. If there is neither, pick one (the full list is there). This choice is not remembered between chats.
- **Constant** (on by default) makes the entry always active. Turn it off and the AI also writes trigger keywords.
- The AI sees the titles already in the lorebook, so it doesn't repeat them.
- With review on, the result opens in a pop-up where you can change the lorebook, title, keywords and text, or **Regenerate** it, before saving. With review off it is saved straight away, unless something is missing (such as which lorebook), in which case the pop-up opens.

### Character

- Tick what to generate: **basic details**, **appearance**, **personality**, **background** and **speech examples**. Everything goes into the card's Description, except speech examples, which go into **Examples of dialogue** as prose paragraphs, each starting with `<START>`.
- **Start a group chat with … and the new character** (in a one-on-one chat) uses SillyTavern's own **Convert to group** (which asks you to confirm and copies the messages and chat settings), then adds the new character. With **Delete the old chat after converting** on (the default), the one-on-one chat is then deleted, but only if the group chat holds every one of its messages; otherwise it is kept and you get a notice. In a group chat this option is **Add the new character to this group chat**.
- **Generate a persona instead** creates a persona (the character you play). Speech examples then go at the end of the persona description, without `<START>`. **Switch to this persona once it is created** is on by default.
- **Make a portrait** (off by default; shown when Image Generation is available) with a **Portrait prompt format**, **Portrait art style** (added when drawing, as in Picture), **Portrait filter** (as in Picture) and **Portrait image settings** (aspect ratio 2:3 by default, the shape SillyTavern uses for avatars; steps, CFG, seed): after the details, the picture module describes the character's portrait from them, converts that into an image prompt, and Image Generation draws the avatar. With review on, the pop-up has the picture workbench under the details: **Write portrait prompt**, the editable prompt with its collapsed description (**Convert again**), **Draw portrait** / **Draw again**, and **Use the portrait as the avatar**. With review off, it all happens automatically. Without a portrait, new characters and personas get SillyTavern's default image.
- Whether the new character joins a group chat is decided from the chat that was open when you pressed Generate. In a group chat it is added to that group without reloading the character list (which could take you out of the group); if the group's member list is open it is redrawn, and if that isn't possible you're asked to reload SillyTavern to see them there (they are in the group and can reply either way). If you've moved to another chat by the time it is created, nothing is converted and you get a notice.

### Custom tools

Press the grey **+ Custom tool** button in the Toolbox (it only appears in the full Toolbox) to build your own tool:

- a **name** (it also becomes the slash command, e.g. "Sky Watch" → `/skywatch`; names that clash with existing commands are refused), an **icon** and a short description;
- the **request line** label and its default;
- the **prompt**, with a clickable key of placeholders: `{{request}}`, `{{detail}}`, `{{words}}`, your drop-downs' placeholders, `{{char}}`, `{{user}}`, `{{lastMessage}}`;
- which **controls** the tool shows: character or persona picker, level of detail, word target (`{{words}}`), **context selector** (`{{context}}`; hover over it for the caveats: no preset instructions, no reuse of the chat's prompt cache), "Prompt spoken by", "Post to chat as". Hidden controls use the defaults you set;
- **custom drop-downs**, like Snapshot's Distance: each option has a label and the text it puts into the prompt;
- **visible to you / to the AI** and the **chat message format** (`{{output}}` is the AI's answer).

Custom tools appear in the Toolbox, the quick bar and as slash commands. Open one in the Toolbox to **Edit** or **Delete** it.

**Import / export** is in Extensions → Toolbox → Custom tools. Export saves the tools you tick to a `.json` file. When an imported tool's name is already taken you can **Replace** yours, **Keep both** (the import is renamed "Name (2)") or **Skip** it.

### Moving and resizing

Every Toolbox pop-up has a header bar at its top: drag it to move the pop-up, and close it with the **×** at its right (like Escape). The grip at the bottom-right corner resizes it. When the header is focused, the arrow keys move the pop-up (Shift for bigger steps) and Home puts it back; double-click the header to reset its place and size. Pop-ups remember where you left them on this device, and are kept on screen if the window gets smaller. **Reset pop-up positions** in the settings forgets them all. This works the same in every extension built on the Extension Framework.

### Slash commands

Every tool has a command: its name in lowercase with spaces removed. Text after the command is the request.
The tool runs with the settings you last chose for it in the Toolbox (or its defaults), without opening the Toolbox.

| Command | Example | Result |
| --- | --- | --- |
| `/cyoa` | `/cyoa` or `/cyoa Mira` | A small pop-up with just the options. Edit any of them, then post one. With no text it uses the person last picked in the Toolbox; naming someone in the chat also posts as them. |
| `/snapshot` | `/snapshot the old lighthouse` | Posted to the chat (or shown in a pop-up if "Visible to you" is off). |
| `/mindview` | `/mindview the innkeeper` | As above. |
| `/fastforward` | `/fastforward the next morning` | As above. With no text it skips to "the next scene". |
| `/direct` | `/direct Draw your sword.` | The chosen character replies following the direction (or your persona / the narrator gets a message). |
| `/picture` | `/picture the lighthouse at dawn` | Writes the image prompt, draws it, and posts the picture (with review pop-ups if review is on). `/image` belongs to Image Generation. |
| `/lore` | `/lore the drowned bell` | The new entry in a review pop-up, then saved to the lorebook. |
| `/character` | `/character a weary ferryman` | The new character in a review pop-up, then created. |

With a tool's **Review** on, its command shows the result in an editable pop-up first. With no text, tools with a character picker (CYOA, Mindview, and custom tools that have one) use the person you last picked; other tools use their default request.
Tools added by other extensions get a command too (set `command: 'name'` in the definition to choose it).

### Settings (Extensions panel, left column)

Input-bar button on/off (off by default; it sits in the shared slot right of the wand, in a fixed order with other extensions' buttons) · Interface size, Reasoning and Connection, each with **Use framework default** (ticked: the Extension Framework's setting; unticked: the Toolbox's own) · Reset pop-up positions ·
Narrator name · Delete the old chat after converting · Turn individual tools on/off · Reset all prompts · Tool Responses · Custom tools (import and export) · Interfaces. The Reasoning group (extra tokens, continues, retry, little-room cutoff) has **Use framework default** on each. **Connection** is used by tools that send their own focused request (Picture, portraits, custom tools with a context selector); tools that write in the story use your chat connection, because they use your preset's whole prompt.

### How generation works

Toolbox sends tools "in the story" through the Extension Framework, so the model sees the full chat context: preset, character card,
persona, world info, author's note and history. Hidden (ghost) messages are not sent, so a Snapshot or Mindview hidden from
the AI never influences later replies. The tool prompt gets the chosen speaker role (this also works when "Squash system messages" is on), and other extensions leave that message alone. If your provider refuses the request (400), it is sent once more in a stricter layout (System only at the start, ending with a User message).

**When the AI stops responding** (a stalled stream, or no answer within the time limit without streaming), the request is sent once more or stopped, as set in the Extension Framework's drawer under **Stalled responses**; the status says "No response for 20 s…" while it waits.

**Stop.** The Toolbox's own Stop button stops its tool. SillyTavern's Stop button stops a result streaming into the chat (and a regenerated Toolbox message), not a tool working in the Toolbox window.

**Other extensions.** Each run tells the framework who it is about (Mindview's or CYOA's character, Direct's target, whoever the result is posted as), so extensions such as RPG Kit can decide what to add to the prompt.

## Context

Picture, and custom tools with a context selector, send a focused prompt with only the context chosen in their **Context sent to the AI** section. It is the same panel as in UniversalGenerator and UI Additions:

- **What it holds:** lorebooks (as chips), characters and personas, and the recent messages (a switch and a slider), with an estimate of its size.
- **Lorebook entries:** click a lorebook's chip to see its entries and tick or untick any of them. By default a lorebook gives its enabled constant entries and the entries the recent chat would trigger (keyword and secondary-key matches within the lorebook's scan depth, with its case and whole-word settings; not probability, groups, timed effects or recursion). Your changes are kept as changes from that default.
- **Saved per chat:** the choice is kept per tool and per chat, in the chat file.
- **The default:** until you change something, it is the last 5 messages, your current persona, every character in the chat except narrators (Narrator, Game Master, GM, Dungeon Master, DM, Storyteller or your narrator name), and the global lorebooks, the chat's lorebook and those characters' lorebooks. The default follows the chat, so a character added to the group is included.
- **After you change something:** the choice stays as you set it. **Use the default** goes back.
- **How much is sent:** everything you chose, as long as it fits in your **Max context** setting (Chat Completion's, or Text Completion's when you use that). The room is worked out just before sending, with SillyTavern's tokenizer for your model: your Max context, minus the answer's room (the response length or your own Response length, whichever is larger, plus the extra tokens for reasoning when they apply), minus the rest of the request, minus a small safety margin (3 %, at least 200 tokens). There is no other limit, so a large context window takes a large context. Every extension on the Extension Framework works this out the same way.
- **When it doesn't all fit:** lorebook entries go first (least important first), then the oldest messages, then character cards; your persona is kept longest. An item too big to fit is skipped and smaller ones after it still go in; recent messages are never kept with a gap. A character card (or your persona) too long to fit whole is shortened, ending "[…shortened to fit]", rather than left out, keeping room for the recent messages. A notice says what was left out or shortened.
- **If the model says the request is too long** (your Max context may be set higher than the model accepts), the tool tries once more with a shorter context and says so.

Lore and Character use SillyTavern's roleplay prompt (your preset, character card, chat and World Info), so they have no context selector.

## Redraws

Nothing the Toolbox shows changes more than 10 times a second: streamed text is shown at most 10 times a second, the busy spinner turns in 8 steps, and panels open without animating. Each redraw re-blurs the background in themes that use blur, which can load the GPU.

## Reasoning (thinking models)

Reasoning tokens count against the response length, so a thinking model can use up the room and tool results come back cut off. For the Toolbox's own requests only (never your chat):

- **Reasoning** (Extensions → Toolbox, or the Extension Framework's default):
  - **Off where possible** (default) asks the provider not to think. SillyTavern sends "thinking: disabled" to Z.ai (GLM), DeepSeek and Moonshot, and a higher reasoning effort is lowered to Low for other providers.
  - **Low** keeps reasoning but lowers its effort.
  - **Same as chat** leaves it as your chat settings have it.
- **Reasoning settings:** the Toolbox drawer's Reasoning group (reasoning mode, extra tokens, continues, retry, little-room cutoff), each with "Use framework default"; they're explained in the Extension Framework's drawer. Each tool can also choose its own **Reasoning** and **Continues** in its panel (Continues shows only while that tool reasons; empty uses the Toolbox's number). **Answer now** appears next to Stop (and in the tool pop-ups) while the AI is thinking.
- How they work: The extra tokens are added to the response length when the model may still think; if a provider refuses the larger limit, the request is sent again without it. When the model reasons but returns no answer, it is first asked to carry on reasoning from where it stopped (as many times as Continue unfinished reasoning says; 0 by default), then the retry sends the request once more with reasoning off, with all its reasoning added. With **Retry when little room is left after reasoning** (framework drawer, 15 % by default), a streamed answer whose reasoning left too little of the response length is stopped before it shows and goes straight to that retry; the status says so. Stopping a tool never triggers any of these.

**Per tool.** Each tool's panel has its own **Reasoning** dropdown: **Default** (the Toolbox's setting, named in brackets), or Off where possible, Low or Same as chat for that tool alone. It doesn't change Direct's character replies, which follow your chat.

**Seeing it think.** While the model reasons, the Toolbox says so: "Thinking… (120 words of reasoning)" next to the spinner, "*Thinking… (120 words)*" in a message being streamed into the chat, and "Describing the scene: thinking…" in Picture's and portraits' status lines.

**Reading the reasoning.** The reasoning itself is shown wherever the result is: a collapsed **Reasoning** box above the result in the Toolbox window, in the options and result pop-ups, in the Lore and Character review windows, and one per stage in Picture's and portraits' workbench. The box only appears when the model reasoned; click it to open. Results posted to the chat (and regenerated swipes) keep their reasoning in SillyTavern's own reasoning block above the message, which opens or stays closed according to SillyTavern's **Auto-Expand** setting. With Chat Completion, tools that write in the story go through the framework's sender, streamed or not, so their reasoning can be shown (and continued); with Text Completion, SillyTavern removes it.

## Pictures (Picture and portraits)

Picture and Character portraits use the Extension Framework's picture workbench, shared with your other picture-making extensions. SillyTavern's Image Generation extension draws the pictures.

## Writing a tool

Create `tools/mytool.js`, export a definition and add it to `tools/index.js`. Other extensions can call
`window.Toolbox.registerTool(def)` instead.

```js
export default {
    id: 'weather',                 // unique; letters, numbers, - and _
    name: 'Weather',
    icon: 'fa-cloud-sun-rain',     // any Font Awesome solid icon
    order: 50,                     // position in the grid
    summary: 'Describe the sky',   // small text on the big button
    description: 'Shown when the tool is open. Macros like {{char}} work.',
    request: {
        label: 'Where?', placeholder: 'here', default: 'the current location', required: false, hint: '',
        // Optional: a drop-down of the persona and the chat's characters above the request line.
        // syncPostAs: true also sets "Post to chat as" to the picked person.
        // picker: { label: 'Character or persona', syncPostAs: false },
    },
    options: [
        // select: {{mood}} becomes the chosen choice's `prompt` text
        { id: 'mood', type: 'select', label: 'Mood', default: 'calm', choices: [
            { value: 'calm', label: 'Calm', prompt: 'Keep the weather calm.' },
            { value: 'storm', label: 'Stormy', prompt: 'Make it a storm.' },
        ] },
        { id: 'hours', type: 'number', label: 'Hours ahead', min: 0, max: 48, default: 0 },          // {{hours}}
        { id: 'omen', type: 'checkbox', label: 'Add an omen', prompt: 'Hint at an omen.', promptOff: '' }, // {{omen}}
        { id: 'extra', type: 'text', label: 'Extra notes', placeholder: '' },                         // {{extra}}
    ],
    defaultRole: 'system',         // system | user | assistant
    defaultPrompt: 'Describe the weather at {{request}} in {{hours}} hours. {{mood}} {{omen}} {{extra}}',
    output: {
        kind: 'post',              // 'post' (posts text) or 'choices' (list of options to pick from)
        template: '---\nWeather at {{request}}:\n{{output}}\n---',
        postAs: 'narrator',        // narrator | character | user
        visibleToUser: true,
        visibleToAI: false,
    },
    // Option extras: choices/default/label/hint may be functions; persist: false keeps a value
    // for the current chat only; showIf: (values) => boolean; group: 'Heading' for checkboxes;
    // noPlaceholder: true leaves an option out of the placeholder key.
    // ui: { speaker, postAs, visibility, template }   hide standard controls (hidden ones use defaults)
    // placeholders(values, request) => ({ name: text })  extra {{placeholders}}; may be async
    // placeholderDocs: [{ id, label }]                list them in the placeholder key
    // generateOptions: (values) => ({ responseLength: 1200 })
    // execute(api) => true | false                     take over the whole run (return false to continue normally)
    // buildMessages(prompt, values) => messages         send a focused message list instead of the roleplay prompt
    // renderExtra({ state, save, fid }) => Element      add a section to the tool's panel
    // postsDirectly: (values, state) => boolean         for custom kinds: posts without a pop-up (Toolbox may close at once)
    // defaults: { review: false, close: true }          starting values of the Review / Close immediately checkboxes
    // reviewLabel, reviewHint                            wording of the Review checkbox
    // Optional hooks:
    // transformOutput(raw, values) => string          tidy the text before posting
    // parseChoices(raw, count) => string[]             for kind 'choices'
    // handleResult(raw, api) => Promise<void>          take over completely; api has
    //   { request, values, format(text), post(text, {as, hiddenFromAI}), showChoices(list), showText(text), setStatus(text, type), close() }
    // generateOptions: { responseLength: 300 }         extra arguments for generateQuietPrompt
};
```

## Notes

- The default Snapshot, Mindview and Fast Forward chat message formats follow the requested layout
  (`---` / title line / text / `---`). In Markdown, a line of text directly followed by `---` can render as a heading.
  If the last paragraph of a result shows up large and bold, add an empty line before the closing `---` in
  **Chat message format**.
- If the Assistant role is chosen, some models treat the final message as the start of their own reply.
