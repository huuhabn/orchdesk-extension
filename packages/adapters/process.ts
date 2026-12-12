import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { redact } from "../contracts";
export async function* lines(
	file: string,
	args: string[],
	cwd: string,
	input: string,
	signal: AbortSignal,
	timeout = 300000,
) {
	signal.throwIfAborted();
	if (!isAbsolute(file) && !/^\w[\w.-]*$/.test(file))
		throw Error("Use an absolute executable path");
	const group = process.platform !== "win32";
	const child = spawn(file, args, {
		cwd,
		shell: false,
		detached: group,
		windowsHide: true,
	});
	let failure = "",
		stderr = "",
		size = 0;
	function stop(reason: string) {
		failure ||= reason;
		if (child.pid) {
			try {
				if (group) process.kill(-child.pid, "SIGKILL");
				else child.kill("SIGKILL");
			} catch {}
		}
	}
	const abort = () => stop("Cancelled");
	signal.addEventListener("abort", abort, { once: true });
	const timer = setTimeout(() => stop("Process timeout"), timeout);
	const exit = new Promise<number | null>((resolve) => {
		child.on("error", (err) => {
			failure = err.message;
		});
		child.once("close", resolve);
	});
	child.stdin.on("error", () => stop("Input failed"));
	child.stderr.setEncoding("utf8").on("data", (chunk) => {
		stderr = (stderr + chunk).slice(-4096);
	});
	child.stdout.on("data", (chunk) => {
		size += chunk.length;
		if (size > 2000000) stop("Output limit exceeded");
	});
	const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
	child.stdin.end(input);
	try {
		for await (const line of reader) yield line;
		const code = await exit;
		if (failure) throw Error(failure);
		if (
			/permission denied|not authorized|authentication failed|not logged in|unauthorized|unknown option/i.test(
				stderr,
			) ||
			code !== 0
		)
			throw Error(redact(stderr || `Process failed: ${code}`));
	} finally {
		clearTimeout(timer);
		signal.removeEventListener("abort", abort);
		if (child.exitCode === null && child.signalCode === null) stop("Stopped");
		await exit;
	}
}
