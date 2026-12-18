# Setting up Voxter on the laptop

For the person or the assistant doing the setup. Read `info.md` first: it has the state of the project and the reasons behind it.
Run everything in this folder. Do the steps in order.

**You** marks steps only the owner can do: they need a phone, a password or a key.
An assistant should stop there, ask, and wait. Never ask for a password, token or key in a chat. The owner types them in the terminal or in `.env`.

## 1. Programs
- Node.js 22.13 or newer. Check with `node -v`. The version in Mint's own store is often too old; use https://nodejs.org or nvm.
- `sudo apt install poppler-utils` for reading PDFs
- `npm ci`
- `npm test` must pass

## 2. Keys (You)
1. `cp .env.example .env`
2. Telegram: message @BotFather, send `/newbot`, put the token in `.env` as `TELEGRAM_BOT_TOKEN`.
3. OpenRouter: make a key at https://openrouter.ai/settings/keys, put it in `.env` as `OPENROUTER_API_KEY`.
4. Optional backup: make a Gemini key at https://aistudio.google.com/apikey, put it in `.env` as `GEMINI_API_KEY`. It is used only when OpenRouter runs out or fails.
5. OpenRouter blocks free models that log or train unless you allow them: https://openrouter.ai/settings/privacy

## 3. Connect (You, each in a real terminal window)
1. `npm run telegram`: scan or open the link, press Start.
2. `npm run vox`: Vox email and password. The password is not saved.
3. `npm run link`: scan the QR with WhatsApp > Settings > Linked devices. Wait until it says Done.
4. `npm run chats`: pick only the chats that matter. Their messages go to the AI, including what other people write.

## 4. Check
`npm run check` tries every connection and says how to fix what is missing. It uses 2 OpenRouter requests, and 1 of Gemini if it has a key.
Go on when it says "Everything works."

## 5. Keep it running
1. `npm run service`: starts with the laptop, restarts after a crash.
2. Stop the laptop from sleeping, also with the lid closed. Ask the owner first, this changes the system:
```
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
sudo mkdir -p /etc/systemd/logind.conf.d
printf '[Login]\nHandleLidSwitch=ignore\nHandleLidSwitchExternalPower=ignore\n' | sudo tee /etc/systemd/logind.conf.d/voxter.conf
```
   Then restart the laptop once.
3. Send `/status` to the bot. WhatsApp and Vox should say connected.
4. Full test: let someone else write "Submit the DBMS assignment by tomorrow 5 pm" in a picked chat, then send `/sync` to the bot. An alert should come, and a task in Vox.

## 6. Alexa morning brief (optional, last)
The brief becomes a link without a login. Anyone who has the link can read it.
1. In Vox, make a top level folder called `Alexa`.
2. `npm run alexa`: prints SQL the first time. **You** paste it into Supabase > SQL Editor > Run.
3. `npm run alexa` again: prints the link. Set `ALEXA_BRIEF=on` in `.env`, then `systemctl --user restart voxter`.
4. **You**, at https://developer.amazon.com/alexa/console/ask with the same Amazon account as the Echo: create a skill, language English (IN), type Flash Briefing.
   If Flash Briefing is not offered for English (IN), stop here. The fallback is a custom skill, see `info.md`.
5. Add a feed: content type Text, update frequency Daily, the link from step 3. Upload any 512 x 512 icon. Turn on testing in the Test tab.
6. In the Alexa app: More > Skills & Games > Your Skills > Dev, enable it. Then More > Settings > Flash Briefing, keep only this one on.
7. In the Alexa app: Routines > new > when you say "good morning" > add action > News / Flash Briefing.

## Everyday commands
- See what it does: `journalctl --user -u voxter -f`
- Stop or restart: `systemctl --user stop voxter`, `systemctl --user restart voxter`
- Change chats: `npm run chats`, no restart needed
- Last saved messages: `npm run recent`
- Read new messages now, for testing: send `/sync` to the bot, or `npm run sync` while Voxter runs
- After an update: `git pull && npm ci && npm test && systemctl --user restart voxter`
- After a Node update: `npm run service` again

## If something is wrong
- WhatsApp logged out: stop the service, `npm run link`, start the service.
- WhatsApp refused the account (403): look at WhatsApp on the phone first. Do not link again before the warning is gone.
- `npm run telegram` says the bot is in use: stop the service first.
- Never run two copies, and never copy `data/` to another computer while this one runs. WhatsApp allows one connection per login.
- Never commit `.env` or `data/`.
