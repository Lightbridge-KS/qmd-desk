import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Manuscript } from "../src/core/manuscript.ts";
import { checkChange, proseLine } from "../src/core/structure.ts";

const rows = [
	"---",
	"# not a heading",
	"title: First",
	"---",
	"",
	"## หัวข้อ 🧪 {#sec-plan}",
	"",
	"First sentence.",
	"Second line.",
	"",
	"\x60\x60\x60\x60{r}",
	'#| label: "fig-power"',
	"# Not a heading",
	"\x60\x60\x60",
	"\x60\x60\x60\x60",
	"",
	"~~~{python}",
	"print(11)",
	"#| label: fig-late",
	"~~~",
	"",
	"<!--",
	"# Hidden",
	"-->",
	"",
	"::: {.callout}",
	"# Hidden",
	":::",
	"",
	"![Plot](image.png){#fig-image width=60%}",
	": Stats {#tbl-info}",
	"",
	"<script>",
	"# Hidden",
	"</script>",
	"",
	"\x60\x60\x60text",
	"#| label: fig-fake",
	"\x60\x60\x60",
	"",
	"$$",
	"# Formula",
	"$$",
	"",
	"\x60\x60\x60{r}",
	"#| label: fig-unfinished",
];
const article = rows.join("\n");
test("local outline spans ignore examples, metadata, raw blocks and unfinished chunks", () => {
	const doc = new Manuscript(article);
	assert.deepEqual(
		doc.entries.map((item) => [item.kind, item.title, item.line, item.id]),
		[
			["heading", "หัวข้อ 🧪", 6, "sec-plan"],
			["chunk", "fig-power", 12, "fig-power"],
			["label", "fig-image", 30, "fig-image"],
			["label", "tbl-info", 31, "tbl-info"],
		],
	);
	for (const entry of doc.entries) {
		assert.equal(article.slice(entry.from, entry.to), rows[entry.line - 1]);
		assert.equal(doc.lineAt(entry.from)?.number, entry.line);
		assert.equal(doc.lineAt(entry.to)?.number, entry.line);
		assert.equal(proseLine(article, entry), undefined);
	}
	assert.equal(doc.lineAt(article.length)?.number, rows.length);
	assert.equal(doc.lineAt(-1), undefined);
});
test("reference locations must be unique, local, exact and bounded", () => {
	const line =
		"Mail a@fig-no · @fig-power. @sec-plan, @fig-late @fig-fake @fig-image @fig-power @fig-power/extra";
	const doc = new Manuscript([...rows.slice(0, -2), line].join("\n"));
	const refs = doc.references({
		from: doc.text.length - line.length,
		to: doc.text.length,
	});
	assert.deepEqual(
		refs.map((r) => [r.reference, r.match?.line]),
		[
			["@fig-power", 12],
			["@sec-plan", 6],
			["@fig-late", undefined],
			["@fig-fake", undefined],
			["@fig-image", 30],
		],
	);
	const dup = new Manuscript(
		[
			"@sec-dup @fig-d",
			"# A {#sec-dup}",
			"# B {#sec-dup}",
			"\x60\x60\x60{r}",
			"#| label: fig-d",
			"\x60\x60\x60",
			"~~~{python}",
			"#| label: fig-d",
			"~~~",
		].join("\n"),
	);
	assert.deepEqual(
		dup
			.references({ from: 0, to: "@sec-dup @fig-d".length })
			.map((r) => r.match),
		[undefined, undefined],
	);
	const many = new Manuscript(
		Array.from({ length: 10 }, (_, n) => `@fig-${n}`).join(" "),
	);
	assert.equal(many.references({ from: 0, to: many.text.length }).length, 8);
});
test("a current block has exact LF boundaries and excludes unrelated source", () => {
	const doc = new Manuscript(article);
	for (const key of [
		"First sentence.",
		"Second line.",
		"# Not a heading",
		"#| label:",
		"print(11)",
	]) {
		const block = doc.block(article.indexOf(key));
		assert(block);
		assert.equal(
			article.slice(block.from, block.to),
			key === "print(11)"
				? rows.slice(16, 20).join("\n")
				: key.startsWith("#")
					? rows.slice(10, 15).join("\n")
					: rows.slice(7, 9).join("\n"),
		);
	}
	for (const key of [
		"title:",
		"## หัวข้อ",
		"# Hidden",
		"# Formula",
		"fig-unfinished",
	])
		assert.equal(doc.block(article.indexOf(key)), undefined);
});

