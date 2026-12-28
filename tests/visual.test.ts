import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Span } from "../src/core/source.ts";
import { values } from "../src/core/structure.ts";
import {
	type Edit,
	plainCell,
	VisualModel,
} from "../src/editor/visual-model.ts";

function find(text: string, excerpt: string): Span {
	const from = text.indexOf(excerpt);
	assert(from >= 0, excerpt);
	return { from, to: from + excerpt.length };
}
function update(text: string, edit: Edit | undefined): string {
	assert(edit);
	return text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
}

test("Visual commands address UTF-16 spans and leave headings, Thai text and destinations intact", () => {
	const original =
		"# วิธี 🧪 {#sec-test .unlisted}\n\n1. See [the text](report.html) and @sec-test.";
	const model = new VisualModel(original);
	const title = find(original, "วิธี 🧪");
	assert.equal(model.caret(0), title.from);
	assert.equal(model.caret(original.indexOf("\n")), title.to);
	assert.equal(model.format(0, title), undefined);
	assert.equal(model.format(1, title), undefined);
	const cmd = model.format(3, title);
	assert(cmd);
	const changed = update(original, cmd);
	assert.equal(changed, `##${original}`);
	assert.equal(changed.slice(cmd.selection.from, cmd.selection.to), "วิธี 🧪");
	assert.equal(model.format(2, find(original, "See")), undefined);
	assert(model.allows({ ...find(original, "the text"), insert: "เอกสาร" }));
	for (const target of [
		"# ",
		"🧪 {",
		"#sec-test",
		"1. ",
		"report.html",
		"@sec-test",
	]) {
		const span = find(original, target);
		assert.equal(model.allows({ ...span, insert: "" }), false, target);
		assert.equal(model.format("italic", span), undefined, target);
	}
	const half = find(original, "🧪").from + 1;
	assert.equal(model.allows({ from: half, to: half, insert: "a" }), false);
});

test("partial marks and nested commands cannot rewrite adjacent source", () => {
	const text = "The *trial* has one sample, **two visits** and $p$ [@survey].";
	const m = new VisualModel(text);
	const one = find(text, "one sample");
	for (const style of ["bold", "italic", "inline"] as const) {
		const cmd = m.format(style, one);
		assert(cmd);
		const changed = update(text, cmd);
		assert.equal(
			changed.slice(cmd.selection.from, cmd.selection.to),
			"one sample",
		);
		assert.equal(
			update(changed, new VisualModel(changed).format(style, cmd.selection)),
			text,
		);
	}
	assert.equal(m.format("bold", find(text, "trial")), undefined);
	assert.equal(m.format("bold", find(text, "sample, **two")), undefined);
	assert.equal(m.format("italic", find(text, " sample")), undefined);
	assert(!m.allows({ ...find(text, "trial"), insert: "" }));
	assert(!m.allows({ ...one, insert: "a *new* sample" }));
	assert(!m.allows({ ...one, insert: "a\n\n~~~{r}\n" }));
	assert(m.allows({ ...one, insert: "a first sample\nand another" }));
	assert.equal(update(text, m.format(1, one)), `# ${text}`);
});

test("only complete plain tables grant cell commands, including exact whitespace and alignment", () => {
	const text =
		"| Key | Detail | Result |\n|:--|:--:|--:|\n| E  |    Visit   |  10  |\n| P | Count |  20 |";
	const m = new VisualModel(text);
	const rows = m.parts[0]?.cells;
	assert(rows);
	assert.deepEqual(
		rows[0]?.map((c) => c.align),
		["left", "center", "right"],
	);
	const visit = find(text, "Visit");
	assert(!m.allows({ ...visit, insert: "Label" }));
	assert.equal(
		update(text, m.cell(visit, "🧪 ทดสอบ")),
		text.replace("Visit", "🧪 ทดสอบ"),
	);
	assert.equal(m.cell({ ...visit, to: visit.to - 1 }, "wrong span"), undefined);
	for (const x of [
		"",
		" ",
		" 10",
		"---",
		":--:",
		"10% ",
		"a|b",
		"a\\|b",
		"a\nb",
		"*b*",
		"@t",
		"$x$",
		"<td>",
		"\ud800",
	]) {
		assert(!plainCell(x), x);
		assert.equal(m.cell(visit, x), undefined);
	}
	for (const source of [
		text.replace("Visit", "**Visit**"),
		text.replace("Visit", ""),
		text.replace("Count", "a\\|b"),
		text.replace("Visit", "Visit | More"),
		text.replace("E  |", "E  "),
		text.replace("|:--|", "|X|"),
		text + "\n| A | B | 0 |".repeat(200),
	]) {
		assert.deepEqual(
			new VisualModel(source).parts.map((p) => p.kind),
			["source"],
		);
	}
});

