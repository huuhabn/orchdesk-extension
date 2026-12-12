import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { open, readFile, realpath, stat, unlink } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { promisify } from "node:util";
import { redact } from "./contracts";

const exec = promisify(execFile);
export class Repository {
	constructor(
		readonly cwd: string,
		private files: string[] = [],
		private exclude: string[] = [],
	) {}
	private async git(...args: string[]) {
		return (await exec("git", args, { cwd: this.cwd, maxBuffer: 512000 }))
			.stdout;
	}
	async lock() {
		const dir = (await this.git("rev-parse", "--absolute-git-dir")).trim();
		const path = resolve(dir, "orchdesk.lock");
		const file = await open(path, "wx");
		await file.close();
		return () => unlink(path);
	}
	async snapshot() {
		if ((await this.git("rev-parse", "--show-prefix")).trim())
			throw Error("Open the repository root");
		const head = (await this.git("rev-parse", "HEAD")).trim();
		const changed = (await this.git("diff", "--name-only", "-z", "HEAD", "--"))
			.split("\0")
			.filter(Boolean);
		const added = (
			await this.git("ls-files", "--others", "--exclude-standard", "-z")
		)
			.split("\0")
			.filter(Boolean);
		const files = changed.concat(added);
		const allowed = (name: string) =>
			!this.exclude.some((token) => name.includes(token)) &&
			!/(^|\/)\.env|\.(pem|key)$|id_rsa/i.test(name);
		if (files.some((name) => !allowed(name)))
			throw Error("Excluded file changed. Review manually.");
		const root = await realpath(this.cwd);
		async function content(name: string) {
			const path = resolve(root, name);
			if (!path.startsWith(root + sep) || (await realpath(path)) !== path)
				throw Error("Unsafe context path");
			const info = await stat(path);
			if (!info.isFile() || info.size > 64000)
				throw Error("Unsupported context file");
			const data = await readFile(path);
			if (data.includes(0) || !Buffer.from(data.toString()).equals(data))
				throw Error("Expected UTF-8 text");
			return data.toString();
		}
		let patch = await this.git(
			"diff",
			"--no-ext-diff",
			"--no-textconv",
			"--binary",
			"HEAD",
			"--",
		);
		if (patch.includes("GIT binary patch"))
			throw Error("Binary change requires manual review");
		for (const name of added) {
			patch +=
				"\nNew file " +
				JSON.stringify(name) +
				"\n" +
				(await content(name)) +
				"\n";
			if (patch.length > 64000) throw Error("Patch too large");
		}
		let context = "";
		for (const name of this.files.filter(allowed)) {
			try {
				context += `\n${name}\n${await content(name)}`;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			}
		}
		if (context.length + patch.length > 64000)
			throw Error("Context exceeds 64k characters");
		const id = createHash("sha256")
			.update(JSON.stringify({ head, files, patch, context }))
			.digest("hex");
		return { id, head, files, patch: redact(patch), context: redact(context) };
	}
}
export type Snapshot = Awaited<ReturnType<Repository["snapshot"]>>;