test("the wording guard catches scientific units across emphasis, spacing and ratios", () => {
	for (const [was, next] of [
		["**10** mg", "**10** kg"],
		["10 **events**", "10 **patients**"],
		["25  %", "25  mg"],
		["5 mg/kg/day", "5 mg/kg/h"],
		["10 kg/m²", "10 g/m²"],
		["2 N", "2 W"],
		["15 mmol/L", "15 mol/L"],
		["๑๕ คน", "๑๕ ปี"],
	] as const) {
		const line = `Observed ${was}.`;
		const span = { from: 0, to: line.length };
		const replacement = line.replace(was, next);
		assert.equal(
			checkChange(line, span, replacement, false),
			"PROTECTED_CHANGE",
			line,
		);
		assert.equal(checkChange(line, span, replacement, true), undefined);
	}
});

test("block sharing and proposals stop at rules, headings, captions, tables and code", () => {
	const sample = "Methods\n=======\nFirst sentence.\n***\nAfter.";
	const doc = new Manuscript(sample);
	assert.deepEqual(doc.block(sample.indexOf("First")), { from: 16, to: 31 });
	for (const [text, needle] of [
		[sample, "Methods"],
		[sample, "======="],
		[sample, "***"],
		["    print(1)", "print"],
		[" \tprint(1)", "print"],
		["A | B\n---|---\nA | 3", "A | 3"],
		["a    b\n---  ---\n5    6", "5"],
		["a    b\n---  ---\n5    6", "a"],
		["Table: Counts by group", "Table"],
		[": Counts by group", ":"],
		["+---+----+", "+"],
		["Title\n-----", "Title"],
		...["***", "* * *", "___", "_ _ _", "- - -", "  *\t** ", "----"].map(
			(s) => [s, s] as const,
		),
	] as const) {
		const part = new Manuscript(text);
		const at = text.indexOf(needle);
		const line = part.lineAt(at);
		assert(line);
		assert.equal(part.block(at), undefined, text);
		assert.equal(proseLine(text, line), undefined, text);
		assert.equal(
			checkChange(text, line, `${line.text} text`, false),
			"UNSAFE_RANGE",
			text,
		);
	}
	for (const symbol of ["***", "___", "_ _ _", "Table: Counts"]) {
		const text = `Words ${symbol}`;
		assert.equal(
			checkChange(text, { from: 0, to: text.length }, symbol, true),
			"UNSAFE_RANGE",
		);
	}
});
test("only a root label in the option preamble identifies a chunk", () => {
	const labels = (...options: string[]) =>
		new Manuscript(["~~~{r}", ...options, "1", "~~~"].join("\n")).entries.map(
			(e) => e.id,
		);
	for (const key of ["fig-cap: |", "fig-cap: >-", "layout:"]) {
		assert.deepEqual(labels(`#| ${key}`, "#|   label: fig-fake"), []);
		assert.deepEqual(
			labels(`#| ${key}`, "#|   label: fig-fake", "#| label: fig-real"),
			["fig-real"],
		);
	}
	assert.deepEqual(labels("#| label: fig-first", "#| label: fig-second"), []);
	assert.deepEqual(labels("#| eval: false", "", "#| label: fig-late"), []);
	assert.deepEqual(labels("  #| eval: true", "  #| label: 'fig-a' # comment"), [
		"fig-a",
	]);
});
test("a reference must be an entire source token outside literal content", () => {
	const key = "@fig-power";
	for (const line of [
		"Mail a@fig-power",
		"Visit https://example.test/@fig-power",
		"@fig-power-extra",
		"@fig-power/extra",
		"\\@fig-power",
		"Use `@fig-power` as syntax.",
		"Try ``@fig-power``",
		"`literal\n@fig-power`",
		"See $@fig-power$",
		"$$@fig-power$$",
		"<!-- @fig-power -->",
		"[text](#@fig-power)",
		"~~~{r}\n@fig-power\n~~~",
	]) {
		const doc = new Manuscript(line);
		const from = line.indexOf(key);
		assert.deepEqual(doc.references({ from, to: from + key.length }), [], line);
	}
	const doc = new Manuscript(
		"Use `@fig-no` as syntax. See @fig-power and @fig-outside.\n\n~~~{r}\n#| label: fig-power\n~~~",
	);
	const refs = doc.references({ from: 0, to: doc.text.indexOf(" and") });
	assert.deepEqual(
		refs.map((r) => [r.reference, r.match?.line]),
		[[key, 4]],
	);
});

