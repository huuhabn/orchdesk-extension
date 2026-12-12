import { resolve } from "node:path";
import { runTests } from "@vscode/test-electron";

await runTests({
	version: "1.105.1",
	extensionDevelopmentPath: resolve("apps/vscode-extension"),
	extensionTestsPath: resolve("tests/host.cjs"),
	launchArgs: ["--disable-extensions"],
});
