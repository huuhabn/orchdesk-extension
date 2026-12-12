import {
	Activity,
	ArrowRight,
	Bot,
	Check,
	CheckCheck,
	ChevronRight,
	CirclePlus,
	ClipboardCheck,
	ClipboardList,
	CodeXml,
	FileDiff,
	FolderGit2,
	GitBranch,
	History,
	Layers,
	LoaderCircle,
	MessageSquare,
	MessagesSquare,
	Plus,
	RotateCcw,
	Send,
	Settings2,
	ShieldCheck,
	SlidersHorizontal,
	Square,
	Terminal,
	Users,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { create } from "zustand";
import type { AgentInstance, Task } from "../contracts";
import type { Discussion } from "../planning";
import type { Action, Run } from "../workflow";
import "./style.css";
declare function acquireVsCodeApi(): { postMessage: (data: unknown) => void };
const api = acquireVsCodeApi();
function send(command: string, data: object = {}) {
	api.postMessage({ command, ...data });
}
interface State {
	tab: string;
	workspace?: string;
	draft?: Discussion | null;
	planning?: boolean;
	planningError?: string;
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
function switchTab(tab: string) {
	useDesk.setState({ tab });
}
function Review({ run }: { run: Run }) {
	const [accepted, set] = useState<string[]>([]);
	const actions = useDesk((s) => s.actions);
	const review = run.reviews.at(-1);
	return (
		<>
			<h2>{review?.verdict.replaceAll("_", " ") ?? "Review pending"}</h2>
			<p>{review?.summary}</p>
			<button type="button" onClick={() => send("diff")}>
				<FileDiff /> Inspect captured diff
			</button>
			{["critical", "high", "medium", "low"].map((severity) =>
				review?.findings
					.filter((f) => f.severity === severity)
					.map((f) => (
						<article className={"finding " + f.severity} key={f.id}>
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
function Composer() {
	const { agents, maxRounds, planning, planningError, actions, run, draft } =
		useDesk();
	const [question, setQuestion] = useState("");
	const [brief, setBrief] = useState<Task>();
	const [implementer, choose] = useState("");
	const developers = agents.filter((a) => a.enabled && a.role !== "reviewer");
	const selected =
		developers.find((a) => a.id === implementer) ?? developers[0];
	const reviewers = agents.filter(
		(a) =>
			a.enabled &&
			a.role !== "implementer" &&
			(a.adapter === "mock") === (selected?.adapter === "mock"),
	);

	const latest = useRef<HTMLDivElement>(null);
	const [reset, setReset] = useState(false);
	const lastTurn = draft?.turns.at(-1);
	useEffect(() => {
		if (!draft?.id) return;
		setQuestion("");
		setReset(false);
		latest.current?.scrollIntoView({ block: "nearest" });
	}, [draft?.id]);
	if (actions.length)
		return (
			<article>
				<Activity />
				<h2>Workflow in progress</h2>
				<p>{run?.task.description}</p>
				<button type="button" onClick={() => switchTab("Run")}>
					View run <ArrowRight />
				</button>
			</article>
		);
	if (draft)
		return (
			<div className="thread">
				<div className="row">
					<h2>Plan with {draft.developer.id}</h2>
					<button
						type="button"
						className="icon"
						disabled={planning}
						title="Reset discussion"
						aria-label="Reset discussion"
						onClick={() => setReset(!reset)}
					>
						<RotateCcw />
					</button>
				</div>
				{reset && (
					<article>
						Discard this discussion and edit the brief?
						<div className="tools">
							<button
								type="button"
								disabled={planning}
								onClick={() => {
									setBrief(draft.task);
									choose(draft.task.developer);
									setQuestion("");
									send("clearDiscussion", { id: draft.id });
								}}
							>
								Discard chat
							</button>
							<button type="button" onClick={() => setReset(false)}>
								Keep
							</button>
						</div>
					</article>
				)}
				<p className="meta">
					<ShieldCheck /> Read-only · {draft.developer.adapter} ·{" "}
					{draft.developer.model || "Default model"}
				</p>
				<div className="bubble user">
					{draft.task.description}
					{draft.task.criteria && <p>Criteria · {draft.task.criteria}</p>}
				</div>
				{draft.turns.map((turn, index) => (
					<div key={JSON.stringify([turn.question, index])}>
						{turn.question && (
							<div className="bubble user">{turn.question}</div>
						)}
						<div className="speaker">
							<Bot />
							{draft.developer.id}
						</div>
						<div className="bubble">{turn.reply}</div>
						{turn !== lastTurn && turn.plan && (
							<details>
								<summary>Earlier plan</summary>
								<p className="copy">{turn.plan}</p>
							</details>
						)}
					</div>
				))}
				{lastTurn?.plan && (
					<article className="plan">
						<div className="speaker">
							<ClipboardList />
							Proposed plan
						</div>
						<p className="copy">{lastTurn.plan}</p>
					</article>
				)}
				<div ref={latest}>
					{planningError && <p role="alert">{planningError}</p>}
					<form
						className="reply"
						onSubmit={(e) => {
							e.preventDefault();
							if (question.trim() && !planning)
								send("discuss", { id: draft.id, input: draft.task, question });
						}}
					>
						<textarea
							required
							rows={3}
							aria-label="Message implementer"
							placeholder="Ask a question or refine the plan…"
							value={question}
							maxLength={4000}
							disabled={planning}
							onChange={(e) => setQuestion(e.target.value)}
							onKeyDown={(e) => {
								if (
									e.key === "Enter" &&
									!e.shiftKey &&
									!e.nativeEvent.isComposing
								) {
									e.preventDefault();
									e.currentTarget.form?.requestSubmit();
								}
							}}
						/>
						<div className="row">
							<small>
								{planning ? "Thinking…" : "Shift + Enter for a new line"}
							</small>
							{planning ? (
								<button type="button" onClick={() => send("stopDiscussion")}>
									<Square /> Stop
								</button>
							) : (
								<button
									className="icon primary"
									type="submit"
									disabled={!question.trim()}
									aria-label="Send message"
								>
									<Send />
								</button>
							)}
						</div>
					</form>
					{lastTurn?.plan && (
						<button
							className="primary wide"
							type="button"
							disabled={planning || !!question.trim()}
							onClick={() => send("runWorkflow", { id: draft.id })}
						>
							<Check />
							Approve plan &amp; start
						</button>
					)}
				</div>
			</div>
		);
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				const values = Object.fromEntries(new FormData(e.currentTarget));
				send("discuss", {
					input: { ...values, maxRounds: Number(values.maxRounds) },
				});
			}}
		>
			<h1>New task</h1>
			<div className="editor">
				<label>
					Task description
					<textarea
						required
						name="description"
						maxLength={4000}
						rows={4}
						defaultValue={brief?.description}
						placeholder="What should the agent build or change?"
					/>
				</label>
				<label>
					Acceptance criteria <small>Optional</small>
					<textarea
						name="criteria"
						maxLength={2000}
						rows={2}
						defaultValue={brief?.criteria}
						placeholder="How will you verify it works?"
					/>
				</label>
			</div>
			<div className="row">
				<h2>Team</h2>
				<button type="button" className="link" onClick={() => send("addAgent")}>
					<Plus />
					Add agent
				</button>
			</div>
			<div className="team">
				{(["developer", "reviewer"] as const).map((key) => {
					const dev = key === "developer";
					return (
						<label key={key}>
							<span className={dev ? "tile" : "tile mint"}>
								{dev ? <CodeXml /> : <ShieldCheck />}
							</span>
							<span>
								{dev ? "Implementer" : "Reviewer"}
								<select
									key={dev ? "developer" : selected?.adapter}
									name={key}
									required
									defaultValue={dev ? selected?.id : brief?.reviewer}
									onChange={dev ? (e) => choose(e.target.value) : undefined}
								>
									{(dev ? developers : reviewers).map((a) => (
										<option value={a.id} key={a.id}>
											{a.id} · {a.adapter === "mock" ? "Simulation" : a.adapter}
										</option>
									))}
								</select>
							</span>
						</label>
					);
				})}
			</div>
			{agents.length > 0 && !reviewers.length && (
				<p role="alert">Add or enable a compatible reviewer in Agents.</p>
			)}
			<label className="rounds">
				<SlidersHorizontal /> Max review rounds
				<input
					key={maxRounds}
					type="number"
					name="maxRounds"
					min={1}
					max={10}
					required
					defaultValue={brief?.maxRounds ?? maxRounds}
				/>
			</label>
			{planningError && <p role="alert">{planningError}</p>}
			<button
				type="submit"
				className="wide primary"
				disabled={planning || !reviewers.length}
			>
				{planning ? (
					<>
						<LoaderCircle className="spin" />
						Preparing plan…
					</>
				) : (
					<>
						<MessagesSquare />
						Discuss with implementer
						<ArrowRight />
					</>
				)}
			</button>
			{planning ? (
				<button
					type="button"
					className="wide"
					onClick={() => send("stopDiscussion")}
				>
					Stop discussion
				</button>
			) : (
				<p className="hint">
					The agent can edit files after you approve a plan.
				</p>
			)}
		</form>
	);
}
function App() {
	const { tab, agents, actions, run, recent, workspace, planning } = useDesk();
	const tabs = [
		["Task", MessageSquare],
		["Run", Activity],
		["Review", ClipboardCheck],
		["Agents", Users],
	] as const;
	return (
		<main>
			<header>
				<div className="row">
					<div className="brand">
						<span className="logo">
							<Layers />
						</span>
						OrchDesk
					</div>
					<button
						className="icon"
						type="button"
						aria-label="Settings"
						onClick={() => send("openSettings")}
					>
						<Settings2 />
					</button>
				</div>
				<div className="meta">
					<FolderGit2 />
					{workspace || "Open a Git workspace"}
				</div>
				<nav>
					{tabs.map(([name, Icon]) => (
						<button
							type="button"
							key={name}
							aria-pressed={name === tab}
							onClick={() => switchTab(name)}
						>
							<Icon />
							{name}
							{name === "Review" && actions.includes("fix") && <i />}
						</button>
					))}
				</nav>
			</header>
			<div hidden={tab !== "Task"}>
				<Composer />
			</div>
			{(tab === "Run" || tab === "Review") &&
				(run ? (
					<>
						<article className="status">
							<div className="row">
								<span className="state">{run.status.replaceAll("_", " ")}</span>
								<small>{Math.round((run.updated - run.started) / 1000)}s</small>
							</div>
							<h2>{run.task.description}</h2>
							<p className="meta">
								<GitBranch />
								{run.step} · Round {run.round}/{run.task.maxRounds}
							</p>
							{run.error && <p role="alert">{run.error}</p>}
							{run.plan && (
								<details>
									<summary>Approved plan</summary>
									<p className="copy">{run.plan.text}</p>
								</details>
							)}
						</article>
						{tab === "Review" ? (
							<Review key={run.id + run.round} run={run} />
						) : (
							<>
								<div className="meta">
									<CodeXml />
									{run.task.developer}
									<ArrowRight />
									<ShieldCheck />
									{run.task.reviewer}
								</div>
								{run.snapshot?.files.map((file) => (
									<p className="meta" key={file}>
										<FileDiff />
										{file}
									</p>
								))}
								{run.reviews.length > 0 && (
									<button
										className="primary wide"
										type="button"
										onClick={() => switchTab("Review")}
									>
										View review <ArrowRight />
									</button>
								)}
								<div className="row">
									<h2>Activity</h2>
									<button
										type="button"
										className="link"
										onClick={() => send("showLogs")}
									>
										<Terminal />
										Logs
									</button>
								</div>
								<div className="events">
									{run.log
										.slice()
										.reverse()
										.map((line, index) => (
											<div key={line + String(index)}>
												<small>{line.slice(11, 19)}</small>
												{line.slice(25)}
											</div>
										))}
								</div>
							</>
						)}
						<div className="tools">
							{actions.includes("approve") && (
								<>
									<button
										type="button"
										className="primary"
										onClick={() => send("approveResult")}
									>
										<CheckCheck />
										Approve result
									</button>
									<button type="button" onClick={() => send("reject")}>
										Reject
									</button>
								</>
							)}
							{actions.includes("review") && (
								<button type="button" onClick={() => send("requestReview")}>
									<RotateCcw />
									Review again
								</button>
							)}
							{actions.includes("cancel") && (
								<button type="button" onClick={() => send("cancelWorkflow")}>
									<X />
									Cancel
								</button>
							)}
						</div>
					</>
				) : (
					<section className="empty">
						<ClipboardList />
						<h2>{tab === "Run" ? "No runs yet" : "No reviews yet"}</h2>
						<button type="button" onClick={() => switchTab("Task")}>
							Plan a task <ArrowRight />
						</button>
					</section>
				))}
			{tab === "Run" && recent.length > 0 && (
				<>
					<h2>Recent tasks</h2>
					{recent.map((r) => (
						<button
							key={r.id}
							className="history"
							type="button"
							onClick={() => send("history", { id: r.id })}
						>
							<History />
							<span>
								{r.title}
								<small>{r.status.replaceAll("_", " ")}</small>
							</span>
							<ChevronRight />
						</button>
					))}
				</>
			)}
			{tab === "Agents" && (
				<>
					<h1>Agents</h1>
					<div className="tools">
						<button
							type="button"
							className="primary"
							onClick={() => send("addAgent")}
						>
							<CirclePlus />
							Add agent
						</button>
						<button type="button" onClick={() => send("detectAgents")}>
							Detect
						</button>
					</div>
					{agents.map((a) => (
						<article key={a.id}>
							<div className="speaker">
								<Bot />
								{a.id}
							</div>
							<p>
								{a.adapter} ·{" "}
								{a.role === "both" ? "Implementer & reviewer" : a.role}{" "}
								{a.model}
							</p>
							<small>{a.detail || a.path}</small>
							<div className="row">
								<span className="state">
									{a.enabled ? "Enabled" : "Disabled"}
								</span>
								<button
									type="button"
									disabled={planning}
									onClick={() => send("toggle", { id: a.id })}
								>
									{a.enabled ? "Disable" : "Enable"}
								</button>
							</div>
						</article>
					))}
				</>
			)}
		</main>
	);
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
send("ready");