test("multiline tables and indented examples cannot grant ordinary passages", () => {
	for (const lines of [
		["    ~~~{r}", "    #| label: fig-raw", "    5", "    ~~~"],
		["    \x60\x60\x60", "    # Example", "    \x60\x60\x60"],
		[
			"--------------------",
			"First    Second",
			"-------  -----------",
			"A        B",
			"",
			"C        D",
			"         wrapped",
			"--------------------",
		],
		[
			"-------  -----------",
			"A        B",
			"",
			"C        D",
			"         wrapped",
			"-------  -----------",
		],
	]) {
		const doc = new Manuscript(lines.join("\n"));
		for (const line of doc.lines) {
			assert.equal(doc.block(line.from), undefined, line.text);
			assert.equal(proseLine(doc.text, line), undefined, line.text);
		}
		assert.deepEqual(doc.entries, []);
	}
	const example = "~~~text\n---  ---\n~~~";
	const line = "See @fig-power.";
	const doc = new Manuscript([line, example, line].join("\n"));
	for (const from of [0, doc.text.lastIndexOf(line)]) {
		const span = { from, to: from + line.length };
		assert.deepEqual(doc.block(from), span);
		assert(proseLine(doc.text, span));
		assert.equal(doc.references(span)[0]?.reference, "@fig-power");
	}
});
test("inline syntax retains real references outside URLs, formulas and comparisons", () => {
	const key = "@fig-power";
	for (const before of [
		"Mail a+@fig-mail.example.",
		"See [link](page(v1)?q=@fig-url).",
		"See [link](page(foo(bar))?q=@fig-url).",
		'See [link](https://example.test/doc "@fig-title").',
		"The result was p < 0.05,",
		"We report $P(A|B)$",
		"Check $1 < 2$",
		"Here is \x60a|b\x60",
		"Read <code>@fig-no</code>",
		"See <https://example.test/@fig-no> and",
	]) {
		const doc = new Manuscript([before, key].join(" "));
		const block = doc.block(1);
		assert(block, before);
		assert.deepEqual(
			doc.references(block).map((r) => r.reference),
			[key],
			before,
		);
		const from = doc.text.lastIndexOf(key);
		assert.equal(
			doc.references({ from, to: doc.text.length })[0]?.reference,
			key,
		);
	}
	const mail = new Manuscript("Mail a+@fig-power.example");
	const selection = { from: mail.text.indexOf("@"), to: mail.text.length };
	assert(proseLine(mail.text, selection));
	assert.deepEqual(mail.references(selection), []);
});

