import { z } from "zod";

const label = z.string().trim().min(1).max(120);
export const profile = z.object({
	id: label,
	adapter: label,
	model: z
		.string()
		.regex(/^[\w./:-]*$/)
		.default(""),
	path: z.string().default(""),
	sandboxReview: z.boolean().default(false),
	enabled: z.boolean().default(true),
	role: z.enum(["implementer", "reviewer", "both"]).default("both"),
});
export type AgentInstance = z.infer<typeof profile>;
export const task = z.object({
	description: z.string().trim().min(1).max(4000),
	criteria: z.string().max(2000),
	developer: label,
	reviewer: label,
	maxRounds: z.number().int().min(1).max(10),
});
export type Task = z.infer<typeof task>;
export const report = z.object({
	snapshotId: label,
	verdict: z.enum(["passed", "changes_requested", "inconclusive"]),
	summary: z.string().trim().min(1),
	limitations: z.array(z.string()),
	findings: z.array(
		z.object({
			id: label,
			severity: z.enum(["critical", "high", "medium", "low"]),
			category: label,
			file: z.string().min(1),
			line: z.number().int().positive().optional(),
			description: z.string().min(1),
			evidence: z.string().min(1),
			suggestedFix: z.string().optional(),
		}),
	),
});
export type ReviewResult = z.infer<typeof report>;
export type ReviewFinding = ReviewResult["findings"][number];
export type ExecutionPolicy =
	| "read-only"
	| "workspace-write"
	| "restricted-command"
	| "approval-required";
export interface AgentCapabilities {
	policies: ExecutionPolicy[];
	model: boolean;
}
export interface AgentAvailability {
	available: boolean;
	detail: string;
}
export interface AgentDefinition {
	id: string;
	name: string;
}
export interface ProviderDefinition {
	id: string;
	models: ModelDefinition[];
}
export interface ModelDefinition {
	id: string;
	provider: string;
}
export interface AgentSession {
	sessionId: string;
	runId: string;
}
export interface AgentError {
	message: string;
}
export interface PermissionRequest {
	policy: ExecutionPolicy;
	agent: string;
}
export interface AgentResult {
	text: string;
	sessionId?: string;
}
export interface AgentRequest {
	purpose?: "planning";
	runId: string;
	cwd: string;
	prompt: string;
	policy: ExecutionPolicy;
	instance: AgentInstance;
	snapshotId: string;
	round: number;
}
export type AgentEvent =
	| {
			type:
				| "agent.message.delta"
				| "agent.tool.started"
				| "agent.tool.completed"
				| "agent.started";
			text: string;
	  }
	| ({ type: "agent.completed" } & AgentResult);
export interface AgentAdapter extends AgentDefinition {
	detect(instance?: AgentInstance): Promise<AgentAvailability>;
	getCapabilities(): Promise<AgentCapabilities>;
	execute(
		request: AgentRequest,
		signal: AbortSignal,
	): AsyncIterable<AgentEvent>;
	cancel(runId: string): Promise<void>;
	dispose(): Promise<void>;
}
export function redact(value: string) {
	return value
		.replace(
			/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,
			"[redacted]",
		)
		.replace(
			/(?:bearer\s+|(?:password|token|secret|api[_-]?key)["']?\s*[:=]\s*["']?|sk-|gh[pousr]_|github_pat_)[^\s"',}]+/gi,
			"[redacted]",
		);
}
export function validateReview(text: string, id: string): ReviewResult {
	try {
		const result = report.parse(JSON.parse(text));
		if (
			result.snapshotId === id &&
			!result.limitations.length &&
			new Set(result.findings.map((f) => f.id)).size ===
				result.findings.length &&
			((result.verdict === "passed" && !result.findings.length) ||
				(result.verdict === "changes_requested" && result.findings.length))
		)
			return result;
	} catch {}
	return {
		snapshotId: id,
		summary: "Invalid, limited or mismatched review. Request another review.",
		verdict: "inconclusive",
		findings: [],
		limitations: ["Incomplete report"],
	};
}
