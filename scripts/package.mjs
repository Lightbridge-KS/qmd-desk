import { strict as assert } from "node:assert";
import {
	copyFile,
	mkdir,
	readdir,
	readFile,
	realpath,
	writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");
const plugin = join(root, "plugins", "qmd-desk");
const dist = join(plugin, "dist");
const read = (path) => readFile(path, "utf8");
const json = async (path) => JSON.parse(await read(path));
const pkg = await json(join(root, "package.json"));
const manifest = await json(join(plugin, "plugin.json"));
const market = await json(join(root, ".agents/plugins/marketplace.json"));
const config = await json(join(plugin, "mcp.json"));
assert.equal(
	pkg.version,
	manifest.version,
	"Bump both package and portable plugin versions",
);
assert.equal(market.plugins[0].name, manifest.name);
assert.equal(resolve(root, market.plugins[0].source.path), plugin);
assert.deepEqual(config.mcpServers[manifest.name], {
	type: "stdio",
	command: "node",
	args: [`\${PLUGIN_ROOT}/dist/server.cjs`],
	cwd: `\${PLUGIN_ROOT}`,
});
assert(
	(await read(join(plugin, "skills/quarto-edit/SKILL.md"))).startsWith(
		"---\nname: quarto-edit\n",
	),
);

const bundle = (entryPoint, opts) =>
	build({
		absWorkingDir: root,
		entryPoints: [entryPoint],
		bundle: true,
		write: false,
		metafile: true,
		minify: true,
		legalComments: "inline",
		define: { QMD_VERSION: JSON.stringify(pkg.version) },
		...opts,
	});
const [server, ui, template] = await Promise.all([
	bundle("src/server/main.ts", {
		platform: "node",
		format: "cjs",
		target: "node22",
	}),
	bundle("src/editor/main.ts", {
		platform: "browser",
		format: "iife",
		target: "chrome130",
		outfile: "editor.js",
	}),
	read(join(root, "src/editor/index.html")),
]);
const code = ui.outputFiles
	.find((f) => f.path.endsWith(".js"))
	.text.replaceAll(/<\/script/gi, "<\\/script");
const css = ui.outputFiles.find((f) => f.path.endsWith(".css")).text;
const page = template
	.replace("<!--style-->", () => `<style>${css}</style>`)
	.replace("<!--client-->", () => `<script>${code}</script>`);
assert(
	page.includes(code) && page.includes(css) && !page.includes("<script src="),
);

const dirs = new Set();
for (const buildResult of [ui, server]) {
	for (const output of Object.values(buildResult.metafile.outputs)) {
		for (const [name, info] of Object.entries(output.inputs)) {
			if (!info.bytesInOutput || !name.includes("node_modules/")) continue;
			const file = await realpath(join(root, name));
			const modules = file.slice(
				0,
				file.lastIndexOf("node_modules/") + "node_modules/".length,
			);
			const names = file.slice(modules.length).split("/");
			const dir = join(
				modules,
				...names.slice(0, names[0].startsWith("@") ? 2 : 1),
			);
			dirs.add(dir);
		}
	}
}
const notices = [];
for (const dir of dirs) {
	const data = await json(join(dir, "package.json"));
	const files = (await readdir(dir))
		.filter((f) => /^(?:licen[cs]e|notice|copying)(?:$|[.-])/i.test(f))
		.sort();
	assert(files.length > 0, `Check license for ${data.name}`);
	const texts = await Promise.all(files.map((f) => read(join(dir, f))));
	notices.push(
		`${data.name}@${data.version} (${data.license})\n\n${texts.join("\n").trim()}`,
	);
}
await mkdir(dist, { recursive: true });
await Promise.all([
	writeFile(join(dist, "server.cjs"), server.outputFiles[0].contents),
	writeFile(join(dist, "editor.html"), page),
	writeFile(
		join(dist, "THIRD_PARTY.txt"),
		`${notices.sort().join("\n\n-------------------------------------\n\n")}\n`,
	),
	copyFile(join(root, "LICENSE"), join(dist, "LICENSE")),
]);
console.log(
	`Built ${manifest.name} ${pkg.version} · ${Math.ceil(Buffer.byteLength(page) / 1024)} KiB editor · ${notices.length} dependency notices`,
);