test("reference navigation needs a standalone token outside quoted attributes", () => {
	const base = "fig-power";
	for (const before of [
		"qa+_",
		"qa_",
		"qa+__",
		"qa**",
		"qa+*",
		"user-",
		"person+tag",
		"_",
		"*",
		"qa'",
		"qa+(",
	]) {
		const doc = new Manuscript(`Mail ${before}@${base}.example.`);
		const span = { from: doc.text.indexOf("@"), to: doc.text.length - 1 };
		assert.deepEqual(doc.references(span), [], before);
		assert.deepEqual(
			doc.references({ from: 0, to: doc.text.length }),
			[],
			before,
		);
	}
	for (const prefix of [
		'See <span title="x > @fig-bad">sample</span>.',
		"See <em data-label='a > @fig-bad'>sample</em>.",
		'See <span title="x >\n@fig-bad\n">sample</span>.',
		'See [link](page.html\n "Example @fig-bad").',
		'See <span title="x < y > @fig-bad" other="x > @fig-worse">sample</span>.',
		"Compare p < 0.05.",
	]) {
		const doc = new Manuscript(
			`${prefix} @fig-power and **@fig-b** with _@fig-c_.`,
		);
		const span = doc.block(0);
		assert(span);
		assert.deepEqual(
			doc.references(span).map((r) => r.reference),
			["@fig-power", "@fig-b", "@fig-c"],
			prefix,
		);
	}
});
test("a multiline literal does not terminate its enclosing table", () => {
	for (const blank of [[], [""]]) {
		for (const delimiter of ["\x60", "$"]) {
			const rows = [
				"--------------------",
				"First    Second",
				"-------  -----------",
				`A        ${delimiter}x`,
				`         y${delimiter}`,
				...blank,
				"C        D",
				"         wrapped",
				"--------------------",
				"",
				"Outside.",
			];
			const doc = new Manuscript(rows.join("\n"));
			const cell = doc.lineAt(doc.text.indexOf("C "));
			assert(cell);
			assert.equal(doc.lines[4]?.kind, "opaque");
			assert.equal(doc.block(cell.from), undefined);
			assert.equal(proseLine(doc.text, cell), undefined);
			assert.equal(
				checkChange(doc.text, cell, "Changed cell", true),
				"UNSAFE_RANGE",
			);
			assert(doc.block(doc.text.indexOf("Outside")));
		}
	}
});

test("complete tag boundaries survive paragraph and selection boundaries", () => {
	const key = "@fig-power";
	const chunk = "\n\n~~~{r}\n#| label: fig-power\n5\n~~~";
	for (const line of ["p<q.", "p<q", "p<q and x>2.", "p<code.", "x <= y"]) {
		const doc = new Manuscript(`Compare ${line}\nSee ${key}.${chunk}`);
		const from = doc.text.indexOf(key);
		const block = doc.block(from);
		assert(block);
		for (const span of [block, { from, to: from + key.length }]) {
			assert.equal(doc.references(span)[0]?.match?.id, "fig-power", line);
		}
	}
	for (const line of ["A | B", "    example", "", "# Heading", "Test words"]) {
		const text = `See <span title="x >\n${line}\n${key}\nTest words\n">sample</span>. See ${key}.`;
		const doc = new Manuscript(text + chunk);
		const from = text.indexOf(key);
		const selected = { from, to: from + key.length };
		assert.deepEqual(doc.references(selected), [], line);
		const block = doc.block(from);
		if (block) {
			const literal = { from: block.from, to: selected.to };
			assert.deepEqual(doc.references(literal), [], line);
		}
		const words = text.lastIndexOf("Test words");
		assert.equal(
			checkChange(doc.text, { from: words, to: words + 10 }, "New words", true),
			"UNSAFE_RANGE",
			line,
		);
		assert.equal(proseLine(doc.text, selected), undefined);
		assert.equal(
			doc.references({ from: text.lastIndexOf(key), to: text.length })[0]?.match
				?.id,
			"fig-power",
			line,
		);
	}
});

test("a tag in a literal cannot swallow another tag or a prose passage", () => {
	const key = "@fig-power";
	const chunk = "\n\n~~~{r}\n#| label: fig-power\n5\n~~~";
	const left = '`<span title="`',
		right = '`">`';
	const literal = new Manuscript(
		`Example ${left} and <span title=' ${key}'>sample</span> and ${right}.${chunk}`,
	);
	const block = literal.block(0);
	assert(block);
	assert.deepEqual(literal.references(block), []);
	for (const [before, after] of [
		[`Example ${left}.`, `Closing ${right}.`],
		['~~~\n<span title="\n~~~', '~~~\n">\n~~~'],
		['See $x <span title="a$', 'The math $y "> z$.'],
		['<!-- <span title=" -->', '<!-- "> -->'],
		["---\nexample: '<span title=\"'\n---", right],
	]) {
		const doc = new Manuscript(`${before}\n\nSee ${key}.\n\n${after}${chunk}`);
		const from = doc.text.indexOf(key);
		const selected = { from, to: from + key.length };
		assert(proseLine(doc.text, selected), before);
		assert.equal(doc.references(selected)[0]?.match?.id, "fig-power", before);
	}
	for (const raw of [
		"<CODE>sample</CODE>",
		"<CoDe>sample</codE>",
		"<pre>sample</PRE>",
	]) {
		const doc = new Manuscript(`See ${raw} and ${key}.${chunk}`);
		const span = doc.block(0);
		assert(span);
		assert.equal(doc.references(span)[0]?.match?.id, "fig-power", raw);
	}
});

