import type {
	AgentAdapter,
	AgentEvent,
	AgentInstance,
	AgentRequest,
	ExecutionPolicy,
} from "../contracts";
import { redact } from "../contracts";
import { lines } from "./process";
import { sandboxReview } from "./review";
export class Registry {
	private entries = new Map<string, AgentAdapter>();
	register(adapter: AgentAdapter) {
		if (this.entries.has(adapter.id)) throw Error("Duplicate adapter");
		this.entries.set(adapter.id, adapter);
	}
	async unregister(id: string) {
		const adapter = this.get(id);
		this.entries.delete(id);
		await adapter.dispose();
	}
	get(id: string) {
		const adapter = this.entries.get(id);
		if (!adapter) throw Error("Unknown adapter");
		return adapter;
	}
	list() {
		return [...this.entries.values()];
	}
	async resolve(
		instance: AgentInstance,
		policy: ExecutionPolicy,
		trusted: boolean,
	) {
		if (!trusted || !instance.enabled)
			throw Error("Workspace or agent disabled");
		const adapter = this.get(instance.adapter);
		const capabilities = await adapter.getCapabilities();
		if (
			!capabilities.policies.includes(policy) ||
			(!capabilities.model && instance.model)
		)
			throw Error("Unsupported policy or model");
		return adapter;
	}
}
export class Mock implements AgentAdapter {
	id = "mock";
	name = "Mock";
	async detect() {
		return { available: true, detail: "Local simulation" };
	}
	async getCapabilities() {
		return {
			policies: ["read-only", "workspace-write"] as ExecutionPolicy[],
			model: false,
		};
	}
	async *execute(
		r: AgentRequest,
		signal: AbortSignal,
	): AsyncIterable<AgentEvent> {
		signal.throwIfAborted();
		yield { type: "agent.message.delta", text: `Simulating ${r.policy}` };
		if (r.purpose === "planning") {
			const { task, criteria, message, turns } = JSON.parse(
				r.prompt.split("\n").at(-1) ?? "{}",
			);
			const reply = turns.length
				? "I’ve updated the sample plan. What else should change?"
				: "Here’s a simulated plan. Which constraints or edge cases should I include?";
			const plan = [
				"1. Inspect the affected code and tests for " + task,
				"2. Implement the smallest change that meets the brief.",
				...turns.map((turn: { question: string }) => turn.question),
				message,
				"3. Verify " +
					(criteria || "the requested behavior") +
					" and run the test suite.",
			]
				.filter(Boolean)
				.join("\n");
			yield { type: "agent.completed", text: JSON.stringify({ reply, plan }) };
			return;
		}
		const first = r.round === 1;
		const review = {
			snapshotId: r.snapshotId,
			verdict: first ? "changes_requested" : "passed",
			summary: "Simulated review",
			limitations: [],
			findings: first
				? [
						{
							id: "demo",
							severity: "low",
							file: "README.md",
							category: "docs",
							description: "Add an example",
							evidence: "Simulated missing example",
							suggestedFix: "Add a usage section",
						},
					]
				: [],
		};
		yield {
			type: "agent.completed",
			text:
				r.policy === "read-only"
					? JSON.stringify(review)
					: "Simulation only. No files written.",
		};
	}
	async cancel() {}
	async dispose() {}
}
export function parseEvent(line: string): AgentEvent | undefined {
	const event = JSON.parse(line);
	if (
		typeof event?.type !== "string" ||
		event.type === "error" ||
		event.type === "turn.failed"
	)
		throw Error(event?.message || "Invalid or failed turn");
	if (event.type === "thread.started")
		return { type: "agent.started", text: event.thread_id };
	if (event.type === "item.completed" && event.item?.type === "agent_message") {
		if (typeof event.item.text !== "string") throw Error("Invalid message");
		return { type: "agent.message.delta", text: event.item.text };
	}
	if (event.type === "item.started" || event.type === "item.completed")
		return {
			type:
				event.type === "item.started"
					? "agent.tool.started"
					: "agent.tool.completed",
			text: String(event.item?.type),
		};
}
export type Handoff = (
	name: string,
	prompt: string,
	signal: AbortSignal,
) => Promise<string>;
export class Cli implements AgentAdapter {
	private active = new Map<string, AbortController>();
	constructor(
		readonly id: string,
		readonly name: string,
		readonly binary: string,
		private handoff: Handoff,
	) {}
	async detect(instance?: AgentInstance) {
		try {
			let detail = "";
			for await (const line of lines(
				instance?.path || this.binary,
				["--version"],
				process.cwd(),
				"",
				new AbortController().signal,
				5000,
			))
				detail += line;
			return { available: !!detail, detail: redact(detail.slice(0, 120)) };
		} catch (error) {
			return { available: false, detail: redact(String(error)) };
		}
	}
	async getCapabilities() {
		return {
			policies: (this.id === "codex"
				? ["workspace-write", "read-only"]
				: ["read-only"]) as ExecutionPolicy[],
			model: ["codex", "opencode", "claude"].includes(this.id),
		};
	}
	async *execute(
		r: AgentRequest,
		signal: AbortSignal,
	): AsyncIterable<AgentEvent> {
		signal.throwIfAborted();
		const controller = new AbortController();
		this.active.set(r.runId, controller);
		const abort = () => controller.abort();
		signal.addEventListener("abort", abort);
		try {
			if (this.id !== "codex") {
				if (r.policy !== "read-only") throw Error("Manual review only");
				if (r.instance.sandboxReview) {
					yield* sandboxReview(
						r,
						r.instance.path || this.binary,
						controller.signal,
					);
					return;
				}
				const text = await this.handoff(
					`${this.name} ${r.instance.model}`,
					r.prompt,
					controller.signal,
				);
				controller.signal.throwIfAborted();
				yield { type: "agent.completed", text };
				return;
			}
			if (!["workspace-write", "read-only"].includes(r.policy))
				throw Error("Unsupported sandbox");
			const args = ["exec", "--json", "--sandbox", r.policy];
			if (r.instance.model) args.push("--model", r.instance.model);
			let text = "",
				sessionId: string | undefined,
				completed = false;
			for await (const line of lines(
				r.instance.path || this.binary,
				[...args, "-"],
				r.cwd,
				r.prompt,
				controller.signal,
			)) {
				if (!line.trim()) continue;
				const event = parseEvent(line);
				if (JSON.parse(line).type === "turn.completed") completed = true;
				if (!event) continue;
				if (event.type === "agent.started") sessionId = event.text;
				if (event.type === "agent.message.delta") text = event.text;
				yield event;
			}
			if (!completed || !text) throw Error("Incomplete agent response");
			yield { type: "agent.completed", text, sessionId };
		} finally {
			signal.removeEventListener("abort", abort);
			this.active.delete(r.runId);
		}
	}
	async cancel(id: string) {
		this.active.get(id)?.abort();
	}
	async dispose() {
		for (const controller of this.active.values()) controller.abort();
	}
}
