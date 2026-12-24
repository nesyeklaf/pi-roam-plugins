// Every component: when to use it, what its fields don't say by themselves, and an example. The agents' guide tool
// answers from it (`guide.ts`, with the fields from the renderer's own schema), and the gallery draws the examples.
// Condensed into English from the original's skill (`original/SKILL.md`).

/** A component as the guide explains it. */
export type ComponentNotes = {
	/** What it is for, in a line. */
	readonly use: string;
	/** What its fields leave open. */
	readonly notes?: string;
	/** The items of an example. */
	readonly example: readonly Readonly<Record<string, unknown>>[];
};

const SQUARE =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120"><rect width="220" height="120" rx="10" fill="#534ab7"/><circle cx="60" cy="60" r="32" fill="#7f74f2"/><text x="110" y="66" fill="#fff" font-family="sans-serif" font-size="16">An SVG picture</text></svg>';

/** The components by family, in the order the guide lists them. */
export const COMPONENTS: Readonly<Record<string, Readonly<Record<string, ComponentNotes>>>> = {
	Layout: {
		text: {
			use: "a paragraph or a heading",
			notes: "`content` takes inline Markdown (`code`, **bold**, ==mark==, [link](https://…), $math$) and \\n for a new line. `size: display` at most once.",
			example: [
				{ type: "text", size: "h2", content: "Release checklist" },
				{
					type: "text",
					content: "Everything below is **done** except the `changelog`. The mean is $\\bar{x} = 4.2$.",
				},
				{ type: "text", size: "muted", content: "Checked this morning" },
			],
		},
		row: {
			use: "items side by side",
			example: [
				{
					type: "row",
					wrap: true,
					items: [
						{ type: "badge", label: "stable", tone: "success" },
						{ type: "badge", label: "v2.4", tone: "accent" },
					],
				},
			],
		},
		col: {
			use: "items stacked, inside a row",
			notes: "`width` is its share of the row in percent (1 to 100).",
			example: [
				{
					type: "row",
					items: [
						{ type: "col", width: 40, gap: 6, items: [{ type: "text", content: "Left column, 40%" }] },
						{ type: "col", gap: 6, items: [{ type: "text", content: "Right column" }] },
					],
				},
			],
		},
		grid: {
			use: "items in columns, which stack on a narrow screen",
			notes: 'Any child may carry `"span": 2` to take two columns: one wide card beside a narrow one reads better than equal boxes.',
			example: [
				{
					type: "grid",
					cols: 3,
					items: [
						{ type: "card", span: 2, title: "Wide", items: [{ type: "text", content: "Takes two columns." }] },
						{ type: "card", title: "Narrow", items: [{ type: "text", content: "Takes one." }] },
					],
				},
			],
		},
		card: {
			use: "a border around things that belong together",
			notes: "Only where a border helps: side by side in a grid, around a table or a chart, or a shared risk color (`tone`). Never around plain text or a lone list. `flat` inside a figure.",
			example: [
				{
					type: "card",
					tone: "warning",
					eyebrow: "Before you deploy",
					title: "Three risks",
					items: [
						{ type: "list", items: ["The migration locks the table", "No rollback for the queue", "Friday"] },
					],
				},
			],
		},
		carousel: {
			use: "cards to swipe through",
			example: [
				{
					type: "carousel",
					title: "Options",
					itemWidth: 220,
					items: ["Small", "Medium", "Large", "Huge"].map((title) => ({
						type: "card",
						title,
						items: [{ type: "text", content: `The ${title.toLowerCase()} plan.` }],
					})),
				},
			],
		},
		divider: {
			use: "a line between sections, with a name when it starts a chapter",
			example: [{ type: "divider", label: "Details" }],
		},
		spacer: { use: "empty space", example: [{ type: "spacer" }] },
		arrow: {
			use: "a thin arrow between two parts of a figure",
			example: [
				{
					type: "row",
					justify: "center",
					items: [
						{ type: "badge", label: "input" },
						{ type: "arrow", dir: "right", length: 40, label: "parse" },
						{ type: "badge", label: "tree", tone: "accent" },
					],
				},
			],
		},
		hero: {
			use: "the opening of a report: one big number with its title",
			notes: "At most one, and first.",
			example: [
				{
					type: "hero",
					title: "A quiet month",
					subtitle: "No incident since the switch to the new cluster",
					value: "99.96%",
					label: "Uptime, 30 days",
					delta: "+0.02%",
					spark: [99.8, 99.85, 99.9, 99.88, 99.94, 99.96],
					tone: "accent",
				},
			],
		},
	},
	Display: {
		stat: {
			use: "a key figure",
			notes: "`delta` starting with + is green, with - red. `size: hero` at most once.",
			example: [
				{
					type: "grid",
					cols: 2,
					items: [
						{ type: "stat", label: "Requests", value: "1.2M", delta: "+12.4%", spark: [3, 5, 4, 8, 6, 9] },
						{ type: "stat", label: "Errors", value: "0.12%", delta: "-3%" },
					],
				},
			],
		},
		badge: { use: "a short state", example: [{ type: "badge", label: "Passing", tone: "success", icon: "✓" }] },
		progress: {
			use: "how far something is",
			notes: "`value` from 0 to 100; `target` marks a goal on the track; `variant: ring` draws a ring.",
			example: [
				{ type: "progress", label: "Disk", value: 72, target: 80, valueLabel: "72%" },
				{ type: "progress", variant: "ring", label: "Tests", value: 91, valueLabel: "91%" },
			],
		},
		list: {
			use: "points, each a line or a title with a description",
			notes: "`filter: <input id>` narrows it as the reader types.",
			example: [
				{ type: "list", items: [{ title: "Backups", desc: "Every night at 02:00" }, "Logs kept for 30 days"] },
			],
		},
		table: {
			use: "a comparison, results, rows to sort and search",
			notes:
				'A press on a heading sorts. `types` per column: text, num, delta, bar (0 to 100), ring, spark ("3,5,4"), badge, index, group. ' +
				"`filter: <input id>` (with `filterColumn`), `sortField: <select id>`, `total: true` adds sums, `export: true` offers copies, " +
				"`wrap: true` for columns holding sentences, `details`: per row, the items its expanded row shows, or null.",
			example: [
				{ type: "input", id: "services", label: "Find a service", placeholder: "name or state" },
				{
					type: "table",
					filter: "services",
					columns: ["Service", "P95 (ms)", "Change", "Load", "State"],
					types: ["text", "num", "delta", "bar", "badge"],
					rows: [
						["Gateway", 128, "-4.1%", 40, "ok"],
						["Search", 190, "+2.3%", 71, "watch"],
						["Billing", 250, "+9.8%", 88, "high"],
					],
					details: [
						null,
						[{ type: "keyvalue", pairs: [{ key: "Owner", value: "Platform" }] }],
						[{ type: "text", content: "Slow since the index was rebuilt." }],
					],
				},
			],
		},
		keyvalue: {
			use: "facts by name",
			example: [
				{
					type: "keyvalue",
					pairs: [
						{ key: "Region", value: "ap-southeast-1" },
						{ key: "Version", value: "2.4.1" },
					],
				},
			],
		},
		avatar: { use: "a person's initials", example: [{ type: "avatar", name: "Ada Lovelace", color: "#3d9e8f" }] },
		image: {
			use: "a picture",
			notes: "Pictures don't load into the conversation: an address shows as a link, a path of the session's files as a link opening the file beside it. To show a picture you can draw, use `svg`.",
			example: [{ type: "image", src: "https://example.com/plan.png", alt: "Floor plan", caption: "As built" }],
		},
		"image-group": {
			use: "several pictures (see `image`: they show as tiles, not loaded)",
			example: [
				{ type: "image-group", title: "Screens", items: [{ src: "https://example.com/a.png", alt: "Home" }] },
			],
		},
		compare: {
			use: "two pictures against each other (see `image`)",
			example: [
				{
					type: "compare",
					before: { src: "https://example.com/before.png", label: "Before" },
					after: { src: "https://example.com/after.png", label: "After" },
				},
			],
		},
		audio: {
			use: "a sound (see `image`: a link)",
			example: [{ type: "audio", src: "https://example.com/take.mp3", alt: "Take 3" }],
		},
		video: {
			use: "a video (see `image`: a link)",
			example: [{ type: "video", src: "https://example.com/demo.mp4", alt: "Demo" }],
		},
		timeline: {
			use: "events with their times",
			example: [
				{
					type: "timeline",
					items: [
						{ time: "09:12", title: "Alert", desc: "P95 over 400 ms" },
						{ time: "09:20", title: "Rolled back" },
					],
				},
			],
		},
		"file-tree": {
			use: "folders and files",
			example: [
				{
					type: "file-tree",
					items: [
						{ name: "src", type: "dir", children: [{ name: "index.ts", type: "file" }] },
						{ name: "README.md", type: "file" },
					],
				},
			],
		},
		breadcrumb: {
			use: "where something is",
			example: [{ type: "breadcrumb", items: ["Docs", "Guides", "Install"] }],
		},
		diff: {
			use: "a change to a file",
			notes: "The whole old and new text; `oldText: null` for a new file. Only the changed lines show.",
			example: [
				{
					type: "diff",
					diffs: [
						{
							path: "src/retry.ts",
							oldText: "export const tries = 1;\nexport const wait = 100;",
							newText: "export const tries = 3;\nexport const wait = 100;",
						},
					],
				},
			],
		},
		json: {
			use: "data as a folding tree",
			example: [{ type: "json", value: { ok: true, retries: 3, tags: ["a", "b"] } }],
		},
		code: {
			use: "code or a command to copy",
			notes: "Something to run goes in one block that works when pasted whole.",
			example: [{ type: "code", lang: "ts", code: "export const answer: number = 42;" }],
		},
		callout: {
			use: "the one conclusion or warning",
			notes: "Its text is `content`, not `text` or `body`.",
			example: [{ type: "callout", tone: "success", title: "Safe to merge", content: "All 412 tests pass." }],
		},
		steps: {
			use: "a procedure or phases, with where it stands (`current`, from 0)",
			example: [
				{
					type: "steps",
					current: 1,
					steps: [{ title: "Build" }, { title: "Test", desc: "Running" }, { title: "Ship" }],
				},
			],
		},
		icon: {
			use: "a glyph, such as a stage's mark (`tile: true` puts it on a tinted plate)",
			notes:
				"Names: Check CheckCircle Info InfoCircle Warning Error X Plus Minus Circle ArrowDown ArrowUp ArrowRight ArrowLeft Function " +
				"Operator Atom Nodes Connect Share Branch Grid Stack Cube Storage Chart Trending Pulse Speed Timer Clock Code Terminal File " +
				"FileCode Folder Link Paperclip Lightbulb Book BookOpen Flask Lab Brain Robot Sparkles ShieldCheck Lock Globe Search Settings Bolt Compass.",
			example: [
				{
					type: "row",
					items: [
						{ type: "icon", name: "Lightbulb", tone: "warning", tile: true, label: "Idea" },
						{ type: "icon", name: "CheckCircle", tone: "success", size: 24 },
					],
				},
			],
		},
		blocks: {
			use: "a figure of cells in rows: parts of a whole, rounds, lanes, bits",
			notes: "Prefer it to drawing an svg. `columns` fixes the number of cells; a cell may be `{ text, tone, sub }`; a row's `variant: outline` is a matrix, `plain` a string of digits. `caption` says what a cell stands for.",
			example: [
				{
					type: "blocks",
					title: "Merging pairs",
					rows: [
						{ label: "Start", cells: ["0", "1", "2", "3"], color: "#64748b" },
						{ label: "Round 1", cells: ["01", "23"], color: "#4a7fb5" },
						{ label: "Round 2", cells: ["0123"], color: "#1f6f7a" },
					],
					caption: "Each cell is a sorted run.",
				},
			],
		},
	},
	Charts: {
		chart: {
			use: "a quick comparison of up to about 8 points: bars, a line or a donut",
			notes: "`data: [{ label, value }]`, or `series: [{ label, data: [{ label, value }] }]` (objects, never bare numbers) for grouped bars and lines. `horizontal` for long labels, `stacked` for composition.",
			example: [
				{
					type: "chart",
					kind: "bars",
					series: [
						{
							label: "2025",
							data: [
								{ label: "Q1", value: 30 },
								{ label: "Q2", value: 45 },
								{ label: "Q3", value: 38 },
							],
						},
						{
							label: "2026",
							data: [
								{ label: "Q1", value: 42 },
								{ label: "Q2", value: 51 },
								{ label: "Q3", value: 57 },
							],
						},
					],
				},
				{
					type: "chart",
					kind: "donut",
					data: [
						{ label: "Rent", value: 45 },
						{ label: "Food", value: 25 },
						{ label: "Rest", value: 30 },
					],
				},
			],
		},
		echart: {
			use: "a richer chart: many points, zooming, or a kind `chart` lacks",
			notes: "`preset` with the same `data`/`series` as chart. radar: one shape per series; sankey and graph: `links: [{ from, to, value }]`; heatmap: series are the rows; bigline: long series with zoom; wordCloud: value is the weight. Or `option`: a plain ECharts option (no functions). Loads its engine on first use.",
			example: [
				{
					type: "echart",
					preset: "area",
					height: 240,
					data: [12, 18, 15, 24, 28, 26, 33].map((value, day) => ({ label: `Day ${day + 1}`, value })),
				},
				{
					type: "echart",
					preset: "sankey",
					height: 240,
					links: [
						{ from: "Visits", to: "Sign-ups", value: 40 },
						{ from: "Visits", to: "Left", value: 60 },
						{ from: "Sign-ups", to: "Paid", value: 12 },
					],
				},
			],
		},
		plot: {
			use: "mathematical functions of x, with sliders for their parameters",
			notes: "`expr` knows + - * / ^, sin cos tan sqrt exp log ln abs min max pow, pi, e. Any other letter is a parameter: give it in `params` with min and max; `animateTo` adds a play button. Set `xMin` and `xMax`.",
			example: [
				{
					type: "plot",
					title: "A wave",
					xMin: -6.28,
					xMax: 6.28,
					series: [
						{
							expr: "a*sin(b*x)",
							label: "a·sin(bx)",
							params: [
								{ name: "a", value: 1, min: 0.2, max: 2 },
								{ name: "b", value: 1, min: 0.5, max: 3 },
							],
						},
					],
				},
			],
		},
		map: {
			use: "places to compare or choose between, on a blank coordinate map",
			notes: "No street map and no directions: positions and lines you give, `[longitude, latitude]`. Never invent the coordinates of a real place. With `id`, a sibling `submit` drafts the chosen place’s label.",
			example: [
				{
					type: "map",
					id: "stop",
					title: "Where to stop",
					height: 260,
					locations: [
						{ id: "museum", label: "Museum", coordinates: [12.49, 41.89], description: "Open until 18:00" },
						{ id: "garden", label: "Garden", coordinates: [12.51, 41.9] },
					],
					routes: [
						{
							id: "walk",
							label: "A rough line, not a route",
							coordinates: [
								[12.49, 41.89],
								[12.5, 41.895],
								[12.51, 41.9],
							],
						},
					],
				},
			],
		},
	},
	Interaction: {
		button: {
			use: "a proposed reply the reader can edit",
			notes: "Needs `action` (without one it is disabled). A press adds the visible label to an editable draft.",
			example: [
				{
					type: "row",
					items: [
						{ type: "button", label: "Approve", tone: "primary", action: "approve" },
						{ type: "button", label: "Reject", tone: "ghost", action: "reject" },
					],
				},
			],
		},
		choices: {
			use: "options the reader decides between",
			notes: "Give each option its cost in `hint`; mark at most one `recommended`; keep an impossible one with `disabled` and `reason`. To offer a draft, give both `submit` (the button's label) and `action`. `mode: multi` with `max`. At most 8. As an exam question: `group`, `answer` and `explanation`, graded by one sibling `submit`.",
			example: [
				{
					type: "choices",
					prompt: "Which way should we migrate?",
					items: [
						{ label: "In place", hint: "20 minutes of downtime", recommended: true },
						{ label: "Blue and green", hint: "No downtime, twice the cost for a week" },
						{ label: "Later", hint: "Free", disabled: true, reason: "The certificate ends on Friday" },
					],
					submit: "Use this one",
					action: "choose_migration",
				},
			],
		},
		input: {
			use: "a line of text, a number, an address or a color",
			notes: "With `id` its value is kept, joins a `submit`, and can filter a table or feed `computed`. Never ask for passwords, keys or codes.",
			example: [{ type: "input", id: "email", label: "Email", inputType: "email", placeholder: "you@example.com" }],
		},
		textarea: { use: "a few lines of text", example: [{ type: "textarea", id: "notes", label: "Notes", rows: 3 }] },
		editor: {
			use: "a draft to edit and copy",
			example: [{ type: "editor", id: "draft", label: "Reply", value: "Hello Ann,\n\n", rows: 5 }],
		},
		select: {
			use: "one of many options",
			example: [{ type: "select", id: "env", label: "Environment", options: ["dev", "staging", "production"] }],
		},
		"segmented-control": {
			use: "one of a few options, all in sight",
			example: [{ type: "segmented-control", id: "view", label: "View", options: ["Week", "Month"], value: "Week" }],
		},
		"date-picker": {
			use: "a day, or a range of days",
			notes: "Dates as YYYY-MM-DD; a range as start/end.",
			example: [
				{ type: "date-picker", id: "dates", label: "Travel dates", mode: "range", value: "2026-10-12/2026-10-18" },
			],
		},
		slider: {
			use: "a number in a range",
			example: [{ type: "slider", id: "budget", label: "Budget", min: 0, max: 1000, step: 50, value: 400 }],
		},
		checkbox: {
			use: "options that can all be ticked",
			notes: "Checkboxes sharing a `group` are one answer of a sibling `submit`: a list of the ticked labels.",
			example: [
				{ type: "checkbox", group: "extras", label: "Breakfast", checked: true },
				{ type: "checkbox", group: "extras", label: "Late checkout" },
			],
		},
		switch: { use: "something on or off", example: [{ type: "switch", label: "Notify me", checked: true }] },
		radio: {
			use: "one of a few options (older: prefer `choices`)",
			example: [{ type: "radio", group: "size", label: "Size", options: ["S", "M", "L"] }],
		},
		submit: {
			use: "one button drafting a reply with the filled-in values",
			notes: "`groups` names what must be answered first (field ids and groups). Give it an `action` and every input a visible label. The person reviews and sends the draft.",
			example: [
				{ type: "input", id: "guest", label: "Name" },
				{ type: "slider", id: "nights", label: "Nights", min: 1, max: 14, value: 3 },
				{ type: "submit", label: "Book", action: "book", groups: ["guest"] },
			],
		},
		tabs: {
			use: "alternatives, one at a time",
			example: [
				{
					type: "tabs",
					tabs: [
						{ label: "npm", items: [{ type: "code", lang: "bash", code: "npm install pele" }] },
						{ label: "pnpm", items: [{ type: "code", lang: "bash", code: "pnpm add pele" }] },
					],
				},
			],
		},
		accordion: {
			use: "sections that open on a press",
			example: [
				{
					type: "accordion",
					items: [{ title: "Why so slow?", items: [{ type: "text", content: "A missing index." }] }],
				},
			],
		},
		popover: {
			use: "a word explained on a press",
			example: [{ type: "popover", label: "What is P95?", content: "95 of 100 requests are faster than this." }],
		},
		copy: { use: "text to copy", example: [{ type: "copy", label: "Copy the address", text: "10 Downing Street" }] },
		link: { use: "a link out", example: [{ type: "link", label: "Pi Roam", href: "https://pi.dev" }] },
	},
	Figures: {
		mermaid: {
			use: "a diagram laid out for you: flowchart, sequence, state, gantt, er, class",
			notes: "Start with the kind (`graph TD`, `sequenceDiagram`). Quote labels holding brackets. Write \\n for a line in the JSON.",
			example: [
				{
					type: "mermaid",
					code: "graph LR\nA[Request] --> B{Cached?}\nB -->|yes| C[Answer]\nB -->|no| D[Fetch] --> C",
				},
			],
		},
		diagram: {
			use: "an editorial figure of up to 9 nodes the reader can press: architecture, process, quadrant, layers, …",
			notes: "architecture, it-state, high-level, process, medallion, data-flow and dp-integration take x, y, w, h (a 4px grid); the other kinds lay themselves out. Labels at most 14 characters. Node `type`: focal (at most 2), backend, store, external, input, optional, security.",
			example: [
				{
					type: "diagram",
					kind: "architecture",
					title: "One request",
					nodes: [
						{ id: "app", label: "App", type: "external", x: 20, y: 40, w: 100, h: 44 },
						{
							id: "api",
							label: "API",
							type: "focal",
							x: 180,
							y: 40,
							w: 100,
							h: 44,
							description: "Checks and routes",
						},
						{ id: "db", label: "Postgres", type: "store", x: 340, y: 40, w: 112, h: 44 },
					],
					edges: [
						{ from: "app", to: "api", label: "HTTPS" },
						{ from: "api", to: "db" },
					],
				},
			],
		},
		svg: {
			use: "a picture you draw",
			notes: "A whole SVG document with xmlns and a viewBox, at most 12,000 characters; no scripts or outside files.",
			example: [{ type: "svg", title: "A badge", height: 140, code: SQUARE }],
		},
		scene3d: {
			use: "a small scene in space, to turn around",
			notes: "Only where the content is about shape or space. 1 to 5 meshes.",
			example: [
				{
					type: "scene3d",
					title: "Solids",
					meshes: [
						{ shape: "box", color: "#4f8ef7", position: [-1.4, 0, 0], rotation: [0.5, 0.8, 0] },
						{ shape: "sphere", color: "#3ecf8e", position: [0, 0, 0] },
						{ shape: "cone", color: "#e0a458", position: [1.4, 0, 0] },
					],
				},
			],
		},
		quiz: {
			use: "one question to try, answered on the spot",
			notes: "Without an `action`, grade locally. With an `action`, draft the selected answer without grading or locking it.",
			example: [
				{
					type: "quiz",
					id: "q1",
					question: "What is 2 + 2?",
					options: [
						{ label: "3", feedback: "One more" },
						{ label: "4", correct: true },
					],
					explanation: "Two and two make four.",
				},
			],
		},
		"entity-card": {
			use: "a person, a place or a product with its facts",
			example: [
				{
					type: "entity-card",
					name: "Ada Lovelace",
					description: "Mathematician",
					metadata: [{ label: "Field", value: "Computing" }],
					href: "https://en.wikipedia.org/wiki/Ada_Lovelace",
					sourceLabel: "Wikipedia",
					actions: [{ label: "More about her", action: "more_ada" }],
				},
			],
		},
		"x-post": {
			use: "a draft post or thread for X, as it will look, with each post's count",
			notes: "The draft word for word: no Markdown, \\n for line breaks. One entry of `posts` per post; `limit` for longer posts.",
			example: [
				{
					type: "x-post",
					author: { name: "Alex Example", handle: "alex" },
					timestamp: "Draft",
					posts: [
						{ text: "We made our build 4 times faster.\n\nHere is how, in two posts. https://example.com/build" },
						{ text: "It was the cache. It is always the cache." },
					],
				},
			],
		},
		"linkedin-post": {
			use: "a draft post for LinkedIn, folded where the feed folds it (an estimate)",
			notes: "The draft word for word, no Markdown.",
			example: [
				{
					type: "linkedin-post",
					author: { name: "Alex Example", headline: "Product designer" },
					text: "I deleted half of our onboarding.\n\nSign-ups went up.\n\nWe had been asking people to read before they could try. Now they try first, and the help comes where they get stuck. It took a week to build and a year to dare.",
				},
			],
		},
	},
};
