# ccplant addons

Official frontend-only addons for ccplant. Each addon lives in its own top-level directory and is built, tested, and released independently.

```text
addons/
├── code-review/
└── <future-addon>/
```

An addon must communicate with ccplant only through the versioned capability broker. It must not receive credentials or call ccplant APIs directly. See the README inside each directory for its capabilities, build command, deployment boundary, and release requirements.

## Addons

| Directory | Purpose |
| --- | --- |
| [`code-review/`](./code-review/) | Start skill-constrained review sessions from GitHub pull request events. |
