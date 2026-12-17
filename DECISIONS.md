# Design decisions

## OpenClaw API review, 17 December 2026

Checked the [upstream repository](https://github.com/openclaw/openclaw), [quickstart](https://docs.openclaw.ai/start/getting-started), published guides and installed SDK. The host and plugin peer are pinned to 2026.12.14.

1. [Multi-agent routing](https://docs.openclaw.ai/concepts/multi-agent) supports keyed `agents.entries`. For M2 use explicit ownership, buyer as the default system agent and account-specific bindings for each bot when Telegram is enabled. The M1 role map defines permissions only.
2. The global [agent allowlist](https://docs.openclaw.ai/gateway/config-tools/sessions-and-subagents) names participants. M2 needs `tools.sessions.visibility: "self"` and per-agent `tools.agentToAgent.send` lists to enforce the buyer/vendor graph. Use local `sessions_send` with zero wait and typed database submissions for replies.
3. [Skill frontmatter](https://docs.openclaw.ai/tools/creating-skills) describes readiness. Use [agent skill allowlists](https://docs.openclaw.ai/tools/skills#agent-allowlists) to restrict each role.
4. The [plugin guide](https://docs.openclaw.ai/plugins/building-plugins) matches the requested entry point, manifest and tool registration. A tool factory receives an optional agent ID. Missing identities fail closed and vendor mappings must agree with SQLite. The workspace loads compiled ESM by explicit path. Discovery uses manifest contracts and runtime inspection.
5. [Cron mutations](https://docs.openclaw.ai/cli/cron) require a running Gateway and administrator access. A fresh installation needs a Gateway start before job registration. M1 uses direct local runtime inspection.

[Telegram and WebChat](https://docs.openclaw.ai/concepts/features) ship with the host. [A2A](https://docs.openclaw.ai/channels/a2a) is available for the optional cross-Gateway design. [OpenShell](https://docs.openclaw.ai/gateway/openshell) would require its separate plugin and a policy file. Both stretch goals are deferred.

## Demo and implementation

- Working target is December 20, 2026 at 11:59 PM Pacific. The [challenge page](https://dev.to/challenges/openclaw-2026-12-16) lists December 23. Keep the intervening days as buffer.
- INR, Asia/Kolkata and a fictional Koramangala inventory are the defaults. USD is a separate fixture currency with the same sample numbers and requires a separate database. No exchange rates are implied.
- PhoneHub also repairs screens. This gives three repair candidates for the later two-replies-and-one-fallback demo. Two shops sell socks and two verified shops buy the demo phone.
- Search matches all normalized keywords. The buyer skill will extract them from natural language. Search uses a location rounded to three decimal places. The audit stores only time, agent, tool and outcome with an empty argument object.
- Stock is required for new products. A supplied listing ID is an update only. Drafts stay hidden until explicit confirmation. Photo provenance currently depends on the calling tool flag. Vision and confirmation are later milestones.
- Prices must be positive and safe in integer minor units. Large valid prices are allowed. A configurable ranker accepts the plugin weights. Search returns candidates by distance, while final quote ordering belongs to quote collection.
- Setup uses repository-local state and config with the hackathon profile. It does not install a daemon, contact a model, alter the default profile or publish anything. The generated config is disposable. The downloaded third-party references in resources/ remain local.
