import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { Cli, parseEvent } from "../packages/adapters";
import { lines } from "../packages/adapters/process";
import { reviewPart } from "../packages/adapters/review";

it("discovers missing executable", async () => {
	const cli = new Cli("codex", "test", "orchdesk-missing-exe", async () => "");
	expect((await cli.detect()).available).toBe(false);
});
it("parses recorded event shapes and rejects invalid data", () => {
	const events = readFileSync("tests/codex.jsonl", "utf8")
		.trim()
		.split("\n")
		.map(parseEvent);
	expect(events[1]?.text).toBe("Done");
	expect(() => parseEvent("{")).toThrow();
	expect(() => parseEvent('{"type":"turn.failed"}')).toThrow();
	expect(reviewPart("claude", '{"type":"result","result":"ok"}')).toBe("ok");
	expect(
		reviewPart("opencode", '{"type":"text","part":{"text":"hello"}}'),
	).toBe("hello");
});
async function run(
	script: string,
	timeout = 2000,
	signal = new AbortController().signal,
) {
	const output = [];
	for await (const line of lines(
		process.execPath,
		["-e", script],
		process.cwd(),
		"",
		signal,
		timeout,
	))
		output.push(line);
	return output;
}
it("reassembles partial lines", async () => {
	expect(
		await run(
			"process.stdout.write('he');setTimeout(()=>console.log('llo'),10)",
		),
	).toEqual(["hello"]);
});
it("handles authentication and permission errors despite exit zero", async () => {
	for (const error of ["authentication failed", "permission denied"])
		await expect(
			run(`console.error(${JSON.stringify(error)})`),
		).rejects.toThrow(error);
});
it("terminates on timeout and cancellation", async () => {
	const script = "setInterval(()=>{},1000)";
	await expect(run(script, 50)).rejects.toThrow(/timeout/);
	const controller = new AbortController();
	const result = run(script, 2000, controller.signal);
	controller.abort();
	await expect(result).rejects.toThrow(/Cancelled/);
});
