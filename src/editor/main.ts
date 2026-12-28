import "./style.css";
import "./visual.css";
import { iconsIntoToolbar, text } from "./controls.ts";
import { DesktopAdapter } from "./desktop.ts";
import { DraftRecovery } from "./recovery.ts";
import { Shell } from "./shell.ts";

iconsIntoToolbar();
const host = new DesktopAdapter();
let shell: Shell | undefined;
let closed = false;
let pending = false;
const problem = () => {
	if (shell) shell.disconnected();
	else
		text(
			"loading",
			"Desktop could not open this article. Open a UTF-8 .qmd file through the QMD Desk viewer.",
		);
};
const dispose = async () => {
	if (closed) return;
	closed = true;
	await shell?.dispose();
	await host.close();
};
async function open() {
	try {
		text("loading", "Reading the article…");
		await host.subscribe(() => {
			if (shell) void shell.session.onUpdate();
			else pending = true;
		});
		const base = await host.read();
		if (closed) return;
		const recovery = await DraftRecovery.open(host);
		if (closed) return;
		shell = new Shell(host, base, recovery);
		if (pending) await shell.session.onUpdate();
	} catch {
		problem();
	}
}
window.addEventListener("beforeunload", (event) => {
	if (shell?.session.dirty) {
		event.preventDefault();
		event.returnValue = true;
	}
});
window.addEventListener("pagehide", (event) => {
	if (!event.persisted) void dispose();
});
void host
	.connect({ open: () => void open(), failed: problem, dispose })
	.catch(problem);
setTimeout(() => {
	if (!shell && !host.file) problem();
}, 15000);
