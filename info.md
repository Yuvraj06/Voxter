# info.md

Last updated: 2026-12-18

## What this is
Voxter reads chosen WhatsApp chats on an always-on laptop and finds assignments, class changes, exams and tasks.
It puts tasks in Vox, sends alerts and reminders on Telegram, and can give a morning brief on Alexa.

## Stack
- Node.js 22.13 or newer: has SQLite built in, so there is nothing to compile on the slow laptop
- Baileys (npm package `baileys`, version pinned): reads WhatsApp without a browser, so it is light
- SQLite on the laptop: the WhatsApp login, messages, tasks and outgoing alerts, in `data/`
- OpenRouter free models: sorting and summaries
- Gemini (optional): backup when OpenRouter runs out or fails. Same model as the Vox app.
- Telegram bot: phone notifications and buttons
- Supabase: the same project as Vox. Tasks go into the Vox tables, the Alexa brief into a public bucket.
- poppler-utils: reads PDFs

Runs on: Linux Mint, 5th gen i3, 16 GB RAM. Slow processor, so no AI runs on the laptop.

## Run it
First time: follow `SETUP.md`.
- `npm start`: run in this window. `npm run service`: run always, in the background.
- `npm run link`, `npm run telegram`, `npm run vox`, `npm run alexa`: connect each service
- `npm run chats`: pick chats. `npm run recent`: last 20 saved messages.
- `npm run sync` (or `/sync` on Telegram): the AI reads new messages now, for testing.
- `npm run check`: try every connection. `npm test`: run the tests.

## How it works
1. `whatsapp` saves messages of picked chats, and downloads their photos and PDFs.
2. `brain` reads waiting messages every 45 minutes, or after about a minute for words like "cancelled". One model sorts, a second one writes tasks and summaries.
3. Clear tasks go to `tasks`, then Vox. Unclear ones become a question on Telegram.
4. `reminders` sends one message at 7:30 with what is due today and tomorrow, and a reminder one hour before anything with a time.
5. `vox` syncs every 2 minutes, both ways: ticking a task in Vox also stops its reminders here.
6. `brief` writes the Alexa text and uploads it when it changed.

Each folder in `src/features` is one slice with its own data. `src/core` has the shared basics. `src/index.js` joins them.

## Current state
Everything above is built. 56 tests pass, against fake Telegram, AI and Supabase services.
Checked for real: the WhatsApp QR code shows, the OpenRouter addresses exist, and Gemini accepts the shape of our requests.
Not tried yet: a real WhatsApp account, real AI answers, the real Vox database, Telegram, a real PDF, the auto-start on Mint, and Alexa.

## In progress
- Setup on the laptop with `SETUP.md`.

## Next up
1. Set it up on the laptop, until `npm run check` says everything works
2. Watch the first days: which messages are wrongly dropped or wrongly kept. Tune the texts in `brain/sorter.js` and `brain/writer.js`.
3. Alexa brief, after checking Flash Briefing exists for English (India)

## Decisions
- 2026-12-18: Telegram for notifications. The Vox app only syncs when opened, and Apple push needs a paid account.
- 2026-12-18: Baileys over whatsapp-web.js. No hidden Chrome on a slow laptop.
- 2026-12-18: The main WhatsApp number is used, there is no spare one. So: read only, no read receipts, no online status, no full history, slow reconnects. After a logout or refusal it stays off until `npm run link`.
- 2026-12-18: Unpicked chats are dropped in memory, before saving. Baileys' own ignore setting is not used, because it answers every skipped message with an error, which a normal WhatsApp Web does not do.
- 2026-12-18: Two models. `nvidia/nemotron-3.5-decision-8b:free` sorts, but cannot write text. `nvidia/nemotron-3.5-super-vl:free` writes and reads images, with `google/gemma-4-31b-it:free` as backup.
- 2026-12-18: Starting with the free 50 requests a day. 10 are kept for urgent messages. When none are left Gemini takes over, up to 20 requests a day. Without Gemini, urgent looking messages are passed on as they are.
- 2026-12-18: Providers that log or train on messages are accepted.
- 2026-12-18: When the sorter is unsure the message is kept. A missed deadline is worse than one extra alert.
- 2026-12-18: Two morning reminders per task, the day before and the day itself, in one 7:30 message. Plus one hour before, only for tasks with a time.
- 2026-12-18: Voxter adds no reminders to Vox, or the phone would ring twice. Vox still shows its own nudges from the due date.
- 2026-12-18: "WhatsApp Reminders" in Vox is a checklist, not a folder. Vox folders show no tick boxes.
- 2026-12-18: Voxter signs in to Vox as a normal user. The Vox connector login is blocked from adding tasks.
- 2026-12-18: Alexa uses a Flash Briefing, no follow-up questions. The feed is a file in Supabase, so the laptop is not open to the internet. Off until switched on, because the link has no login.
- 2026-12-18: Messages and closed tasks are deleted here after 60 days, files after 7. Vox keeps its tasks.

## Known issues
- Baileys is unofficial and against WhatsApp's terms. A ban is possible even when only reading.
- Free OpenRouter models come and go. Change them in `.env`.
- The free sorting model logs what it gets, and its page asks users not to send personal data.
- Voice notes, videos, Word and PowerPoint files are not read.
- If you move a Voxter task onto a Vox board and tick it on Telegram, it is done but stays in its column.
- Flash Briefing for English (India) is not confirmed. If it is missing, build a small custom skill that reads the same file.
- Flash Briefing changes can take 30 minutes to reach Alexa.
- If the laptop itself is off, nothing can tell you. The date at the start of the brief shows if it is old.
