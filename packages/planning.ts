import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Registry } from "./adapters";
import {
	type AgentInstance,
	profile,
	redact,
	type Task,
	task,
} from "./contracts";
import type { Repository } from "./git";

const response = z.object({
	reply: z.string().trim().min(1).max(4000),
	plan: z.string().trim().min(1).max(10000).nullable(),
});
export const discussion = z.object({
	id: z.string(),
	task,
	developer: profile,
	snapshotId: z.string(),
	turns: z.array(response.extend({ question: z.string() })),
});
export type Discussion = z.infer<typeof discussion>;
export interface ApprovedPlan {
	text: string;
	snapshotId: string;
}
export function approvePlan(
	draft: Discussion | undefined,
	id: string | undefined,
	developer: AgentInstance,
): ApprovedPlan {
	const text = draft?.turns.at(-1)?.plan;
	if (
		!draft ||
		!text ||
		id !== draft.id ||
		JSON.stringify(developer) !== JSON.stringify(draft.developer)
	)
		throw Error(
			"Discuss the current task with the selected implementer first.",
		);
	return { text, snapshotId: draft.snapshotId };
}

export async function discuss(
	registry: Registry,
	repo: Repository,
	trusted: boolean,
	developer: AgentInstance,
	input: Task,
	question: string,
	previous: Discussion | undefined,
	signal: AbortSignal,
): Promise<Discussion> {
	if (developer.role === "reviewer" || developer.id !== input.developer)
		throw Error("Select an implementer");
	const adapter = await registry.resolve(developer, "read-only", trusted);
	await registry.resolve(developer, "workspace-write", trusted);
	const brief = {
		...input,
		description: redact(input.description),
		criteria: redact(input.criteria),
	};
	const same =
		previous &&
		JSON.stringify(previous.task) === JSON.stringify(brief) &&
		JSON.stringify(previous.developer) === JSON.stringify(developer);
	const turns = same ? previous.turns : [];
	const snapshot = await repo.snapshot();
	if (snapshot.files.length)
		throw Error("Start planning with a clean working tree.");
	if (same && previous.snapshotId !== snapshot.id)
		throw Error("Workspace changed. Start a new discussion.");
	const message = redact(question.trim());
	const prompt = [
		"You are the implementer in a read-only planning conversation. Inspect relevant project files. Never edit or run write commands.",
		"Reply in the user’s language. Address the latest message. Ask specific questions if decisions are missing.",
		'Return only JSON {"reply":"concise answer","plan":null}. When ready, replace null with a complete standalone implementation plan string covering agreed requirements, steps, affected files and verification. Revise it after feedback. Only the latest plan will be used for execution.',
		JSON.stringify({
			task: brief.description,
			criteria: brief.criteria,
			instructions: snapshot.context,
			turns,
			message,
		}),
	].join("\n");
	if (prompt.length > 96000)
		throw Error(
			"Discussion too long. Start a new discussion with a shorter brief.",
		);
	const id = randomUUID();
	let result = "";
	for await (const event of adapter.execute(
		{
			runId: id,
			cwd: repo.cwd,
			instance: developer,
			policy: "read-only",
			round: 0,
			prompt,
			snapshotId: snapshot.id,
			purpose: "planning",
		},
		signal,
	)) {
		signal.throwIfAborted();
		if (event.type === "agent.completed") result = event.text;
	}
	signal.throwIfAborted();
	const parsed = response.safeParse(
		JSON.parse(result.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, "")),
	);
	if (!parsed.success)
		throw Error("Incomplete planning response. Please retry.");
	if ((await repo.snapshot()).id !== snapshot.id)
		throw Error("Workspace changed while planning. Retry with a clean tree.");
	const { reply, plan } = parsed.data;
	return {
		id,
		developer: { ...developer },
		task: brief,
		snapshotId: snapshot.id,
		turns: [
			...turns,
			{
				question: message,
				reply: redact(reply),
				plan: plan ? redact(plan) : null,
			},
		],
	};
}
