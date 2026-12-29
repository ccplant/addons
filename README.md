# ccplant addons

Official frontend-only addons for ccplant. Each addon lives in its own top-level directory and is built, tested, and released independently.

```text
addons/
├── code-review/
└── personal-assistant/
```

An addon must communicate with ccplant only through the versioned capability broker. It must not receive credentials or call ccplant APIs directly. See the README inside each directory for its capabilities, build command, deployment boundary, and release requirements.

Each addon publishes `/.well-known/ccplant-addon.json`. This manifest declares the broker capabilities and resource tag policy the addon needs. ccplant retrieves it during registration, asks the operator or team owner to approve the exact digest, and refuses to run the addon after the declaration changes until it is approved again.

## Addons

| Directory | Purpose |
| --- | --- |
| [`code-review/`](./code-review/) | Start skill-constrained review sessions from GitHub pull request events. |
| [`personal-assistant/`](./personal-assistant/) | Set up a personal assistant with optional weekday follow-ups and reopen its native chat. |
