import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import marketplace from "../.agents/plugins/marketplace.json" with {
	type: "json",
};
import pkg from "../package.json" with { type: "json" };
import metadata from "../plugins/qmd-desk/plugin.json" with { type: "json" };

const plugin = "plugins/qmd-desk";
const read = (path: string): Promise<string> => readFile(path, "utf8");
const dist = (name: string) => read(join(plugin, "dist", name));

test("the local marketplace and portable build agree on the plugin identity and version", async () => {
	assert.equal(pkg.name, "qmd-desk");
	assert.equal(metadata.name, pkg.name);
	assert.equal(metadata.version, pkg.version);
	assert.equal(marketplace.name, "qmd-desk-local");
	assert.equal(marketplace.plugins.length, 1);
	const [entry] = marketplace.plugins;
	assert(entry);
	assert.equal(entry.name, metadata.name);
	assert.equal(entry.source.path, `./${plugin}`);
	for (const file of ["editor.html", "server.cjs"]) {
		const code = await dist(file);
		assert(code.includes(JSON.stringify(pkg.version)), file);
		assert(!code.includes("QMD_VERSION"), file);
	}
});

test("the build includes the project license and notices for each bundled direct dependency", async () => {
	assert.equal(pkg.license, "MIT");
	assert.equal(metadata.license, pkg.license);
	assert.equal(await dist("LICENSE"), await read("LICENSE"));
	assert.equal(
		await read("docs/assets/lucide-license.txt"),
		await read("node_modules/lucide/LICENSE"),
	);
	const notices = await dist("THIRD_PARTY.txt");
	for (const [name, version] of Object.entries(pkg.dependencies)) {
		const header = `${name}@${version} (`;
		assert(
			notices.split("\n").some((line) => line.startsWith(header)),
			header,
		);
	}
	assert(notices.includes("Apache License"));
	assert(notices.includes("Lucide Icons and Contributors"));
	assert(notices.includes("Feather project"));
	assert(!notices.includes("axe-core@"));
});
