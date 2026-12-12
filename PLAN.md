# OrchDesk delivery
0. Build a standalone pnpm workspace, strict contracts, mock and extension host.
1. Probe trusted local runtimes. Only enable automated execution with enforceable policies.
2. Run implement → snapshot → review → accepted fixes → review → approval sequentially. Persist transitions. Never replay a write on restart.
3. Expose agents, tasks, timeline, evidence and approval in a themed sidebar.
4. Exercise fixtures, package locally and verify in a VS Code host where available.
Defer parallelism, ACP and worktrees. Target VS Code 1.100+, Node 22 and pnpm 10 for development. Validate Monterey separately.