test("delimiters in one attribute cannot alter the next tag or code example", () => {
	const key = "@fig-power";
	const chunk = "\n\n~~~{r}\n#| label: fig-power\n5\n~~~";
	for (const value of [
		"`",
		"$",
		"<!--",
		"\\begin{align}",
		"x\n\n`",
		"x\n~~~\n`",
	]) {
		const prefix = `See <span title="${value}">A</span> and `;
		for (const code of [false, true]) {
			const before = code ? '`<span title="`.' : `<span title="${value}`;
			const after = code ? 'Closing `">`.' : '">B</span>.';
			const text = `${prefix}${before}\n\n${key}\nTest words\n${after}`;
			const doc = new Manuscript(text + chunk);
			const from = text.indexOf(key);
			const words = text.indexOf("Test words");
			const span = { from: words, to: words + 10 };
			assert.equal(!!proseLine(doc.text, span), code, text);
			assert.equal(
				checkChange(doc.text, span, "New words", true),
				code ? undefined : "UNSAFE_RANGE",
				text,
			);
			const block = doc.block(from);
			assert.equal(!!block, code, text);
			const selection = { from, to: from + key.length };
			for (const target of block ? [block, selection] : [selection]) {
				const refs = doc.references(target);
				assert.equal(refs.length, code ? 1 : 0, text);
				if (code) assert.equal(refs[0]?.match?.id, "fig-power", text);
			}
		}
	}
});

test("current block excludes tag fragments but keeps complete inline tags", () => {
	const table = [
		"--------------------",
		"First    Second",
		"-------  -----------",
		'A        <span title="first',
		'         second">note</span>',
		"",
		"C        D",
		"         wrapped",
		"--------------------",
	].join("\n");
	const split = 'See <span title="x\n\n# Example {#sec-demo}\n\n">A</span>.';
	const whole = 'See <span title="x\nsecond\n">A</span> and @sec-real.';
	const doc = new Manuscript(
		[table, split, whole, "# Real {#sec-real}"].join("\n\n"),
	);
	for (const fragment of [
		"first",
		"second",
		"See",
		"# Example",
		'">A</span>.',
	]) {
		const pos = doc.text.indexOf(fragment);
		assert(pos >= 0);
		assert.equal(doc.block(pos), undefined, fragment);
	}
	const block = doc.block(doc.text.lastIndexOf("second"));
	assert(block);
	assert.equal(doc.text.slice(block.from, block.to), whole);
	assert.equal(doc.references(block)[0]?.match?.id, "sec-real");
});

test("a quoted attribute has no headings, chunk labels or reference destinations", () => {
	for (const sample of [
		"~~~\n# Example {#sec-demo}\n~~~",
		"\n# Example {#sec-demo}\n",
		"~~~{r}\n#| label: sec-demo\n~~~",
		"![caption](image){#sec-demo}",
		": example {#sec-demo}",
		"$$x$$ {#sec-demo}",
	]) {
		const text = `# Real {#sec-real}\n\nSee <span title="x\n${sample}\n">A</span> and @sec-real.\n\nSee @sec-demo.`;
		const doc = new Manuscript(text);
		assert.deepEqual(
			doc.entries.map((e) => e.id),
			["sec-real"],
			sample,
		);
		assert.deepEqual(
			doc.headings.map((e) => e.title),
			["Real"],
			sample,
		);
		const block = doc.block(text.lastIndexOf("@sec-demo"));
		assert(block);
		assert.deepEqual(
			doc.references(block),
			[{ reference: "@sec-demo", match: undefined }],
			sample,
		);
		const from = text.lastIndexOf("@sec-real");
		assert.equal(
			doc.references({ from, to: from + 9 })[0]?.match?.line,
			1,
			sample,
		);
	}
});
