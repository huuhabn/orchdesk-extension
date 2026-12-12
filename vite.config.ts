import tailwind from "tailwindcss";
import { defineConfig } from "vite";
export default defineConfig({
	css: { postcss: { plugins: [tailwind({ content: ["packages/ui/*.tsx"] })] } },
	build: {
		outDir: "apps/vscode-extension/dist",
		emptyOutDir: false,
		rollupOptions: {
			input: "packages/ui/main.tsx",
			output: { entryFileNames: "ui.js", assetFileNames: "ui.[ext]" },
		},
	},
});
