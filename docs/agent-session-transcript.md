# CornerClaw WebChat session

Recorded via OpenClaw chat.send and chat.history using cornerclaw-local/qwen3.5-4b. The test used a fresh database with fictional shops open at all hours. The timings include Gateway RPC overhead after startup.

## Screen repair

**Shopper** I am in Koramangala. My iPhone 12 screen cracked, cheapest fix nearby today?

**Buyer agent**

> 1. Second Life Phones — ₹3,900 · 0.93 km · ready in 4 h · ✅ live quote
> 2. FixIt Mobile Care — ₹4,500 · 0.6 km · ready in 3 h · ✅ live quote
> 3. PhoneHub Electronics — ₹4,800 · 1.02 km · ready in 5 h · ✅ live quote
>    Reply "map 1" for directions.

OpenClaw called search_nearby, quote_request_create, 3 nonblocking sessions_send calls, then quote_collect. The request took 39.9 seconds from creation to the last stored offer. The full shopper turn took 57.4 seconds.

- Second Life Phones · ₹3900 · 0.93 km · live_agent
- FixIt Mobile Care · ₹4500 · 0.6 km · live_agent
- PhoneHub Electronics · ₹4800 · 1.02 km · live_agent

## Walk-in product

**Shopper** I am in Koramangala. Socks, fast, I will walk.

**Buyer agent**

> 1. Daily Threads Garments — ₹99 · 0.4 km · ✅ live quote
> 2. PhoneHub Electronics — ₹119 · 1.02 km · ✅ live quote
>    Reply "hold 1" for a 15-minute hold or "map 1" for directions.

OpenClaw called search_nearby, quote_request_create, 2 nonblocking sessions_send calls, then quote_collect. The request took 59.1 seconds from creation to the last stored offer. The full shopper turn took 90.0 seconds.

- Daily Threads Garments · ₹99 · 0.4 km · live_agent
- PhoneHub Electronics · ₹119 · 1.02 km · live_agent

## Walk-in hold

**Shopper** Hold 1. Please send directions.

**Buyer agent**

> Pending owner approval at Daily Threads Garments for 1 × Cotton socks. Expires in 15 minutes (18 Dec, 02:01 IST).
> https://www.google.com/maps/dir/?api=1&destination=12.932,77.626

The registry recorded one pending unit at the first-ranked shop. The vendor agent read the pending hold in its inbox. The owner can accept or decline. If the owner stays silent for 2 minutes, the maintenance service accepts it.
