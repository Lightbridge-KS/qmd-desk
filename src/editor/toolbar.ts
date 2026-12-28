import type { CodeMirrorBuffer } from "./buffer.ts";
import { button, choice, el, handle, make } from "./controls.ts";

type Layout = "pinned" | "focus" | "scroll" | "peek";
export class Toolbar {
	private readonly buffer: CodeMirrorBuffer;
	private readonly life = new AbortController();
	private readonly panel = el("panel");
	private readonly row = el("toolbar");
	private readonly popup = el("menu");
	private readonly tools = el("selectionTools");
	private anchor?: HTMLButtonElement;
	private layout: Layout = "pinned";
	private auto = false;
	private dragging = false;
	private keyboard = false;
	private activity = 0;
	private timer = 0;
	private frame = 0;
	private dismissed = "";
	private previous = 0;
	private travelled = 0;
	private last = 0;
	private until = 0;

	constructor(buffer: CodeMirrorBuffer) {
		this.buffer = buffer;
		const { signal } = this.life;
		const scroller = buffer.view.scrollDOM;
		const refresh = () => this.update();
		const scroll = () => this.onScroll();
		const mark = () => {
			this.activity++;
		};
		for (const type of ["pointerdown", "keydown", "focusin", "click"]) {
			document.addEventListener(type, mark, { capture: true, signal });
		}
		window.addEventListener("blur", mark, { signal });
		this.previous = scroller.scrollTop;
		handle(button("collapse"), () => this.switchTo("focus"));
		handle(button("restore"), () => this.switchTo("pinned"));
		handle(button("dismissTools"), () => this.dismissSelection());
		this.tools.onmousedown = (e) => e.preventDefault();
		scroller.addEventListener("scroll", scroll, { passive: true, signal });
		scroller.addEventListener(
			"wheel",
			(e) => {
				if (
					!e.ctrlKey &&
					Math.abs(e.deltaY) > Math.abs(e.deltaX) &&
					!(e.target as Element).closest("[data-own-scroll]")
				)
					this.deliberate();
			},
			{ passive: true, signal },
		);
		scroller.addEventListener(
			"touchmove",
			(e) => {
				if (!(e.target as Element).closest("[data-own-scroll]"))
					this.deliberate();
			},
			{ passive: true, signal },
		);
		document.addEventListener("keydown", (e) => this.key(e), {
			capture: true,
			signal,
		});
		document.addEventListener("pointerdown", (e) => this.down(e), {
			capture: true,
			signal,
		});
		const release = () => {
			this.dragging = false;
			this.update();
		};
		document.addEventListener("pointerup", release, { signal });
		document.addEventListener("pointercancel", release, { signal });
		this.panel.addEventListener("pointermove", (e) => this.hover(e), {
			passive: true,
			signal,
		});
		this.panel.addEventListener("pointerenter", (e) => this.hover(e), {
			signal,
		});
		this.panel.addEventListener(
			"pointerleave",
			() => {
				if (!this.keyboard) this.schedule(false);
			},
			{ signal },
		);
		document.addEventListener(
			"focusin",
			(e) => {
				const target = e.target as Node;
				if (
					this.anchor &&
					!this.popup.contains(target) &&
					!this.anchor.contains(target)
				)
					this.closeMenu();
				if (this.keyboard && this.layout === "peek" && !this.contains(target))
					this.switchTo("scroll");
				refresh();
			},
			{ signal },
		);
		document.addEventListener("focusout", refresh, { signal });
		el("dialog").addEventListener("close", refresh, { signal });
		scroller.addEventListener(
			"compositionstart",
			() => {
				this.reset();
				this.tools.hidden = true;
			},
			{ signal },
		);
		scroller.addEventListener("compositionend", refresh, { signal });
		window.addEventListener(
			"resize",
			() => {
				if (this.anchor) this.position(this.anchor);
				refresh();
			},
			{ signal },
		);
		window.addEventListener(
			"blur",
			() => {
				release();
				this.reset();
				if (this.layout === "peek") this.switchTo("scroll");
			},
			{ signal },
		);
		this.popup.addEventListener(
			"click",
			(e) => {
				if ((e.target as Element).closest("button:enabled")) this.closeMenu();
			},
			{ capture: true, signal },
		);
	}
	dispose(): void {
		this.life.abort();
		this.stopTimer();
		cancelAnimationFrame(this.frame);
	}

