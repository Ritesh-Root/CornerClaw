![The CornerClaw shopkeeper holds up a pair of yellow socks with a 99 price tag under a striped awning.](docs/img/banner.png)

# CornerClaw

**Which shop has a pair of socks I can walk over and buy right now?**

In Koramangala, the answer might be a ₹99 pair just 400 metres away. The shopkeeper knows it’s on the shelf. How do you find out without calling every shop? CornerClaw gives each shop an OpenClaw agent that can check stock and quote a price. Ask once in WebChat, compare nearby offers, then reserve a pair for the walk over.

[Watch the 2:37 demo](https://github.com/Ritesh-Root/CornerClaw/releases/download/v1.0.0/CornerClaw-demo.mp4) · [Try it locally](#try-webchat) · [See the agent conversation](docs/agent-session-transcript.md) · [Explore the architecture](#how-it-works) · [Run the demo](docs/demo-script.md)

## One message, two offers

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/img/quote-round.png">
  <img src="docs/img/quote-round.gif" alt="A shopper asks for socks, a shop checks stock, and the buyer ranks ₹99 ahead of ₹119.">
</picture>

> **Shopper** I am in Koramangala. Socks, fast, I will walk.
>
> **Buyer agent**
>
> 1. Daily Threads Garments — ₹99 · 0.4 km · ✅ live quote
> 2. PhoneHub Electronics — ₹119 · 1.02 km · ✅ live quote
>
> Reply "hold 1" for a 15-minute hold or "map 1" for directions.

In this [recorded session](docs/agent-session-transcript.md), the last quote arrived after 59.1 seconds. The shopper saw the full reply after 90 seconds. Both shop agents ran on one Mac with a local 4B model.

Built for [All I Want for Clawmas](https://dev.to/challenges/openclaw-2026-12-16). The demo uses fictional shops, inventory, prices, verification flags and locations.

## Try WebChat

Use a POSIX shell in the project root. The tested setup is macOS on Apple silicon, Node 26.13.1 and npm 11.20.0. Node 24.22.1+ on 24.x or 26.12.1+ is supported by the project. Install the Xcode Command Line Tools on macOS if needed to compile better-sqlite3. The default model needs no hosted credentials or Telegram account.

```sh
npm ci
./scripts/setup.sh
npm run model
npm run gateway
npm run dashboard
```

Leave the model running in one terminal. Its first launch downloads about 3.5 GB of checksum-verified files. Once the server reports that the model has loaded, start the Gateway in a second terminal. Run the dashboard command in a third terminal and select **CornerClaw**. Stop the two foreground processes with Ctrl+C when finished. Keep dashboard handoff links private.

The local model launcher targets Apple silicon. For another machine or an existing OpenAI-compatible endpoint, see [Model options](#model-options). The Gateway uses loopback port 19871. The model uses 19870. The scripts leave your regular OpenClaw profile alone.

### Example conversations

Use a fresh buyer chat for each example. Keep the hold follow-up in the same chat. The configured landmark is Koramangala, Bengaluru. If asked, give that landmark instead of a real location.

- “I am in Koramangala. My iPhone 12 screen cracked, cheapest fix nearby today?”
- “I am in Koramangala. Socks, fast, I will walk.” Then send “Hold 1. Please send directions.”
- “Sell my broken Redmi Note 10 near Koramangala. Who offers the most?”
- “Which 5G phones under ₹12,000 are available in Koramangala?”

Send “hold 1” as a separate message. The plugin checks the selection, quantity and duration against that chat before it reserves stock. A [pending hold](#housekeeping-and-freshness) reserves one unit for 15 minutes by default.

With the model running, `npm run demo` plays the whole socks walk-in on a temporary Gateway: the shopper's request, two offers, the hold, then the shop owner's inbox and “Accept hold <ID>”.

### Try the shop side

As the local Gateway operator, open **Daily Threads Garments** in a separate chat. Ask for its listings, then send “Draft cotton gloves ₹120, 6 pairs” or attach [this price board](scripts/photo/price-board.png) with “Here is my price board. Add these items. Wait for my OK before publishing.” Compare the drafts to the board before approving them. The [recorded photo session](docs/photo-transcript.md) shows the image and both turns.

The regular demo follows India time and shop hours. Closed shops appear separately. The isolated checks below work after hours.

## Reproduce the checks

Read the recorded [shopper conversation](docs/agent-session-transcript.md), [walk-in with owner acceptance](docs/walk-in-transcript.md), [silent-shop fallback](docs/fallback-transcript.md), [buyback offers](docs/buyback-transcript.md), [owner approval](docs/owner-transcript.md) and [price-board photo](docs/photo-transcript.md). All six use fictional inventory.

| Command                                                | What it checks                                                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `npm test`                                             | Vitest checks for tool behavior, ranking, atomic stock, identity, notification privacy, routing and migrations        |
| `npm run smoke`                                        | Compiled tool factories with an isolated SQLite inventory and synthetic caller contexts                               |
| `npm run inspect`                                      | Runtime registration of all 12 tools, the four policy hooks and the maintenance service                               |
| `npm run e2e`                                          | Live screen-repair and socks searches, exact ranked replies, a pending hold, directions and receipt in the shop inbox |
| `npm run e2e -- --silent-shop`                         | One shop receives the request with its tools disabled, exercising the full 60-second deadline                         |
| `npm run e2e -- --service`, `--product` or `--buyback` | A single live scenario                                                                                                |
| `npm run demo`                                         | The socks walk-in, then the owner reads the inbox and accepts the hold by ID; the deadline must stay the same         |
| `npm run e2e -- --owner`                               | An authenticated shop operator creates and approves one service draft                                                 |
| `npm run e2e -- --photo`                               | A shop owner sends [a price board](scripts/photo/price-board.png). Three drafts appear and go live after OK.          |
| `npm run simulate-day`                                 | Runs a day of housekeeping on a copy of the database and prints auto-accepted, expired, no-show and purged counts     |

The end-to-end checks need the model server running. They start their own temporary authenticated Gateway, use WebChat's `chat.send`, `agent.wait` and `chat.history`, then compare the replies with actual SQLite rows. Test shops are open all day. The fixture is removed on exit. Append `--record` to save the curated transcript. Review generated text before sharing. The debug setting `CORNERCLAW_KEEP_TEST=1` retains private Gateway state in an ignored directory, including credentials. Never publish it.

## How it works

![The buyer messages shop agents. Both sides call tools in the CornerClaw plugin, which stores data in SQLite. Daily cron jobs prompt the shops.](docs/img/architecture.png)

One OpenClaw Gateway hosts a buyer agent and five shop agents. They use [two skills](skills) and [12 registry tools](plugins/cornerclaw/src/tools). Each shop owner manages stock through their own agent. A daily cron job asks each owner which prices still hold. The five jobs start two minutes apart so one local model can answer them in turn.

1. **Ask.** In WebChat, the buyer extracts item keywords, a location, the type of request and an optional budget. `search_nearby` checks active listings and available quantities. Buyback requires a verified shop.
2. **Quote.** `quote_request_create` rounds the location, stores an opaque buyer reference and starts a 60-second window. The buyer uses `sessions_send` to send a request ID to each matching shop. If the buyer misses a shop, the plugin lists the missed targets once and keeps the original deadline. Each shop calls `quote_request_open`, checks its listings and uses `quote_submit` to write a structured offer through the plugin to SQLite.
3. **Rank.** `quote_collect` waits without blocking writes, marks any fallback price as unconfirmed and returns up to three open offers to chat. [TypeScript](plugins/cornerclaw/src/ranking.ts) weighs price, distance, freshness, trust and service turnaround. Buyback favors higher offers.
4. **Hold.** The shopper can ask for directions or reserve a product with `hold_item`. A separate message alerts the shop. Its owner can ask “Which holds are pending?”, sees each hold ID with its India-time deadline, and replies “Accept hold <ID>” or “Decline hold <ID>”. `hold_respond` records the decision only when it matches the owner's own message, and an off-list price needs the owner's own “Quote <request ID> <price>”. A listing price or shop name changes only to what the owner typed in that message. Shop agents cannot message the buyer, forward this private inbox, edit stock or approve reservations.

| Who can act                                 | Registry tools                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Shopper through the buyer agent             | `search_nearby`, `quote_request_create`, `quote_collect`, `hold_item`                      |
| Shop agent for its own requests             | `quote_request_open`, `quote_submit`                                                       |
| Direct shop owner through that shop's agent | `vendor_profile`, `listing_upsert`, `listing_confirm`, `listing_list_mine`, `hold_respond` |
| Scheduled freshness check on a shop's agent | `listing_list_mine` (read only)                                                            |
| Administrator or internal maintenance       | `stale_report` (hidden from shopper chat)                                                  |

## Housekeeping and freshness

![The shopkeeper sets aside the socks beside an hourglass. The tag says HOLD 15 MIN.](docs/img/hold.png)

The clock starts when the shopper asks for the hold. Both pending and accepted holds reserve stock until the original deadline. Accepting a hold keeps the same deadline.

| Starting state    | Event                                                                       | New state  |
| ----------------- | --------------------------------------------------------------------------- | ---------- |
| Available product | The shopper sends “hold 1” for the first ranked product                     | `pending`  |
| `pending`         | The owner agrees, or the automatic check finds a qualifying unanswered hold | `accepted` |
| `pending`         | The owner says no                                                           | `declined` |
| `pending`         | The deadline passes before acceptance                                       | `expired`  |
| `accepted`        | The deadline passes, with no way to record pickup in this demo              | `no_show`  |

The [maintenance service](plugins/cornerclaw/src/maintain.ts) checks every 2 minutes without calling a model. It accepts an unanswered hold after at least 2 minutes if the listing is active and stock still covers it. In practice that takes 2 to 4 minutes. Silence lowers the shop’s trust and response scores at most once in 24 hours.

### A shop’s day

With the Gateway running, register the daily freshness jobs once. Repeating the command is safe.

```sh
npm run cron:setup
```

| When                       | What happens                                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 09:00 to 09:08 India time  | Each agent, two minutes apart, shows its owner the ten listings confirmed longest ago and asks “Still correct?” |
| Every 2 minutes            | The maintenance service accepts silent holds and expires old ones                                               |
| Any time                   | The owner sends a price-board photo or types a change. Drafts wait for OK.                                      |
| 24 hours after a request   | The request and the shopper's rounded location are deleted                                                      |
| 24 hours after hold expiry | The service deletes finished hold records from the registry                                                     |
| After 7 days               | The service deletes old audit entries                                                                           |

`npm run reset-demo` deletes all holds, requests and inventory edits, restores the fictional inventory and marks three PhoneHub listings as two days old, so the freshness check has something to show.

## Trying a different neighborhood

The sample shops are in Bengaluru. For a different street, use a fresh database and change the shops, coordinates and prices in [the fixtures](scripts/fixtures.ts) and the landmark in both the [buyer instructions](agents/buyer/AGENTS.md) and the [buyer skill](skills/cornerclaw-buyer/SKILL.md). Set `CORNERCLAW_CURRENCY` to `INR` or `USD` before seeding. The setting labels amounts without converting them. Opening hours, reminders and receipts currently use India time. The recorded scenarios expect the original fixtures.

## Model options

The default is Qwen3.5 4B Q4_K_M via llama.cpp b13417, served locally with its vision projector, so shop owners can send photos. Tests used a Mac with an Apple M5 and 16 GB of memory. For an alternative, copy [.env.example](.env.example) to `.env`, choose `MODEL_PROVIDER=openai-compatible`, set `MODEL_BASE_URL` including the API prefix, and set `MODEL_ID` and any required `MODEL_API_KEY`. Use an endpoint that supports tool calling, streaming chat completions and at least a 32K context. Set `MODEL_VISION=true` only if the endpoint supports images. Rerun setup and use the existing server in place of `npm run model`. Hosted providers receive chat and tool context and may charge for inference.

Setup builds the plugin, resolves absolute paths from [the template](config/openclaw.config.example.json), migrates the database, restores missing fixtures, validates the config and verifies runtime tool registration. Existing prices survive reseeding. The generated `.openclaw/`, local model files and `data/cornerclaw.db` are private. Edit source config and skills in the repo. To enable the staged secret check in a new checkout, run `git config --local core.hooksPath .githooks`.

## Limitations and future work

The 60-second window starts when the registry opens a request. A full chat turn also includes time for the model to interpret the question, search and present the result. On this Mac, cold starts, repeated runs under load or a silent shop can put the full turn over the 75-second target. The transcripts report both timings.

This is a single-operator WebChat demo. Telegram delivery is not wired up yet, and before shoppers and shop owners are different people it also needs per-buyer daily caps on quote rounds and holds, and a way for a shop's trust score to recover. The registry can be stale, and a local hold cannot reserve stock on a real shop shelf. There is no pickup confirmation, so an expired accepted hold counts as a no-show. Model output can vary. Owners should check each listing drafted from a photo before it goes live. Gateway transcripts are separate from the registry. Use only fictional details.

Payments, delivery, reviews, verification/KYC, multi-city support, standalone apps, an official WhatsApp Business integration and open protocols such as ONDC are future work.

[Design decisions](DECISIONS.md) · [Disclosures](DISCLOSURES.md) · [MIT license](LICENSE)
