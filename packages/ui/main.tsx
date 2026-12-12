import { useState } from "react";
import { createRoot } from "react-dom/client";
import { create } from "zustand";
import type { AgentInstance } from "../contracts";
import type { Action, Run } from "../workflow";
import "./style.css";
declare function acquireVsCodeApi(): { postMessage: (data: unknown) => void };
const api = acquireVsCodeApi();
function send(command: string, data: object = {}) {
	api.postMessage({ command, ...data });
}
interface State {
	tab: string;
	run?: Run;
	agents: (AgentInstance & { detail?: string })[];
	actions: Action[];
	maxRounds: number;
	recent: { id: string; title: string; status: string }[];
}
const useDesk = create<State>(() => ({
	tab: "Task",
	agents: [],
	actions: [],
	maxRounds: 3,
	recent: [],
}));
window.addEventListener("message", ({ data }) =>
	useDesk.setState({ ...data, tab: data.tab || useDesk.getState().tab }),
);
function Review({ run }: { run: Run }) {
	const [accepted, set] = useState<string[]>([]);
	const actions = useDesk((s) => s.actions);
	const review = run.reviews.at(-1);
	return (
		<>
			<h2>Review · {review?.verdict ?? "Pending"}</h2>
			<p>{review?.summary}</p>
			<button type="button" onClick={() => send("diff")}>
				Inspect captured diff
			</button>
			{["critical", "high", "medium", "low"].map((severity) =>
				review?.findings
					.filter((f) => f.severity === severity)
					.map((f) => (
						<article key={f.id}>
							<strong>
								{severity.toUpperCase()} · {f.file}
								{f.line ? ` #${f.line}` : ""}
							</strong>
							<p>{f.description}</p>
							<small>Evidence · {f.evidence}</small>
							<p>{f.suggestedFix}</p>
							{actions.includes("fix") && (
								<label>
									<input
										type="checkbox"
										checked={accepted.includes(f.id)}
										onChange={(e) =>
											set(
												e.target.checked
													? [...accepted, f.id]
													: accepted.filter((id) => id !== f.id),
											)
										}
									/>
									Accept for fix
								</label>
							)}
						</article>
					)),
			)}
			{actions.includes("fix") && (
				<button
					type="button"
					className="primary"
					disabled={!accepted.length}
					onClick={() => send("requestFix", { accepted })}
				>
					Fix selected &amp; review
				</button>
			)}
		</>
	);
}
function App() {
	const { tab, agents, actions, run, recent, maxRounds } = useDesk();
	return (
		<main>
			<nav className="flex flex-wrap gap-1 py-3">
				{["Task", "Run", "Review", "Agents"].map((name) => (
					<button
						type="button"
						key={name}
						aria-pressed={tab === name}
						onClick={() => useDesk.setState({ tab: name })}
					>
						{name}
					</button>
				))}
			</nav>
			{run && (
				<section aria-live="polite">
					<strong>
						{run.status.replaceAll("_", " ")} · {run.step}
					</strong>
					<br />
					<small>
						Round {run.round}/{run.task.maxRounds} ·{" "}
						{Math.round((run.updated - run.started) / 1000)}s
					</small>
					{run.error && <p className="error">{run.error}</p>}
					<div className="flex gap-1 flex-wrap mt-2">
						{actions.includes("approve") && (
							<>
								<button
									type="button"
									className="primary"
									onClick={() => send("approveResult")}
								>
									Approve
								</button>
								<button type="button" onClick={() => send("reject")}>
									Reject
								</button>
							</>
						)}
						{actions.includes("review") && (
							<button type="button" onClick={() => send("requestReview")}>
								Review again
							</button>
						)}
						{actions.includes("cancel") && (
							<button type="button" onClick={() => send("cancelWorkflow")}>
								Cancel
							</button>
						)}
					</div>
				</section>
			)}
			<form
				hidden={tab !== "Task"}
				onSubmit={(e) => {
					e.preventDefault();
					const values = Object.fromEntries(new FormData(e.currentTarget));
					send("runWorkflow", {
						input: { ...values, maxRounds: Number(values.maxRounds) },
					});
				}}
			>
				<h2>Implement &amp; review</h2>
				<label>
					Development task
					<textarea name="description" rows={5} required maxLength={4000} />
				</label>
				<label>
					Acceptance criteria
					<textarea name="criteria" rows={3} maxLength={2000} />
				</label>
				{["developer", "reviewer"].map((role) => (
					<label key={role}>
						{role === "developer" ? "Implementer" : "Reviewer"}
						<select name={role} required>
							{agents
								.filter(
									(a) =>
										a.enabled &&
										(a.role === "both" ||
											a.role ===
												(role === "developer" ? "implementer" : "reviewer")),
								)
								.map((a) => (
									<option value={a.id} key={a.id}>
										{a.id} · {a.adapter}
									</option>
								))}
						</select>
					</label>
				))}
				<label>
					Maximum review rounds
					<input
						key={maxRounds}
						type="number"
						name="maxRounds"
						defaultValue={maxRounds}
						min={1}
						max={10}
						required
					/>
				</label>
				<button
					className="primary w-full"
					disabled={actions.length > 0}
					type="submit"
				>
					Start workflow
				</button>
				<p>
					<small>
						Demo simulates edits and findings. External review uses the selected
						profile.
					</small>
				</p>
			</form>
			{tab === "Agents" && (
				<>
					<div className="flex gap-1 mb-3">
						<button
							type="button"
							className="primary"
							onClick={() => send("addAgent")}
						>
							Add agent
						</button>
						<button type="button" onClick={() => send("detectAgents")}>
							Detect
						</button>
						<button type="button" onClick={() => send("openSettings")}>
							Settings
						</button>
					</div>
					{agents.map((a) => (
						<article key={a.id}>
							<strong>{a.id}</strong> · {a.adapter}
							<p>
								{a.role} {a.model}
							</p>
							<small>{a.detail || a.path}</small>
							<br />
							<button
								type="button"
								onClick={() => send("toggle", { id: a.id })}
							>
								{a.enabled ? "Disable" : "Enable"}
							</button>
						</article>
					))}
				</>
			)}
			{tab === "Run" && (
				<>
					{run && (
						<>
							<h2>{run.task.description}</h2>
							<p>
								{run.task.developer} → {run.task.reviewer}
							</p>
							{run.snapshot?.files.map((file) => (
								<div key={file}>{file}</div>
							))}
							<pre>{[...run.log].reverse().join("\n")}</pre>
							<button type="button" onClick={() => send("showLogs")}>
								Open logs
							</button>
						</>
					)}
					<h2>Recent tasks</h2>
					{recent.map((r) => (
						<button
							className="block mb-1"
							type="button"
							key={r.id}
							onClick={() => send("history", { id: r.id })}
						>
							{r.title} · {r.status}
						</button>
					))}
				</>
			)}
			{tab === "Review" &&
				(run ? (
					<Review key={run.id + run.round} run={run} />
				) : (
					<p>Start a task to review changes.</p>
				))}
		</main>
	);
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
send("ready");
