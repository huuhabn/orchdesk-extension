import { randomUUID } from "node:crypto";
import type { Registry } from "./adapters";
import {
	type AgentInstance,
	type ReviewResult,
	redact,
	type Task,
	task,
	validateReview,
} from "./contracts";
import type { Repository, Snapshot } from "./git";
import type { ApprovedPlan } from "./planning";
export type Action =
	| "implement"
	| "review"
	| "fix"
	| "approve"
	| "reject"
	| "cancel";
export type Status =
	| "queued"
	| "running"
	| "waiting_for_approval"
	| "paused"
	| "completed"
	| "failed"
	| "cancelled"
	| "interrupted"
	| "blocked";
export interface Run {
	id: string;
	task: Task;
	plan?: ApprovedPlan;
	agents: AgentInstance[];
	status: Status;
	step: Action;
	round: number;
	started: number;
	updated: number;
	snapshot?: Snapshot;
	reviews: ReviewResult[];
	log: string[];
	error?: string;
	summary?: string;
	sessionId?: string;
}
export function create(input: Task, agents: AgentInstance[]): Run {
	return {
		id: randomUUID(),
		task: task.parse(input),
		agents,
		status: "queued",
		step: "implement",
		round: 0,
		started: Date.now(),
		updated: Date.now(),
		reviews: [],
		log: [],
	};
}
export function recover(run: Run) {
	if (run.status === "running" || run.status === "queued")
		run.status = "interrupted";
	return run;
}
export function actions(run: Run): Action[] {
	switch (run.status) {
		case "queued":
			return ["implement", "cancel"];
		case "running":
			return ["cancel"];
		case "waiting_for_approval":
			return [
				"approve",
				"reject",
				"cancel",
				...(run.round < run.task.maxRounds ? ["review" as const] : []),
			];
		case "paused":
			return run.round >= run.task.maxRounds
				? ["cancel"]
				: run.reviews.at(-1)?.verdict === "changes_requested"
					? ["fix", "review", "cancel"]
					: ["review", "cancel"];
		case "failed":
		case "interrupted":
			return run.snapshot && run.round < run.task.maxRounds
				? ["review", "cancel"]
				: ["cancel"];
		case "blocked":
			return ["cancel"];
		default:
			return [];
	}
}
export interface StorageAdapter {
	version: 1;
	save(run: Run): Promise<void>;
}
export class Engine {
	constructor(
		private repo: Repository,
		private registry: Registry,
		private storage: StorageAdapter,
		private trusted: () => boolean,
		private output: (run: Run) => void,
	) {}
	async execute(
		run: Run,
		action: Action,
		signal: AbortSignal,
		accepted: string[] = [],
	) {
		if (!actions(run).includes(action)) throw Error("Invalid transition");
		const persist = async (status: Status) => {
			run.status = status;
			run.updated = Date.now();
			await this.storage.save(run);
			this.output(run);
		};
		if (action === "cancel" || action === "reject") {
			run.step = action;
			return persist("cancelled");
		}
		if (!this.trusted()) throw Error("Workspace trust required");
		const findings =
			run.reviews.at(-1)?.findings.filter((f) => accepted.includes(f.id)) ?? [];
		if (action === "fix" && !findings.length)
			throw Error("Accept a finding first");
		const release = await this.repo.lock();
		const log = (message: string) => {
			run.log.push(
				`${new Date().toISOString()} ${redact(message).slice(0, 1500)}`,
			);
			run.log = run.log.slice(-100);
			this.output(run);
		};
		try {
			run.error = undefined;
			let current = await this.repo.snapshot();
			if (
				action === "implement" &&
				run.plan &&
				run.plan.snapshotId !== current.id
			)
				throw Error(
					"Workspace changed since planning. Discuss the task again.",
				);
			if (action === "implement" && current.files.length)
				throw Error("Start with a clean Git working tree");
			if (run.snapshot && current.id !== run.snapshot.id)
				throw Error("Stale snapshot. Inspect changes and start a new task.");
			signal.throwIfAborted();
			if (action === "approve") {
				run.step = action;
				return await persist("completed");
			}
			async function promptFor(step: Action, snapshot: Snapshot) {
				const instructions =
					step === "review"
						? "Review only the captured patch. Return raw JSON with snapshotId, verdict (passed | changes_requested | inconclusive), summary, limitations (string array), findings (array of {id,severity: critical | high | medium | low,category,file,line?:integer,description,evidence,suggestedFix?:string})."
						: step === "fix"
							? "Validate each accepted finding before fixing it. Do not commit or push."
							: "Implement the task following the approved plan when provided. Do not commit or push.";
				return (
					instructions +
					"\n" +
					redact(
						JSON.stringify({
							task: run.task.description,
							criteria: run.task.criteria,
							approvedPlan: run.plan?.text,
							snapshotId: snapshot.id,
							instructions: snapshot.context,
							patch: snapshot.patch,
							accepted: step === "fix" ? findings : undefined,
							implementation: step === "review" ? run.summary : undefined,
						}),
					)
				);
			}
			for (const step of action === "review"
				? (["review"] as const)
				: ([action, "review"] as const)) {
				signal.throwIfAborted();
				const review = step === "review";
				const instance = run.agents.find(
					(a) => a.id === (review ? run.task.reviewer : run.task.developer),
				);
				if (
					!instance ||
					!(
						instance.role === "both" ||
						instance.role === (review ? "reviewer" : "implementer")
					)
				)
					throw Error("Invalid agent role");
				const policy = review ? "read-only" : "workspace-write";
				const adapter = await this.registry.resolve(
					instance,
					policy,
					this.trusted(),
				);
				run.step = step;
				if (review) run.round++;
				await persist("running");
				log(`${step} · ${instance.id}`);
				let result = "";
				const request = {
					runId: run.id,
					cwd: this.repo.cwd,
					prompt: await promptFor(step, current),
					policy,
					instance,
					snapshotId: current.id,
					round: run.round,
				} as const;
				for await (const event of adapter.execute(request, signal)) {
					signal.throwIfAborted();
					if (event.type === "agent.completed") {
						result = redact(event.text);
						run.sessionId = event.sessionId;
					} else log(`${event.type} ${event.text}`);
				}
				signal.throwIfAborted();
				const after = await this.repo.snapshot();
				if (current.head !== after.head || (review && after.id !== current.id))
					throw Error("Workspace changed during execution");
				if (!review) {
					if (!result) throw Error("No implementation result");
					run.summary = result.slice(0, 4000);
					current = after;
					run.snapshot = current;
					await persist("running");
					continue;
				}
				const report = validateReview(result, current.id);
				run.reviews.push(report);
				if (report.verdict === "passed") await persist("waiting_for_approval");
				else if (run.round >= run.task.maxRounds) {
					run.error = "Review limit reached";
					await persist("blocked");
				} else await persist("paused");
			}
		} catch (error) {
			run.error = redact(String(error));
			await persist(signal.aborted ? "cancelled" : "failed");
		} finally {
			await release();
		}
	}
}
