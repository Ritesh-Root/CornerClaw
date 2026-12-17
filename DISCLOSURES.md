# Disclosures

ClawBazaar development began on December 17, 2026 for the DEV OpenClaw Challenge, Round 2. This repository was initialized for the challenge. The product brief and starting SQL schema came from the project author. Codex assisted with implementation, documentation and testing.

- The plugin runs on [OpenClaw](https://github.com/openclaw/openclaw) 2026.12.14. The installed SDK and official guides informed the implementation.
- Runtime dependencies include [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) and [TypeBox](https://github.com/sinclairzx81/typebox).
- Development tools include Node.js, npm, TypeScript, tsx, Vitest, Prettier, @types/node and @types/better-sqlite3. Exact versions and transitive dependencies are recorded in the lockfile.
- The buyer and vendor skills were written for this project. No third-party ClawHub skills were installed.
- Milestone 2 used the [Unsloth Qwen3.5 4B Q4_K_M quantization](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF) in text mode through [llama.cpp b13417](https://github.com/ggml-org/llama.cpp/releases/tag/b13417) on a Mac with an Apple M5 and 16 GB of memory. The launcher downloads the pinned weights and runtime separately and checks their SHA-256 hashes. They are excluded from git and retain their own licenses. No paid model API or third-party messaging service was used for these tests.
- We also tried the [Qwen3.5 2B Q5_K_M quantization](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF) locally to compare latency. It repeatedly misaddressed shop notifications, so the launcher and recorded sessions use the 4B model.
- All shops, stock levels, prices, verification flags and shop locations are fictional. Unit and smoke checks use synthetic agent contexts. The WebChat checks run actual agents against a private test database with extended opening hours. The fallback check deliberately disables one shop's tools.
