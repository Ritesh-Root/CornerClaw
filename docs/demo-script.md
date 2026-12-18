# CornerClaw demo · The ₹99 walk

![CornerClaw’s shopkeeper offers yellow socks priced 99.](img/banner.png)

**Target length · 2 minutes 30 seconds.** The finished cut runs 2:37 and is attached to the [v1.0.0 release](https://github.com/Ritesh-Root/CornerClaw/releases/download/v1.0.0/CornerClaw-demo.mp4). Open on the socks. Come back to that same pair when the shopper gets directions. The shops and inventory are fictional. Use actual WebChat replies for the results and label any cuts that shorten a wait.

[Title image](img/banner.png) · [Quote animation](img/quote-round.gif) · [Still version](img/quote-round.png) · [Architecture](img/architecture.png) · [Hold](img/hold.png) · [Photo to upload](../scripts/photo/price-board.png)

## Before recording

Complete the [local setup](../README.md#try-webchat). Start a clean demo only if you can discard the previous demo inventory changes, requests and holds. Run `npm run reset-demo` with the demo Gateway stopped to restore the fictional stock and age three PhoneHub listings.

```sh
caffeinate -i npm run model          # Terminal 1 on macOS. Wait for the model to load.
npm run gateway                      # Terminal 2
npm run cron:setup                   # Terminal 3, once with the Gateway running
npm run dashboard                    # Select CornerClaw
```

- Warm up the model with a throwaway chat. Open a fresh buyer chat for each new shopping request. Keep the hold and the owner’s approval in their respective existing chats.
- Record the model turns first. Capture the images at their original aspect ratio, then use them as short cutaways. Keep the actual prices, status labels and elapsed times visible.
- Hide account details, notifications, shell prompts, the dashboard URL, access tokens, .env files and private Gateway state.
- If the shops are closed, use the isolated checks below. They use fresh inventory and all-day hours. Run one check at a time.

## Shot list

### 0:00–0:15 · A pair of socks

**Show** the [storefront](img/banner.png), then the price tag. Cut to an empty buyer chat.

> I need one pair of socks. The shop four hundred metres away has them for ninety-nine rupees. The owner knows that. I don’t. Can I find them without calling every shop on the street?

### 0:15–0:43 · Give a shop its inventory

**Show** the [tailor’s draft and approval](owner-transcript.md) briefly. Switch to Daily Threads Garments. Attach the [price board](../scripts/photo/price-board.png) with “Here is my price board. Add these items. Wait for my OK before publishing.” Compare the board and all three drafts. Only after reviewing them, send “OK, publish those three.”

> The tailor can type one price. The clothing shop can send a whole board. Here are the gloves, the cap and the muffler. The owner checks each price and quantity before anything goes live.

**Look for** gloves at ₹199 with 10 in stock, the cap at ₹149 with 6 and the muffler at ₹249 with 4. The [recording](photo-transcript.md) shows why a human checks the draft. The model spelled “Woollen” as “Woolen”.

### 0:43–1:12 · Ask three repair shops

**Show** “I am in Koramangala. My iPhone 12 screen cracked, cheapest fix nearby today?” Cut briefly to the [architecture board](img/architecture.png) while the agents work. Return to the [silent-shop run](fallback-transcript.md) and point to the two live quotes and the unconfirmed ₹4,800 listing. Label the deliberate offline shop on screen.

> My buyer agent sends one request to each matching shop. The shops check their own listings and submit prices through the CornerClaw plugin. I’ve silenced one shop here. After sixty seconds, its last listed price appears with a warning. I can still compare the other two offers.

### 1:12–1:30 · Switch to selling

**Show** a fresh buyer chat. Send “Sell my broken Redmi Note 10 near Koramangala. Who offers the most?” Highlight the [₹2,100 offer above ₹1,500](buyback-transcript.md).

> Now I’m selling a phone. Only verified shops can bid here. The buyer ranks the highest offer first. The same TypeScript code weighs distance, trust and how recently a price was checked.

### 1:30–2:05 · Walk to the shop

**Show** a new buyer chat. Send “I am in Koramangala. Socks, fast, I will walk.” Play the [quote sequence](img/quote-round.gif) once during the wait. Return to the [actual ranked reply](agent-session-transcript.md#walk-in-product). Send “Hold 1. Please send directions.” Show the pending receipt and directions, then the [hold tag](img/hold.png). Switch to Daily Threads and ask “Which holds are pending? Show the hold ID, item, quantity and expiry.” before the automatic check runs. Send “Accept hold <ID>” with the ID from that reply.

> Back to the socks. Two shops answer. Daily Threads is closer and cheaper. I ask for one pair, and the shop sets it aside for fifteen minutes. I get directions. The owner sees the same deadline, and can accept the exact hold by its ID. Accepting keeps the original expiry.

### 2:05–2:22 · What happens tomorrow?

**Show** the PhoneHub freshness question, then the two-minute and 24-hour rows from `npm run simulate-day`. The simulation runs on a copy of the database.

> Every morning the agent asks which old prices are still good. A background check handles unanswered holds and frees stock when time runs out. A day later, the registry deletes the request and its rounded location.

### 2:22–2:30 · Close

**Show** the [README](../README.md#try-webchat) with the five setup commands and finish on the storefront.

> One message, two prices, a short walk. Six agents, running locally on one Mac.

## Recording notes

Use these commands for repeatable takes. Keep the local model running. Each end-to-end check starts its own temporary Gateway.

| Take        | Command                        | What to keep in the edit                                                      |
| ----------- | ------------------------------ | ----------------------------------------------------------------------------- |
| Tailor      | `npm run e2e -- --owner`       | One ₹850 jacket relining draft, then approval                                 |
| Price board | `npm run e2e -- --photo`       | The image, three drafts and publication after approval                        |
| Repair      | `npm run e2e -- --silent-shop` | Two replies, one fallback and the original 60-second deadline                 |
| Buyback     | `npm run e2e -- --buyback`     | The higher offer first                                                        |
| Walk-in     | `npm run demo`                 | Prices, pending receipt, directions, the owner's inbox and “Accept hold <ID>” |

The five morning jobs run two minutes apart from 09:00 India time. To capture the morning question on demand, find `freshness-phonehub` in the list, run that job and open PhoneHub’s chat.

```sh
npm run openclaw -- automations list
npm run openclaw -- automations run <id> --expect-final
```

**Allow time for the real turns.** On the recorded Apple M5 with 16 GB, the [three live repairs](agent-session-transcript.md#screen-repair) took 57.4 seconds, the [silent-shop case](fallback-transcript.md) 81.8 seconds, [buyback](buyback-transcript.md) 55.0 seconds and [socks](agent-session-transcript.md#walk-in-product) 90.0 seconds. The generated board took 28.2 seconds to draft and 7.9 seconds to approve. Times vary. For a four-minute cut, let more of these waits play out and show the owner approving a hold.

If the dashboard cannot attach an image, use the photo check in the table. If a take fails, show the corresponding transcript and label it as a previous run. Stop the Gateway and model with Ctrl+C when finished.
