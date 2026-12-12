# OrchDesk

OrchDesk coordinates coding agents inside VS Code. Assign an implementer and a reviewer, inspect findings against a captured Git diff, and choose which fixes to request. Each run ends with a human decision.

[Provider guide](docs/providers.md) · [Architecture](docs/adr/001-execution.md) · [Progress](TASKS.md)

## Build and install

Use Git, Node.js 24, pnpm 11 and VS Code 1.100 or later. Build the VSIX from source with these commands.

```sh
git clone https://github.com/huuhabn/orchdesk-extension.git
cd orchdesk-extension
pnpm install --frozen-lockfile
pnpm package
```

In VS Code, run **Extensions: Install from VSIX...** from the Command Palette and select `apps/vscode-extension/orchdesk-0.2.0.vsix`.

## Try a workflow without credentials

1. Open a trusted Git repository with a clean working tree and at least one commit.
2. Select **OrchDesk** in the Activity Bar. In **Task**, choose **Demo** for both roles and keep the default three review rounds.
3. Enter a task and select **Discuss with implementer**. Ask questions or add constraints in the chat. Press Enter to send and Shift+Enter for a new line.
4. Read the latest proposal. Select **Approve plan & start** and confirm. Demo simulates the implementation and review without editing files.
5. In **Review**, select **Accept for fix** on the example finding, then **Fix selected & review**.
6. Inspect the captured diff and select **Approve** to complete the run.

## Plan before editing

Planning uses the selected implementer in read-only mode. Each follow-up sends the brief, previous turns and project context to that profile. Codex can ask for missing details before proposing a plan. The Demo profile simulates replies locally.

OrchDesk saves the active discussion in VS Code workspace state. Use the reset icon to discard the conversation and edit the brief. Approval binds the latest plan to the implementer and Git snapshot. The workflow receives the approved plan and task brief. Open **Run → Approved plan** to revisit the scope. Final result approval is a separate step.

## Connect an agent

Open **Agents → Add agent** and choose a runtime, role and trusted executable. Sign in through the CLI on the workspace host. **Detect** checks the executable version.

| Runtime | Role | Execution |
| --- | --- | --- |
| Codex | Implementer or reviewer | CLI with workspace-write or read-only sandbox |
| Antigravity, Claude Code, OpenCode, Gemini CLI | Reviewer | Manual JSON handoff or experimental Linux Bubblewrap mode |
| Custom CLI | Reviewer | Manual JSON handoff |

Live provider compatibility still needs verification. See the [provider guide](docs/providers.md) for CLI flags and review import instructions.

## Development

This workspace was tested with Node 24.22.3 and pnpm 11.25.0 on Linux. Run `pnpm install --frozen-lockfile`, `pnpm check`, then `pnpm package`. The extension targets VS Code 1.100 and later. Run `pnpm integration` with a display and access to update.code.visualstudio.com. The extension runs on the workspace host, including Remote SSH. For Intel macOS 12.7.6 use a compatible editor and a Linux remote host if local tools are unavailable. Monterey and individual provider binaries still need validation.

## Execution and limits

Each workflow uses one implementer and one reviewer. A clean working tree is required for every new task. Changes remain local after cancellation or rejection. Accept individual findings with the checkboxes. Unchecked findings stay out of the fix prompt. Review again to retry a report without replaying implementation. Approval records a local outcome.

Only the first workspace root is used. Keep one editor window per repository. A Git metadata lock serializes active operations. After a crash, check for surviving agents and inspect changes before manually clearing a stale orchdesk.lock in the Git directory. Interrupted writes are never replayed automatically. Changes during a write can be indistinguishable from agent edits. Review the complete patch before approving.

Settings control review limits, context file paths and excluded substrings. Context is limited to 64k characters. Binary or excluded changes require manual inspection. Redaction is best effort. The last ten runs include local patches and logs in VS Code workspace storage. Treat them as sensitive. Exclusions govern the prompt and do not restrict provider tools' independent file access. Only use trusted executables and repositories.
