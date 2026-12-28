import {
	ChevronDown,
	createElement,
	Ellipsis,
	FileText,
	Globe,
	MessageSquarePlus,
	PanelLeft,
	Play,
	Redo2,
	Save,
	Undo2,
	X,
} from "lucide";

const icons = {
	file: FileText,
	save: Save,
	play: Play,
	down: ChevronDown,
	world: Globe,
	more: Ellipsis,
	outline: PanelLeft,
	undo: Undo2,
	redo: Redo2,
	chat: MessageSquarePlus,
	x: X,
};
export function iconsIntoToolbar(): void {
	for (const element of document.querySelectorAll<HTMLElement>("[data-icon]")) {
		const icon = icons[element.dataset.icon as keyof typeof icons];
		const svg = createElement(icon);
		svg.setAttribute("aria-hidden", "true");
		element.replaceWith(svg);
	}
}
export function el(id: string): HTMLElement {
	const node = document.getElementById(id);
	if (!node) throw Error(`Missing control ${id}`);
	return node;
}
export function button(id: string): HTMLButtonElement {
	return el(id) as HTMLButtonElement;
}
export function text(id: string, value: string): void {
	const element = el(id);
	if (element.textContent !== value) element.textContent = value;
}
export function note(message: string): void {
	text("message", message);
	el("notice").hidden = !message;
}
export function make<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	value = "",
	className = "",
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	node.textContent = value;
	node.className = className;
	return node;
}
export function handle(node: HTMLElement, action: () => unknown): void {
	node.onclick = async () => {
		try {
			await action();
		} catch {
			note("This action could not finish. Check the connection and try again.");
		}
	};
}
const modal = () => el("dialog") as HTMLDialogElement;
export function close(): void {
	modal().close();
}
export function show(title: string, ...children: HTMLElement[]): void {
	text("dialogTitle", title);
	el("content").replaceChildren(...children);
	if (!modal().open) modal().showModal();
}
export function choice(
	label: string,
	action: () => unknown,
	style = "choice",
): HTMLButtonElement {
	const node = make("button", label, style);
	handle(node, () => {
		close();
		return action();
	});
	return node;
}
export function confirmAction(
	title: string,
	body: string,
	label: string,
	act: () => unknown,
): void {
	const row = make("div", "", "row actions");
	row.append(
		choice("Cancel", () => {}, "bordered"),
		choice(label, act, "solid"),
	);
	show(title, make("p", body), row);
}
export function copyText(title: string, help: string, value: string): void {
	const area = make("textarea");
	area.readOnly = true;
	area.value = value;
	area.setAttribute("aria-label", title);
	show(title, make("p", help), area);
	area.focus();
	area.select();
}
