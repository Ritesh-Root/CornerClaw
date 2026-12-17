# ClawBazaar

A shopper needs one pair of socks. A shop 400 metres away has them, but its stock is offline and a small delivery order may carry extra fees. ClawBazaar lets the shopper ask once, compare local offers, then walk over. Each shop gets an OpenClaw agent and can update inventory in chat.

**Milestone 3** runs locally through OpenClaw WebChat. One buyer and five shop agents use two first-party skills and 12 registry tools. All shops, offers, verification flags and locations are fictional. The target is [All I Want for Clawmas](https://dev.to/challenges/openclaw-2026-12-16).

## Try WebChat

Use a POSIX shell in the project root. The tested setup is macOS on Apple silicon, Node 26.13.1 and npm 11.20.0. Node 24.22.1+ on 24.x or 26.12.1+ is supported by the project. Install the Xcode Command Line Tools on macOS if needed to compile better-sqlite3. The default model needs no hosted credentials or Telegram account.

```sh
npm ci
./scripts/setup.sh
npm run model
npm run gateway
npm run dashboard
```

Leave the model running in one terminal. Its first launch downloads about 3.5 GB of checksum-verified files. Once the server reports that the model has loaded, start the Gateway in a second terminal. Run the dashboard command in a third terminal and select **ClawBazaar**. Stop the two foreground processes with Ctrl+C when finished. Keep dashboard handoff links private.

The local model launcher targets Apple silicon. For another machine or an existing OpenAI-compatible endpoint, see [Model options](#model-options). The Gateway uses loopback port 19871. The model uses 19870. The scripts leave your regular OpenClaw profile alone.

### Example conversations

Use a fresh buyer chat for each example. Keep the hold follow-up in the same chat. The configured landmark is Koramangala, Bengaluru. If asked, give that landmark instead of a real location.

- “I am in Koramangala. My iPhone 12 screen cracked, cheapest fix nearby today?”
- “I am in Koramangala. Socks, fast, I will walk.” Then send “Hold 1. Please send directions.”
- “Sell my broken Redmi Note 10 near Koramangala. Who offers the most?”
- “Which 5G phones under ₹12,000 are available in Koramangala?”

Select a ranked product in a separate message such as “hold 1”. The plugin checks the selection, quantity and duration against that chat before it reserves stock. A pending hold reserves one unit for 15 minutes by default. The shop owner can accept or decline. If the owner stays silent for 2 minutes and the listing is still active with enough stock, the hold is accepted automatically and the shop's trust and response scores drop slightly, at most once a day. The check runs every 2 minutes, so this happens 2 to 4 minutes after the hold. To test owner chat as the local Gateway operator, select a vendor agent in a separate chat, ask for its listings, then try “Draft cotton gloves ₹120, 6 pairs” and approve the draft after review. A shop owner can also send a photo of a price board. The agent turns each line into a draft and publishes only after the owner says OK. The regular demo uses India time and shop hours. Closed shops appear separately. The isolated checks below work after hours.

## Reproduce the checks

Read the recorded [shopper conversation](docs/agent-session-transcript.md), [silent-shop fallback](docs/fallback-transcript.md), [buyback offers](docs/buyback-transcript.md), [owner approval](docs/owner-transcript.md) and [price-board photo](docs/photo-transcript.md). All five use fictional inventory.

| Command                                                | What it checks                                                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `npm test`                                             | Vitest checks for tool behavior, ranking, atomic stock, identity, notification privacy, routing and migrations        |
| `npm run smoke`                                        | Compiled tool factories with an isolated SQLite inventory and synthetic caller contexts                               |
| `npm run inspect`                                      | Runtime registration of all 12 tools, the four policy hooks and the maintenance service                               |
| `npm run e2e`                                          | Live screen-repair and socks searches, exact ranked replies, a pending hold, directions and receipt in the shop inbox |
| `npm run e2e -- --silent-shop`                         | One shop receives the request with its tools disabled, exercising the full 60-second deadline                         |
| `npm run e2e -- --service`, `--product` or `--buyback` | A single live scenario                                                                                                |
| `npm run e2e -- --owner`                               | An authenticated shop operator creates and approves one service draft                                                 |
| `npm run e2e -- --photo`                               | A shop owner sends [a price-board photo](scripts/photo/price-board.png); three drafts appear, then go live after OK   |
| `npm run simulate-day`                                 | Runs a day of housekeeping on a copy of the database and prints auto-accepted, expired, no-show and purged counts     |

The end-to-end checks need the model server running. They start their own temporary authenticated Gateway, use WebChat's `chat.send`, `agent.wait` and `chat.history`, then compare the replies with actual SQLite rows. Test shops are open all day. The fixture is removed on exit. Append `--record` to save the curated transcript. Review generated text before sharing. The debug setting `BAZAAR_KEEP_TEST=1` retains private Gateway state in an ignored directory, including credentials. Never publish it.

## How it works

```mermaid
flowchart LR
  Chat[Shopper in WebChat] --> B[Buyer agent]
  B -->|search_nearby and quote_request_create| P[Bazaar plugin]
  B -->|sessions_send with opaque ID| V[Matching shop agents]
  V -->|quote_request_open and quote_submit| P
  P <-->|transactions| DB[(SQLite)]
  B -->|quote_collect| P
  P -->|ranked offers| B
  B -->|hold_item| P
  B -->|hold notification| V
  Owner[Shop owner] --> V
  V -->|listing_upsert and hold_respond| P
```

1. The buyer skill extracts short item keywords, a kind, a location and an optional budget. Search checks active listings and available quantities. Buyback requires a verified shop.
2. The plugin rounds the location, stores an opaque buyer reference and starts a 60-second request. OpenClaw queues each notification as a separate shop turn. If the buyer skips a send, the plugin lists the missed targets once and keeps the original deadline. Vendor agents consult their own listings and submit structured quotes to SQLite.
3. The collector waits without locking out other agents. It labels a silent shop's listed price as unconfirmed. Ranking runs in TypeScript and considers price, distance, freshness, trust and service turnaround. Buyback favors higher offers. The collector delivers up to three open offers directly to chat. The shopper can then ask for directions.
4. The buyer can reserve an available product. Pending and accepted holds reduce available stock until expiry. The shop receives a separate notification. An owner can ask “Which holds are pending?” in the shop chat. A peer cannot forward this private inbox, edit stock or approve reservations.

| Who can act                                 | Registry tools                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Shopper through the buyer agent             | `search_nearby`, `quote_request_create`, `quote_collect`, `hold_item`                      |
| Shop agent for its own requests             | `quote_request_open`, `quote_submit`                                                       |
| Direct shop owner through that shop's agent | `vendor_profile`, `listing_upsert`, `listing_confirm`, `listing_list_mine`, `hold_respond` |
| Scheduled freshness check on a shop's agent | `listing_list_mine` (read only)                                                            |
| Administrator or internal maintenance       | `stale_report` (hidden from shopper chat)                                                  |

## Housekeeping and freshness

The plugin runs a maintenance service every 2 minutes inside the Gateway. It needs no model. It accepts holds the owner left unanswered for 2 minutes, expires holds after their 15 minutes, deletes quote requests and their rounded locations after 24 hours and drops audit rows after 7 days.

Each morning at 9:00 India time, every shop agent shows its owner the ten listings confirmed longest ago and asks whether they are still correct. Register these jobs once with the Gateway running:

```sh
npm run cron:setup
```

Running it again does not add duplicates. `npm run reset-demo` deletes all holds, requests and inventory edits, restores the fictional inventory and marks three PhoneHub listings as two days old, so the freshness check has something to show.

## Model options

The default is Qwen3.5 4B Q4_K_M via llama.cpp b13417, served locally with its vision projector, so shop owners can send photos. Tests used a Mac with an Apple M5 and 16 GB of memory. For an alternative, copy [.env.example](.env.example) to `.env`, choose `MODEL_PROVIDER=openai-compatible`, set `MODEL_BASE_URL` including the API prefix, and set `MODEL_ID` and any required `MODEL_API_KEY`. Use an endpoint that supports tool calling, streaming chat completions and at least a 32K context. Set `MODEL_VISION=true` only if the endpoint supports images. Rerun setup and use the existing server in place of `npm run model`. Hosted providers receive chat and tool context and may charge for inference.

Setup builds the plugin, resolves absolute paths from [the template](config/openclaw.config.example.json), migrates the database, restores missing fixtures, validates the config and verifies runtime tool registration. Existing prices survive reseeding. The generated `.openclaw/`, local model files and `data/bazaar.db` are private. Edit source config and skills in the repo. To enable the staged secret check in a new checkout, run `git config --local core.hooksPath .githooks`.

## Limitations and future work

The 60-second window starts when the registry opens a request. A full chat turn also includes time for the model to interpret the question, search and present the result. On this Mac, cold starts, repeated runs under load or a silent shop can put the full turn over the 75-second target. The transcripts report both timings.

This is a single-operator demo. Model output can vary. An agent quote reflects its registry, which can be stale. Stock is reserved locally and the demo has no physical shop integration. Use only fictional details. Gateway transcripts are separate from the registry. Telegram delivery is not wired up yet; the demo uses WebChat. Photo reading depends on a small local model, so the owner must review every draft. A hold that was accepted and then expired counts as a no-show, because the demo has no step to mark a pickup as complete.

Payments, delivery, reviews, verification/KYC, multi-city support, standalone apps, an official WhatsApp Business integration and open protocols such as ONDC are future work.

[Design decisions](DECISIONS.md) · [Disclosures](DISCLOSURES.md) · [MIT license](LICENSE)