test("literal source contains uncertain multiline constructs and cannot become a table or equation", () => {
	const items = [
		...[
			"<!-- </div> -->",
			"<!--\n </div>\n -->",
			"\x60</div>\x60",
			"$</div>$",
			'<span title="</div>">Text</span>',
			'<script>let sample="</div>"</script>',
			"~~~\n</div>\n~~~",
			"    </div>",
			"\n\t</div>\n",
		].map((middle) => `<div>\n${middle}\n**Body**\n</div>`),
		"<div>\n**Body**\n    </div>",
		"<div>\n\n    </div>\n\n**Body**\n    </div>",
		"<div>\n<div>\n\n    </div>\n\n**Inner**\n    </div>\n**Outer**\n</div>",
		"<div>\n<section>\n**First**\n</div>\n**Second**\n</section>",
		"<div>\n**Body**\n\t</DIV>",
		"<div>\n<div>\n**Body**\n    </div>\nLater\n</div>",
		'<div class="sample">\n\n<div>\nInner\n</div>\n\n| Name |\n|:--|\n| Heading |\n\n</div>',
		'<span title="test\n\n| Name |\n|:--|\n| Value |\n\n$$a$$\n\n">Extra</span>',
		"<script>\nconsole.log(0)\n</script>",
		"{{< include\n  sample.qmd\n>}}",
		"<!--\n\n# example\n\n-->",
		":::: {.panel}\n\n::: {.callout-note}\n\nBody\n\n:::\n\n::::",
		"See \x60a\nlong example\x60 here.",
		"See $a +\nb$ here.",
		"Check the [nested [label]](a).",
		"![Figure](f.png){#fig-one}",
		"Check **a *nested* mark** here.",
		"Use \\@literal here.",
		"See [name@example.org].",
		"1. > Text",
		"~~~{julia}\nx\n~~~",
	];
	for (const raw of items) {
		const full = `${raw}\n\nFollowing prose.`;
		const m = new VisualModel(full);
		assert.deepEqual(
			m.parts.map((p) => [p.kind, full.slice(p.from, p.to)]),
			[["source", raw]],
			raw,
		);
		assert(!m.allows({ from: 1, to: 1, insert: "x" }), raw);
		for (const word of raw.matchAll(/\*\*(\w+)\*\*/g)) {
			const from = word.index + 2;
			assert(!m.allows({ from, to: from + 1, insert: "x" }), raw);
		}
		assert(m.allows({ ...find(full, "Following"), insert: "Later" }), raw);
	}
});

test("front matter leaves a body position, even on an empty line", () => {
	const yaml = "---\ntitle: Sample # preserve\n---";
	assert.equal(new VisualModel(yaml).parts[0]?.kind, "source");
	for (const body of ["", "\n", "# Summary {#sec-summary}\n"]) {
		const full = `${yaml}\n${body}`;
		const m = new VisualModel(full);
		const start = m.caret(0);
		assert.equal(m.caret(5), start);
		assert.equal(
			start,
			body.includes("#") ? full.indexOf("Summary") : full.length,
		);
		assert.equal(m.parts[0]?.kind, "yaml");
		assert(m.allows({ from: start, to: start, insert: "Text" }));
		assert(!m.allows({ ...find(full, "title"), insert: "date" }));
	}
});

test("a citation, equation, and Python chunk keep the exact source token", () => {
	const text = [
		"Details [-@example, p. 3; @other] and @sec-another. See $x_1$.",
		"$$\nN = \\frac{10}{2}\n$$",
		"\x60\x60\x60\x60{python}\n#| label: fig-check\nprint(5)\n\x60\x60\x60\x60",
	].join("\n\n");
	const m = new VisualModel(text);
	assert.deepEqual(
		m.parts.map((p) => p.kind),
		["citation", "citation", "math", "equation", "chunk"],
	);
	assert.deepEqual(
		m.parts.slice(0, 3).map((p) => text.slice(p.from, p.to)),
		["[-@example, p. 3; @other]", "@sec-another", "$x_1$"],
	);
	for (const p of m.parts) {
		assert(!m.allows({ from: p.from + 1, to: p.from + 1, insert: "X" }));
		assert(!m.allows({ from: p.from, to: p.to, insert: "Y" }));
	}
	assert(m.allows({ ...find(text, "Details"), insert: "คำอธิบาย" }));
});

test("a bare citation is protected as one token, including internal punctuation", () => {
	for (const key of [
		"@smith/study",
		"@doi:10.1234/ABC.123",
		"@one+two",
		"@fig-a?different",
		"@fig-a#suffix",
	]) {
		const text = `# Label {#fig-a}\n\nSee ${key}.`;
		const m = new VisualModel(text);
		const span = find(text, key);
		const citation = m.parts.find((p) => p.kind === "citation");
		assert.deepEqual(citation, { kind: "citation", ...span });
		assert.deepEqual(values(text.slice(span.from)), [key]);
		assert(!m.allows({ from: span.to - 1, to: span.to, insert: "z" }));
		assert.deepEqual(m.article.references(span), []);
	}
});

test("indented examples never open a container and apparent email suffixes are not reference buttons", () => {
	const text = "    <div>\n\n**Body**\n\n</div>";
	assert(
		new VisualModel(text).allows({ ...find(text, "Body"), insert: "Heading" }),
	);
	for (const local of ["user-", "qa'", "qa+(", "user", "user+tag"]) {
		const example = `Mail ${local}@fig-power.example.`;
		assert.deepEqual(
			new VisualModel(example).parts.map((p) => p.kind),
			["source"],
			local,
		);
	}
	for (const example of ["-@fig-one.", "See (-@fig-one)."]) {
		assert.deepEqual(new VisualModel(example).parts, [
			{ kind: "citation", ...find(example, "-@fig-one") },
		]);
	}
});
