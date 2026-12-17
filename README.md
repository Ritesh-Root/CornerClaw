# ClawBazaar

A shopper needs one pair of socks. A nearby store has them, but its inventory is offline and a small delivery order may carry extra fees. ClawBazaar gives each neighbourhood shop an OpenClaw agent so an owner can update stock by text and a shopper can find a place to walk to.

**Milestone 1** runs locally. It includes an OpenClaw plugin, a SQLite inventory with five fictional shops and 40 listings, and a deterministic quote ranker. Live agent conversations, timed quotes, holds, scheduled maintenance and chat channels are upcoming milestones.

## Try it locally

Start in the project root with Node 26.12.1+ and npm. The setup uses a POSIX shell. No model key or Telegram tokens are needed for this milestone.

```sh
cp -n .env.example .env
npm ci
./scripts/setup.sh
npm test
npm run smoke
```

Setup builds the plugin, regenerates the local OpenClaw config from [the template](config/openclaw.config.example.json), migrates the database, adds missing fixtures and verifies both tools through the OpenClaw runtime. Repeating setup preserves existing prices. Keep changes in the template or local environment file. The generated config lives under the ignored `.openclaw/` directory. The default inventory lives in `data/bazaar.db`.

The smoke check uses an isolated database and synthetic agent identities. It rejects an unauthorized edit, changes the Daily Threads socks price from ₹99 to ₹95 as its own shop agent, then searches as the buyer. At the simulated 1 PM opening-hours check the two listed offers are ₹95 at 0.40 km and ₹119 at 1.02 km. The check leaves the demo inventory untouched.

Use `npm run inspect` for the loaded tool names and `npm run seed` to restore missing fixtures. To enable the staged-credential check in another checkout, use `git config --local core.hooksPath .githooks`.

## How it works

```mermaid
flowchart LR
  Owner[Shop agent] -->|listing_upsert| Plugin[Bazaar plugin]
  Buyer[Buyer agent] -->|search_nearby| Plugin
  Plugin <-->|inventory and audit| DB[(SQLite)]
  Buyer -.->|planned agent messages| Owner
  Owner -.->|planned quote_submit| Plugin
  Plugin -.->|planned quote_collect| Rank[Deterministic ranker]
  Cron[Planned cron jobs] -.->|refresh and expire| Owner
```

- Search takes keywords such as `5G phone`, `iPhone 12 screen` or `broken Redmi Note 10`, a kind and a location. All keywords must match title or tag tokens. It returns nearby candidates by distance. It filters by budget, stock, status and buyback verification.
- The ranker compares price, distance, freshness, trust and service turnaround, reverses price preference for buyback and separates closed shops. The smoke check uses listing prices only.
- A vendor identity comes from the OpenClaw caller context and registry. New products require stock. Marking an upload with `from_photo` forces a draft. Only the later confirmation tool will publish drafts.
- All locations and offers are fictional. The test landmark is 12.935, 77.624 in Koramangala, Bengaluru.

## Scope

The target is a walk-in shopping workflow for [All I Want for Clawmas](https://dev.to/challenges/openclaw-2026-12-16). Product searches, service quotes, buyback offers and timed holds are the four planned interactions. Future work includes payments, delivery, reviews, verification/KYC, multiple cities, standalone apps, an official WhatsApp Business integration and open protocols such as ONDC.

[Design decisions](DECISIONS.md) · [Disclosures](DISCLOSURES.md) · [MIT license](LICENSE)
