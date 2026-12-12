const assert = require("node:assert/strict");
const vscode = require("vscode");
exports.run = async () => {
	const extension = vscode.extensions.getExtension("orchdesk.orchdesk");
	assert.ok(extension);
	await extension.activate();
	const commands = await vscode.commands.getCommands();
	for (const entry of extension.packageJSON.contributes.commands)
		assert.ok(commands.includes(entry.command));
	await vscode.commands.executeCommand("orchdesk.openDashboard");
};
