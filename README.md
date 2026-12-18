<p align="center">
  <img src="docs/banner.svg" alt="Voxter: a WhatsApp message about an assignment becomes a task with a due date and a reminder" width="100%">
</p>

Voxter reads the WhatsApp chats you choose and picks out what you have to do: assignments, exams, class changes, and things people ask of you.
It adds them to your to-do list, reminds you on Telegram, and can have Alexa read you a summary in the morning.

It runs quietly on a spare Linux laptop. The AI runs online, so an old one is enough.

**[Set it up](SETUP.md)** · **[Project status and decisions](info.md)**

## What you get

| | |
|---|---|
| **Tasks with dates** | Deadlines from English, Hindi or Hinglish messages, photos and PDFs land in your [Vox](https://vox.yuvrajbakshi.com) checklist. |
| **Class changes** | A message with words like "cancelled" or "postponed" is read after about a minute, not with the next batch. |
| **Short summaries** | Long notices arrive as a few sentences. |
| **Questions, not guesses** | If a date is unclear, Voxter asks. You reply "friday 5pm" and it is saved. |
| **Reminders** | At 7:30 the day before and on the day, and one hour before anything with a set time. |
| **Morning brief** | Optional: Alexa reads what is due, your own Alexa list, and the news from your chats. |

## How it works

```mermaid
flowchart LR
    A[WhatsApp<br>chosen chats] --> B[(Laptop)]
    B --> C{Sort}
    C -->|chatter| D[Ignored]
    C -->|matters| E[Find task,<br>date, summary]
    E -->|clear| F[Vox checklist]
    E -->|unclear| G[Question on Telegram]
    G -->|your answer| F
    F <--> H[Reminders on Telegram]
    F --> I[Alexa brief]
```

Messages are read in batches every 45 minutes, so the free AI limits last the day.
Free models on OpenRouter do the work. If they run out or fail, Gemini can take over.

## Quick start

You need Node.js 22.13 or newer, a Telegram account, an [OpenRouter](https://openrouter.ai) key and a Vox account.

```bash
git clone https://github.com/Yuvraj06/Voxter.git
cd Voxter
npm ci
cp .env.example .env
```

Put your keys in `.env`, then connect each service:

```bash
npm run telegram   # pair the bot with your phone
npm run vox        # sign in to Vox
npm run link       # scan the WhatsApp QR code
npm run chats      # choose which chats it may read
npm run check      # test every connection
npm run service    # keep it running in the background
```

[SETUP.md](SETUP.md) explains every step, including Alexa and keeping the laptop awake.

## Talking to the bot

| Send | You get |
|---|---|
| `/tasks` | Everything still to do |
| `/today` | Your morning brief, as it is now |
| `/sync` | New messages read right away |
| `/status` | Whether everything is connected |
| `25 dec` or `friday 5pm` | A date for the task it asked about |

Alerts have buttons too, so you can mark a task done without opening anything.

## Privacy

- **You choose the chats.** Messages from all others are dropped before anything is saved.
- **WhatsApp is read only.** Voxter has no code that sends messages or read receipts.
- **Your login stays home.** The WhatsApp login and saved messages are kept on your laptop. Messages are deleted after 60 days, files after 7.
- **Chosen chats do go to an AI.** Free providers may log what they receive or train on it. That includes what other people wrote, so choose with care.
- **The Alexa brief is a link without a login.** It is off until you switch it on.

## Before you use it

Voxter connects through [Baileys](https://github.com/WhiskeySockets/Baileys), an unofficial library. It is not connected to WhatsApp or Meta, and using it is against WhatsApp's terms.
Reading without sending keeps the risk low, but an account can still be banned.

AI also makes mistakes. Keep an eye on the chats for anything you cannot afford to miss.

## For developers

Each folder in `src/features` is one complete feature with its own logic and data. Shared basics are in `src/core`.

```bash
npm test
```

The tests use stand-ins for every online service, so they need no keys.
