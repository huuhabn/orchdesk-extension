import type { AgentEvent, AgentRequest } from "../contracts";
import { lines } from "./process";

// The runtime must start inside the sandbox. Failure never falls back to bare execution.
export function reviewCommand(request: AgentRequest) {
	const { adapter, model } = request.instance;
	switch (adapter) {
		case "gemini":
			return ["-p", request.prompt, "--output-format", "json"];
		case "antigravity":
			return ["-p", request.prompt];
		case "claude":
			return [
				"-p",
				request.prompt,
				"--output-format",
				"stream-json",
				"--verbose",
				...(model ? ["--model", model] : []),
			];
		case "opencode":
			return [
				"run",
				"--format",
				"json",
				...(model ? ["--model", model] : []),
				request.prompt,
			];
		default:
			throw Error("Manual handoff required");
	}
}
export async function* sandboxReview(
	request: AgentRequest,
	binary: string,
	signal: AbortSignal,
): AsyncIterable<AgentEvent> {
	if (process.platform !== "linux" || request.policy !== "read-only")
		throw Error("Linux read-only review required");
	const args = [
		"--ro-bind",
		"/",
		"/",
		"--dev",
		"/dev",
		"--proc",
		"/proc",
		"--tmpfs",
		"/tmp",
		"--tmpfs",
		"/run",
		"--unshare-pid",
		"--unshare-ipc",
		"--die-with-parent",
		"--new-session",
		"--chdir",
		"/tmp",
		"--",
		binary,
		...reviewCommand(request),
	];
	let result = "";
	for await (const line of lines("/usr/bin/bwrap", args, "/", "", signal)) {
		if (!line.trim()) continue;
		const part = reviewPart(request.instance.adapter, line);
		if (part) {
			result += part;
			yield { type: "agent.message.delta", text: part };
		}
	}
	if (/permission denied|authentication failed|not logged in/i.test(result))
		throw Error("Reviewer denied access");
	yield { type: "agent.completed", text: result };
}
export function reviewPart(adapter: string, line: string): string {
	if (adapter === "antigravity") return `${line}\n`;
	const event = JSON.parse(line);
	if (event.type === "error" || event.error || event.is_error)
		throw Error("Reviewer failed");
	const value =
		adapter === "gemini"
			? event.response
			: adapter === "claude" && event.type === "result"
				? event.result
				: adapter === "opencode" && event.type === "text"
					? event.part?.text
					: "";
	if (typeof value !== "string") throw Error("Invalid reviewer message");
	return value;
}