	update(): void {
		if (!this.frame && !this.life.signal.aborted)
			this.frame = requestAnimationFrame(() => {
				this.frame = 0;
				this.placeSelection();
			});
	}
	// An async response must never redirect Enter to a different command.
	trackInteraction(): () => boolean {
		const captured = this.activity;
		return () =>
			!this.life.signal.aborted &&
			this.activity === captured &&
			!el("dialog").hasAttribute("open");
	}
	reset(): void {
		this.travelled = 0;
		this.until = 0;
	}
	toggleOutline(): void {
		const nav = el("nav");
		nav.hidden = !nav.hidden;
		button("outline").setAttribute("aria-expanded", String(!nav.hidden));
		if (!nav.hidden) nav.querySelector("button")?.focus();
		else this.buffer.view.focus();
		this.reset();
		this.update();
	}
	more(...items: HTMLElement[]): void {
		const auto = choice("Hide toolbar on scroll", () => {
			this.auto = !this.auto;
			this.reset();
			if (!this.auto && this.layout === "peek") this.switchTo("pinned");
			this.buffer.view.focus();
		});
		auto.setAttribute("aria-pressed", String(this.auto));
		auto.setAttribute("aria-label", "Hide toolbar on scroll");
		auto.classList.add("check");
		this.menu(
			"more",
			"More actions",
			auto,
			...(!el("collapse").offsetWidth
				? [choice("Hide toolbar now", () => this.switchTo("focus"))]
				: []),
			...(!el("outline").offsetWidth
				? [choice("Toggle outline", () => this.toggleOutline())]
				: []),
			make("hr"),
			...items,
		);
	}
	menu(id: string, title: string, ...items: HTMLElement[]): void {
		if (el("dialog").hasAttribute("open") || this.row.inert) return;
		const anchor = button(id);
		const same = this.anchor === anchor;
		this.closeMenu();
		if (same) return;
		this.reset();
		this.anchor = anchor;
		anchor.setAttribute("aria-expanded", "true");
		this.popup.setAttribute("aria-label", title);
		this.popup.replaceChildren(...items);
		this.popup.hidden = false;
		this.position(anchor);
		// Async results open on the group. Use Tab or an arrow to pick a
		// format explicitly before Enter can start an executable job.
		const initial =
			id === "targets"
				? this.popup
				: this.popup.querySelector<HTMLButtonElement>("button:enabled");
		initial?.focus({ preventScroll: true });
		this.update();
	}
	private position(anchor: HTMLElement): void {
		const rect = anchor.getBoundingClientRect();
		const right = Math.max(6, innerWidth - rect.right);
		this.popup.style.right =
			Math.min(right, Math.max(6, innerWidth - this.popup.offsetWidth - 6)) +
			"px";
	}
	private closeMenu(focus = false): void {
		const anchor = this.anchor;
		if (!anchor) return;
		this.anchor = undefined;
		anchor.setAttribute("aria-expanded", "false");
		this.popup.hidden = true;
		if (focus && anchor.offsetWidth && !this.row.inert)
			anchor.focus({ preventScroll: true });
		else if (focus) this.buffer.view.focus();
		this.update();
	}
	private contains(node: Node | null): boolean {
		return this.row.contains(node) || this.popup.contains(node);
	}
	private down(e: PointerEvent): void {
		this.stopTimer();
		this.keyboard = false;
		const target = e.target as Node;
		if (
			this.anchor &&
			!this.popup.contains(target) &&
			!this.anchor.contains(target)
		)
			this.closeMenu();
		if (this.layout === "peek" && !this.contains(target))
			this.switchTo("scroll");
		if (this.buffer.view.scrollDOM.contains(target)) {
			this.reset();
			if (e.pointerType !== "touch") {
				this.dragging = true;
				this.tools.hidden = true;
			}
		}
	}
	private key(e: KeyboardEvent): void {
		this.stopTimer();
		if (
			e.isComposing ||
			this.buffer.composing() ||
			el("dialog").hasAttribute("open")
		)
			return;
		const target = e.target as Node;
		this.keyboard = this.contains(target);
		if (e.key === "Escape") {
			if (this.anchor) this.closeMenu(true);
			else if (!this.tools.hidden) this.dismissSelection();
			else if (!el("nav").hidden && matchMedia("(max-width:555px)").matches)
				this.toggleOutline();
			else if (this.layout !== "pinned") this.switchTo("pinned");
			else return;
			e.preventDefault();
			e.stopPropagation();
			return;
		}
		if (
			this.anchor &&
			this.popup.contains(target) &&
			["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)
		) {
			const options = Array.from(
				this.popup.querySelectorAll<HTMLButtonElement>("button:enabled"),
			);
			if (!options.length) return;
			const current = options.indexOf(target as HTMLButtonElement);
			const next =
				e.key === "Home"
					? 0
					: e.key === "End"
						? options.length - 1
						: ((current < 0 && e.key === "ArrowUp" ? 0 : current) +
								(e.key === "ArrowDown" ? 1 : -1) +
								options.length) %
							options.length;
			options[next]?.focus();
			e.preventDefault();
			return;
		}
		if (this.layout === "peek" && !this.keyboard) this.switchTo("scroll");
		if (
			this.buffer.view.scrollDOM.contains(target) &&
			["PageUp", "PageDown"].includes(e.key)
		)
			this.deliberate();
		else this.reset();
	}
	private switchTo(next: Layout, automatic = false): void {
		this.stopTimer();
		if (this.layout === next) return;
		const { view } = this.buffer;
		const scroller = view.scrollDOM;
		const y = scroller.scrollTop;
		const before = scroller.getBoundingClientRect().top;
		const focused = this.contains(document.activeElement);
		this.closeMenu();
		this.keyboard = false;
		this.layout = next;
		this.activity++;
		this.panel.dataset.toolbar = next;
		this.row.inert = next === "focus" || next === "scroll";
		button("restore").hidden = !this.row.inert;
		// Keep the same source line at the same screen coordinate except at
		// the start of the manuscript. A temporary reveal never takes space.
		const delta = scroller.getBoundingClientRect().top - before;
		if (y > 0 && delta) scroller.scrollTop = Math.max(0, y + delta);
		this.previous = scroller.scrollTop;
		this.grip();
		this.reset();
		view.requestMeasure();
		if (
			!automatic &&
			next !== "peek" &&
			(next !== "scroll" || focused) &&
			!el("dialog").hasAttribute("open")
		)
			view.focus();
		this.update();
	}
	private grip(): void {
		el("restore").classList.toggle("tucked", this.previous > 4);
	}
	private deliberate(): void {
		this.until = performance.now() + 360;
	}
	private onScroll(): void {
		const now = performance.now();
		const { view } = this.buffer;
		const y = view.scrollDOM.scrollTop;
		const delta = y - this.previous;
		this.previous = y;
		this.grip();
		this.update();
		if (!delta) return;
		if (
			!this.auto ||
			this.layout === "focus" ||
			this.layout === "peek" ||
			now > this.until ||
			this.anchor ||
			this.dragging ||
			this.buffer.composing() ||
			this.buffer.selection() ||
			el("dialog").hasAttribute("open") ||
			!el("review").hidden ||
			this.contains(document.activeElement)
		) {
			this.travelled = 0;
			return;
		}
		if (now - this.last > 450 || Math.sign(delta) !== Math.sign(this.travelled))
			this.travelled = 0;
		this.travelled += delta;
		this.last = now;
		if (this.layout === "pinned" && y >= 56 && this.travelled >= 56)
			this.switchTo("scroll", true);
		else if (this.layout === "scroll" && (y <= 0 || this.travelled <= -24))
			this.switchTo("pinned", true);
	}
	private stopTimer(): void {
		clearTimeout(this.timer);
		this.timer = 0;
	}
	private schedule(open: boolean): void {
		if (
			(this.layout !== "peek" && this.layout !== "scroll") ||
			open === (this.layout === "peek")
		) {
			this.stopTimer();
			return;
		}
		if (this.timer) return;
		this.timer = window.setTimeout(
			() => {
				this.timer = 0;
				if (
					open &&
					(this.dragging ||
						document.activeElement === button("restore") ||
						this.buffer.composing() ||
						el("dialog").hasAttribute("open"))
				)
					return;
				this.switchTo(open ? "peek" : "scroll");
			},
			open ? 100 : 180,
		);
	}
	private hover(e: PointerEvent): void {
		if (e.pointerType !== "mouse" || e.buttons || this.dragging) return;
		if (this.keyboard && this.contains(document.activeElement)) return;
		this.keyboard = false;
		const restore = button("restore");
		// Never slide a command under a pointer aiming for the pull tab.
		// Reserve its expanded footprint even while the grip is tucked.
		if (
			this.layout === "scroll" &&
			(document.activeElement === restore ||
				Math.abs(
					e.clientX -
						(restore.getBoundingClientRect().left + restore.offsetWidth / 2),
				) <=
					restore.offsetWidth / 2)
		) {
			this.stopTimer();
			return;
		}
		const y = e.clientY - this.panel.getBoundingClientRect().top;
		this.schedule(
			this.layout === "peek"
				? y <= 48 || this.contains(e.target as Node)
				: y <= 14,
		);
	}
	private keyForSelection(): string {
		const span = this.buffer.selection();
		return span ? `${span.from}/${span.to}` : "";
	}
	private dismissSelection(): void {
		this.dismissed = this.keyForSelection();
		this.tools.hidden = true;
		this.buffer.view.focus();
	}
	private placeSelection(): void {
		const { view } = this.buffer;
		const s = view.state.selection.main;
		const key = this.keyForSelection();
		if (this.dismissed !== key) this.dismissed = "";
		const active = document.activeElement;
		if (
			!key ||
			key === this.dismissed ||
			this.dragging ||
			this.anchor ||
			this.layout === "peek" ||
			!el("review").hidden ||
			!el("conflict").hidden ||
			el("dialog").hasAttribute("open") ||
			!el("shared").hidden ||
			this.buffer.composing() ||
			(!view.dom.contains(active) && !this.tools.contains(active))
		) {
			this.tools.hidden = true;
			return;
		}
		const start = view.coordsAtPos(s.from, 1);
		const end = view.coordsAtPos(s.to, -1);
		const box = view.scrollDOM.getBoundingClientRect();
		if (
			!start ||
			!end ||
			start.top < box.top - 1 ||
			end.bottom > box.bottom + 1
		) {
			this.tools.hidden = true;
			return;
		}
		el("marks").hidden =
			!this.buffer.visual ||
			view.state.readOnly ||
			view.state.doc.lineAt(s.from).to < s.to;
		this.tools.hidden = false;
		const { offsetWidth: w, offsetHeight: h } = this.tools;
		const above = start.top - h - 7;
		const y = above >= box.top + 2 ? above : end.bottom + 7;
		if (y + h > box.bottom - 1) {
			this.tools.hidden = true;
			return;
		}
		const x =
			start.bottom <= end.top + 1
				? start.left + w / 2
				: (start.left + end.right) / 2;
		this.tools.style.top = `${Math.round(y)}px`;
		this.tools.style.left = `${Math.round(Math.max(5, Math.min(innerWidth - w - 5, x - w / 2)))}px`;
	}
}
