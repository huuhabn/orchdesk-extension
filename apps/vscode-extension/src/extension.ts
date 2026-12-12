import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import * as vs from "vscode";
import { z } from "zod";
import { Cli, Mock, Registry } from "../../../packages/adapters";
import {
	type AgentInstance,
	profile,
	redact,
	task,
} from "../../../packages/contracts";
import { Repository } from "../../../packages/git";
import {
	type Action,
	actions,
	create,
	Engine,
	type Run,
	recover,
} from "../../../packages/workflow";

const message = z.object({
	command: z.string(),
	input: task.optional(),
	accepted: z.array(z.string()).optional(),
	id: z.string().optional(),
});
const commands = [
	"openDashboard",
	"addAgent",
	"detectAgents",
	"createTask",
	"runWorkflow",
	"cancelWorkflow",
	"retryStep",
	"openReview",
	"requestFix",
	"requestReview",
	"approveResult",
	"showLogs",
	"openSettings",
];
async function document(content: string, language = "plaintext") {
	await vs.window.showTextDocument(
		await vs.workspace.openTextDocument({ content, language }),
		{ preview: false },
	);
}
async function confirm(message: string) {
	return (
		(await vs.window.showWarningMessage(
			message,
			{ modal: true },
			"Continue",
		)) === "Continue"
	);
}
export async function activate(context: vs.ExtensionContext) {
	const registry = new Registry();
	registry.register(new Mock());
	for (const [id, name, binary] of [
		["codex", "Codex", "codex"],
		["antigravity", "Antigravity", "agy"],
		["claude", "Claude Code", "claude"],
		["opencode", "OpenCode", "opencode"],
		["gemini", "Gemini CLI", "gemini"],
		["custom", "Custom CLI", ""],
	]) {
		registry.register(
			new Cli(id, name, binary, async (label, prompt, signal) => {
				await document(prompt);
				if (
					(await vs.window.showInformationMessage(
						"Manual review with " +
							label +
							". Inspect this prompt and send it using your trusted CLI. Copy the JSON result to the clipboard, then import it.",
						"Import JSON",
						"Dismiss",
					)) !== "Import JSON"
				)
					throw Error("Review dismissed");
				signal.throwIfAborted();
				const result = await vs.env.clipboard.readText();
				if (result.length > 64000) throw Error("Report too large");
				return result;
			}),
		);
	}
	const directory = context.storageUri?.fsPath;
	const root = vs.workspace.workspaceFolders?.[0]?.uri.fsPath;
	const config = () => vs.workspace.getConfiguration("orchdesk");
	const profiles = profile
		.array()
		.parse(
			context.globalState.get("profiles", [{ id: "Demo", adapter: "mock" }]),
		);
	const availability = new Map<string, string>();
	let view: vs.WebviewView | undefined;
	let controller: AbortController | undefined;
	let history: Run[] = [];
	if (directory) {
		await mkdir(directory, { recursive: true });
		try {
			const data = JSON.parse(
				await readFile(join(directory, "runs.json"), "utf8"),
			);
			if (data.version !== 1) throw Error("Unknown history version");
			history = data.runs.map(recover);
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
		}
	}
	const storage = {
		version: 1 as const,
		async save() {
			if (!directory) throw Error("Open a workspace");
			const file = join(directory, "runs.json");
			await writeFile(
				`${file}.tmp`,
				JSON.stringify({ version: 1, runs: history }),
				{ mode: 0o600 },
			);
			await rename(`${file}.tmp`, file);
		},
	};
	function update(tab?: string) {
		const run = history[0];
		void view?.webview.postMessage({
			tab,
			agents: profiles.map((a) => ({ ...a, detail: availability.get(a.id) })),
			run,
			actions: controller ? ["cancel"] : run ? actions(run) : [],
			recent: history.map((r) => ({
				id: r.id,
				title: r.task.description,
				status: r.status,
			})),
			maxRounds: config().get("maxRounds", 3),
		});
	}
	async function add() {
		const adapter = await vs.window.showQuickPick(
			registry.list().map((a) => a.id),
			{ title: "Agent runtime" },
		);
		if (!adapter) return;
		const id = (
			await vs.window.showInputBox({ title: "Unique profile name" })
		)?.trim();
		if (!id || profiles.some((a) => a.id === id)) return;
		const role = await vs.window.showQuickPick(
			adapter === "mock" || adapter === "codex"
				? ["both", "implementer", "reviewer"]
				: ["reviewer"],
			{ title: "Role" },
		);
		if (!role) return;
		const path =
			adapter === "mock"
				? ""
				: await vs.window.showInputBox({
						title: "Trusted absolute executable path or blank for PATH",
					});
		if (path === undefined) return;
		if ((path && !isAbsolute(path)) || (adapter === "custom" && !path))
			throw Error("Absolute path required");
		const model = (await registry.get(adapter).getCapabilities()).model
			? await vs.window.showInputBox({
					title: "Model (OpenCode uses provider/model), blank for CLI default",
				})
			: "";
		if (model === undefined) return;
		const sandboxReview =
			process.platform === "linux" &&
			["antigravity", "claude", "opencode", "gemini"].includes(adapter) &&
			(await confirm(
				"Enable experimental read-only Bubblewrap review? The CLI can read local files and send data over the network. Prompts are visible in process arguments. Cancel for manual handoff.",
			));
		profiles.push(
			profile.parse({ id, role, path, model, adapter, sandboxReview }),
		);
		await context.globalState.update("profiles", profiles);
		update("Agents");
	}
	async function execute(
		action: Action,
		input?: z.infer<typeof task>,
		accepted?: string[],
	) {
		if (!root || !directory || !vs.workspace.isTrusted)
			throw Error("Open a trusted Git workspace");
		if (controller) {
			if (action === "cancel") controller.abort();
			return;
		}
		const active = new AbortController();
		controller = active;
		try {
			let run = history[0];
			if (action === "implement") {
				if (!input || (run && actions(run).length))
					throw Error("Finish or cancel the current task");
				const selected = [input.developer, input.reviewer].map((id) =>
					profiles.find((a) => a.id === id && a.enabled),
				);
				if (!selected.every((a): a is AgentInstance => !!a))
					throw Error("Select enabled agents");
				if (
					selected.some((a) => a.adapter === "mock") &&
					selected.some((a) => a.adapter !== "mock")
				)
					throw Error("Use Demo only with another simulated agent");
				run = create(
					{
						...input,
						description: redact(input.description),
						criteria: redact(input.criteria),
					},
					selected,
				);
			} else if (!run) return;
			if (action !== "cancel" && action !== "reject") {
				if (
					!run.agents.every((agent) =>
						profiles.some((p) => p.id === agent.id && p.enabled),
					)
				)
					throw Error("Disabled profile");
				const labels = run.agents
					.map((a) => `${a.id} (${a.adapter} ${a.model} ${a.path})`)
					.join(", ");
				const warning =
					action === "approve"
						? "Approve this exact snapshot?"
						: action +
							" in " +
							root +
							" using " +
							labels +
							"? Codex may access the workspace and send context to its configured provider. Review may send the patch via the configured CLI.";
				if (!(await confirm(warning)) || active.signal.aborted) return;
			}
			if (action === "implement") {
				history = [run, ...history].slice(0, 10);
				await storage.save();
			}
			const repo = new Repository(
				root,
				config().get("contextFiles"),
				config().get("exclude"),
			);
			const engine = new Engine(
				repo,
				registry,
				storage,
				() => vs.workspace.isTrusted,
				() => update(),
			);
			update("Run");
			await engine.execute(run, action, active.signal, accepted);
		} catch (e) {
			if (history[0]?.status === "queued") {
				history[0].status = "failed";
				history[0].error = redact(String(e));
				await storage.save();
			}
			throw e;
		} finally {
			controller = undefined;
			update();
		}
	}
	async function handle(raw: unknown) {
		try {
			const { command, input, accepted, id } = message.parse(raw);
			const run = history[0];
			switch (command) {
				case "ready":
					return update();
				case "addAgent":
					return await add();
				case "toggle": {
					const agent = profiles.find((a) => a.id === id);
					if (agent && !controller) {
						agent.enabled = !agent.enabled;
						await context.globalState.update("profiles", profiles);
					}
					return update();
				}
				case "detectAgents":
					if (
						!vs.workspace.isTrusted ||
						!(await confirm("Run --version on enabled executable profiles?"))
					)
						return;
					for (const a of profiles.filter((a) => a.enabled)) {
						const result = await registry.get(a.adapter).detect(a);
						availability.set(
							a.id,
							(result.available ? "Available · " : "Unavailable · ") +
								result.detail,
						);
						update("Agents");
					}
					return;
				case "openSettings":
					await vs.commands.executeCommand(
						"workbench.action.openSettings",
						"orchdesk",
					);
					return;
				case "diff":
					if (run?.snapshot)
						await document(run.snapshot.patch || "No changes", "diff");
					return;
				case "showLogs":
					if (run) await document(run.log.join("\n"));
					return;
				case "history":
					await document(
						JSON.stringify(
							history.find((r) => r.id === id),
							null,
							2,
						) ?? "",
						"json",
					);
					return;
				case "runWorkflow":
					if (input) return await execute("implement", input);
					break;
				case "cancelWorkflow":
					return await execute("cancel");
				case "approveResult":
					return await execute("approve");
				case "reject":
					return await execute("reject");
				case "requestReview":
				case "retryStep":
					return await execute("review");
				case "requestFix":
					if (accepted?.length)
						return await execute("fix", undefined, accepted);
					break;
			}
			await vs.commands.executeCommand("orchdesk.dashboard.focus");
			update(
				command === "openReview" || command === "requestFix"
					? "Review"
					: command === "openDashboard"
						? "Run"
						: "Task",
			);
		} catch (e) {
			void vs.window.showErrorMessage(redact(String(e)));
		}
	}
	context.subscriptions.push(
		...commands.map((command) =>
			vs.commands.registerCommand(`orchdesk.${command}`, () =>
				handle({ command }),
			),
		),
		{
			dispose() {
				controller?.abort();
				for (const a of registry.list()) void a.dispose();
			},
		},
		vs.window.registerWebviewViewProvider("orchdesk.dashboard", {
			resolveWebviewView(panel) {
				view = panel;
				const web = panel.webview;
				const dist = vs.Uri.joinPath(context.extensionUri, "dist");
				web.options = { enableScripts: true, localResourceRoots: [dist] };
				web.onDidReceiveMessage(handle, undefined, context.subscriptions);
				const uri = (file: string) =>
					web.asWebviewUri(vs.Uri.joinPath(dist, file));
				const nonce = randomBytes(20).toString("hex");
				web.html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${web.cspSource}; script-src 'nonce-${nonce}'"><link rel="stylesheet" href="${uri("ui.css")}"></head><body><div id="root"></div><script nonce="${nonce}" src="${uri("ui.js")}"></script></body></html>`;
			},
		}),
	);
}
