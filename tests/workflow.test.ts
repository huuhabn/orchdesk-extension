import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Cli, Mock, Registry } from "../packages/adapters";
import { profile, redact, validateReview } from "../packages/contracts";
import { Repository } from "../packages/git";
import { actions, create, Engine, recover } from "../packages/workflow";

let cwd: string;
beforeEach(async () => {
	cwd = await mkdtemp(join(tmpdir(), "orchdesk-"));
	const git = (...args: string[]) => execFileSync("git", args, { cwd });
	git("init", "-q");
	git(
		"-c",
		"user.name=Fixture",
		"-c",
		"user.email=test@example.org",
		"commit",
		"--allow-empty",
		"-qm",
		"initial",
	);
});
afterEach(async () => {
	await rm(cwd, { recursive: true, force: true });
});
const signal = new AbortController().signal;
function setup(maxRounds = 3) {
	const registry = new Registry();
	registry.register(new Mock());
	const agent = profile.parse({ id: "test", adapter: "mock" });
	const run = create(
		{
			description: "example",
			criteria: "",
			developer: "test",
			reviewer: "test",
			maxRounds,
		},
		[agent],
	);
	const repo = new Repository(cwd);
	const states: string[] = [];
	const engine = new Engine(
		repo,
		registry,
		{
			version: 1,
			async save(r) {
				states.push(r.status);
			},
		},
		() => true,
		() => {},
	);
	return { registry, agent, engine, run, repo, states };
}
it("requires accepted fixes, skips another fix after passing, waits for approval", async () => {
	const { engine, run, states } = setup();
	await engine.execute(run, "implement", signal);
	expect(run.status).toBe("paused");
	await expect(engine.execute(run, "approve", signal)).rejects.toThrow();
	await expect(engine.execute(run, "fix", signal)).rejects.toThrow();
	await engine.execute(run, "fix", signal, ["demo"]);
	expect(run.status).toBe("waiting_for_approval");
	expect(actions(run)).not.toContain("fix");
	await engine.execute(run, "approve", signal);
	expect(states.at(-1)).toBe("completed");
});
it("blocks at the review limit", async () => {
	const { engine, run } = setup(1);
	await engine.execute(run, "implement", signal);
	expect(run.status).toBe("blocked");
	expect(actions(run)).toEqual(["cancel"]);
});
it("rejects changed untracked files before approval", async () => {
	const { engine, run } = setup();
	await engine.execute(run, "implement", signal);
	await engine.execute(run, "review", signal);
	await writeFile(join(cwd, "a"), "new");
	await engine.execute(run, "approve", signal);
	expect(run.error).toMatch(/Stale/);
});
it("requires clean start and exclusive lock", async () => {
	const { repo, engine, run } = setup();
	const unlock = await repo.lock();
	await expect(repo.lock()).rejects.toThrow();
	await unlock();
	await writeFile(join(cwd, "example"), "secret=abc");
	expect((await repo.snapshot()).patch).not.toContain("abc");
	await engine.execute(run, "implement", signal);
	expect(run.error).toMatch(/clean/);
});
it("recovers without repeating writes", () => {
	const { run } = setup();
	run.status = "running";
	expect(recover(run).status).toBe("interrupted");
	expect(actions(run)).toEqual(["cancel"]);
});
it("blocks untrusted requests and unsupported capabilities", async () => {
	const { registry, agent } = setup();
	await expect(registry.resolve(agent, "read-only", false)).rejects.toThrow();
	await expect(
		registry.resolve({ ...agent, model: "unknown" }, "read-only", true),
	).rejects.toThrow();
	await expect(
		registry.resolve(agent, "restricted-command", true),
	).rejects.toThrow();
	await registry.unregister("mock");
	expect(() => registry.get("mock")).toThrow();
});
it("validates snapshot and completeness", () => {
	const report = {
		snapshotId: "a",
		summary: "ok",
		verdict: "passed",
		findings: [],
		limitations: [],
	};
	for (const text of [
		"{}",
		"broken",
		JSON.stringify({ ...report, snapshotId: "b" }),
		JSON.stringify({ ...report, limitations: ["missing diff"] }),
	]) {
		expect(validateReview(text, "a").verdict).toBe("inconclusive");
	}
	expect(redact("Bearer abc token=def")).toBe("[redacted] [redacted]");
});
it("passes frozen patch to manual reviewer and detects edits during review", async () => {
	const { registry, engine, run } = setup();
	registry.register(
		new Cli("antigravity", "Antigravity", "agy", async (_, prompt) => {
			expect(prompt).toContain(run.snapshot?.id);
			await writeFile(join(cwd, "external"), "edit");
			return "{}";
		}),
	);
	run.agents.push(profile.parse({ id: "review", adapter: "antigravity" }));
	run.task.reviewer = "review";
	await engine.execute(run, "implement", signal);
	expect(run.error).toMatch(/changed during/);
});

it("runs a Codex CLI fixture through Antigravity handoff, fix and approval", async () => {
	const { registry, engine, run } = setup();
	const executable = join(cwd, ".git", "fixture");
	await writeFile(
		executable,
		`#!/usr/bin/env node
const fs=require("node:fs")
const task=JSON.parse(fs.readFileSync(0,"utf8").split("\\n")[1])
if(process.argv.slice(2).join(" ")!=="exec --json --sandbox workspace-write -")process.exit(2)
fs.writeFileSync("feature.txt",task.accepted?.[0]?.id==="issue"?"fixed":"draft")
console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"Edited"}}))
console.log(JSON.stringify({type:"turn.completed"}))
`,
		{ mode: 0o700 },
	);
	registry.register(new Cli("codex", "Codex", executable, async () => ""));
	registry.register(
		new Cli("antigravity", "Antigravity", "agy", async (_, prompt) => {
			const data = JSON.parse(prompt.split("\n")[1]);
			const fixed = data.patch.includes("fixed");
			return JSON.stringify({
				snapshotId: data.snapshotId,
				summary: "Checked",
				limitations: [],
				verdict: fixed ? "passed" : "changes_requested",
				findings: fixed
					? []
					: [
							{
								id: "issue",
								file: "feature.txt",
								severity: "medium",
								category: "logic",
								evidence: "draft",
								description: "Unfinished",
							},
						],
			});
		}),
	);
	run.agents = [
		profile.parse({ adapter: "codex", id: "test" }),
		profile.parse({ adapter: "antigravity", id: "review" }),
	];
	run.task.reviewer = "review";
	await engine.execute(run, "implement", signal);
	expect(run.snapshot?.patch).toContain("draft");
	await engine.execute(run, "fix", signal, ["issue"]);
	expect(run.snapshot?.patch).toContain("fixed");
	expect(run.status).toBe("waiting_for_approval");
	await engine.execute(run, "approve", signal);
	expect(run.status).toBe("completed");
});
