# CornerClaw WebChat session

Recorded via OpenClaw chat.send and chat.history using cornerclaw-local/qwen3.5-4b. The test used a fresh database with fictional shops open at all hours. The timings include Gateway RPC overhead after startup.

## Walk-in product

**Shopper** I am in Koramangala. Socks, fast, I will walk.

**Buyer agent**

> 1. Daily Threads Garments — ₹99 · 0.4 km · ✅ live quote
> 2. PhoneHub Electronics — ₹119 · 1.02 km · ✅ live quote
>    Reply "hold 1" for a 15-minute hold or "map 1" for directions.

OpenClaw called search_nearby, quote_request_create, 2 nonblocking sessions_send calls, then quote_collect. The request took 30.9 seconds from creation to the last stored offer. The full shopper turn took 50.6 seconds.

- Daily Threads Garments · ₹99 · 0.4 km · live_agent
- PhoneHub Electronics · ₹119 · 1.02 km · live_agent

## Walk-in hold

**Shopper** Hold 1. Please send directions.

**Buyer agent**

> Pending owner approval at Daily Threads Garments for 1 × Cotton socks. Expires in 15 minutes (18 Dec, 19:04 IST).
> https://www.google.com/maps/dir/?api=1&destination=12.932,77.626

The registry recorded one pending unit at the first-ranked shop. The vendor agent read the pending hold in its inbox. The owner can accept or decline. If the owner stays silent for 2 minutes, the maintenance service accepts it.

## Shop inbox

**Owner** Which holds are pending? Show the hold ID, item, quantity and expiry.

**Shop agent**

> **Pending Hold:**
>
> - **Hold ID:** cfaa26e9a0c7cbb22c7f
> - **Item:** Cotton socks
> - **Quantity:** 1
> - **Expires:** 18 Dec, 19:04 IST
>
> Please reply with:
>
> - **Accept hold cfaa26e9a0c7cbb22c7f**
> - **Decline hold cfaa26e9a0c7cbb22c7f**

## Owner accepts

**Owner** Accept hold cfaa26e9a0c7cbb22c7f.

**Shop agent**

> Hold cfaa26e9a0c7cbb22c7f is now accepted.

The registry verified the owner's decision against the original hold. Exactly one pair remained reserved until the same deadline.
