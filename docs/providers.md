# Agent setup

Use Agents → Add agent. Name each profile, choose its role and select a trusted absolute executable on the workspace host or leave the path empty for PATH. Detect invokes --version with a five-second deadline. Authenticate in each CLI before use. OrchDesk uses existing CLI credentials and does not save keys. Availability indicates executable discovery only.

- Codex runs exec --json --sandbox workspace-write or read-only with the prompt on stdin. Set a supported model or leave blank for the CLI default. The installed Codex 0.172.0-alpha.2 help lists these flags. [Documentation](https://developers.openai.com/codex/noninteractive)
- Antigravity uses agy -p with a JSON-only review prompt. [Reference](https://antigravity.google/docs/cli/headless/)
- Claude Code uses -p with verbose stream-json, reading the result event. [Reference](https://code.claude.com/docs/en/headless)
- OpenCode uses run --format json with optional provider/model. [Reference](https://opencode.ai/docs/cli/)
- Gemini uses -p --output-format json. [Reference](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/headless.md)
- Custom profiles require an absolute path and use manual handoff.

For manual review, inspect the generated document and provide it to your chosen reviewer. Copy only the raw JSON response, then choose Import JSON in the notification. Missing fields, stale IDs or limitations prevent approval. Reviewers other than Codex default to manual mode. Linux profiles can explicitly enable experimental /usr/bin/bwrap isolation for the four named review CLIs. It allows reads and network traffic, hides /tmp and /run, and blocks writes to the workspace. Prompts appear in process arguments. A missing sandbox, disabled namespaces or a CLI needing writable credential caches may prevent execution. Use a manual profile in that case.

These are integration targets. Verify local CLI flags, model access and authentication before use. Live provider sessions have not been tested.
