# DESIGN — visual system for the docs and README

This is the committed system for everything Strict Lint publishes as text: `README.md`, the pages under `docs/`, and the brand asset in `assets/`. Declare it before changing content, then hold every page to it. The system follows the Claude Design rules: one system, no decorative gradients, no emoji that the brand does not already use, no filler.

## Type scale

For any HTML rendering of these Markdown files (a docs site, an README preview), use these sizes and no others:

| Role | Size | Weight |
| --- | --- | --- |
| Page title (H1) | 32px | 700 |
| Section (H2) | 24px | 700 |
| Subsection / step (H3) | 19px | 600 |
| Body | 16px | 400 |
| Small (table cells, notes) | 14px | 400 |
| Code and inline code | 14px (15px for multi-line blocks) | 400, monospace |

Rules:

- Body never renders below 16px on screen, 12pt in print; code never below 13px. These are floors, not starting points.
- Heading levels never skip: H1 → H2 → H3. The README stops at H3; every `docs/` page starts at H1.
- Measure stays at 60–80 characters per line for prose. Code blocks stay under 100 columns.
- Headings use `text-wrap: balance`, paragraphs `text-wrap: pretty`, when the renderer allows it.

## Color logic

- Text: near-black `#16181d` on white `#ffffff`; secondary text `#55585f` (contrast ≥ 4.5:1 at body size).
- Code and table surfaces: `#f6f8fa`. Borders: `#d0d7de`, 1px.
- Links keep the renderer's default link color. Do not restyle links for decoration.
- The rainbow gradient — `#ff3b5c → #ff8a3d → #ffd23f → #3ddc97 → #38bdf8 → #8b5cf6 → #ec4899` — exists only inside `assets/rainbow-title.svg`. It is the project's one gradient, and no page, heading, or code block may introduce another.
- Status is never carried by color alone: reports print `FOUND` / `MISSING`, `PASSED` / `FAILED`, `UNAVAILABLE` in uppercase words first; a color or theme class may repeat the signal but never replace it.
- No bespoke dark palette yet. Dark mode inherits the renderer's defaults; contrast holds in both modes.

## Layout rhythm

- Spacing grid: 4 / 8 / 12 / 16 / 24 / 32 / 48 / 64. Use only these values in any HTML rendering.
- One blank line between blocks; a section starts with its heading, never with a spacer element.
- Structure per page: H1 title, one paragraph of what the page owns, then H2 sections. Guides run end result → assumptions → steps → complete example. Reference runs one H2 per group with one H3 entry each. Learn runs one H2 per concept home.
- Tables only for enumerable sets: CLI flags, report fields, exports, gap codes, analyzer matrices, error conditions. Prose carries everything else.
- Every code fence declares its language (`sh`, `js`, `json`, `text`, `yaml`, `ts`).
- No nested cards, no callout boxes with a left accent stripe, no three-column feature grids. A table, a list, or plain prose is the container.

## Accessibility

- `assets/rainbow-title.svg` carries `role="img"` and a `<title>`; the README `<img>` uses `alt="Strict Lint"`. Never drop the alt text.
- Emoji in headings are decorative and sit at the start of the heading, so the heading still reads correctly when the emoji is announced or ignored.
- Lists use plain `-` markers. Emoji, icons, and gradients never carry meaning that the text does not also carry.
- Link text names its destination — for example, [coverage semantics](learn/coverage-semantics.md) — never "click here" or a bare URL.
- Tables include a header row; the first column reads as the key.
- Code examples never rely on color-coded syntax to be understood.
- Hit targets and focus styles are the renderer's; do not remove outlines in any HTML rendering.

## Emoji and gradient usage

The rules that keep the brand intact:

- **The rainbow title is a core asset.** `assets/rainbow-title.svg` (720×130, seven stops, `role="img"`) is the only gradient in the project. Edit its stops by hand only; do not generate a second gradient asset, and do not add gradient backgrounds to any page.
- **README section emoji are intentional brand elements.** An H2 or H3 in `README.md` may carry exactly one emoji, drawn from the set already in use: 🚀 ⚡ 🧭 🧰 🧩 📊 📚 🔌 🥧 🤖. Do not add new emoji to that set.
- **`docs/` pages use plain headings.** No emoji in `docs/` headings, titles, or prose.
- **No emoji bullets anywhere.** Lists are `-` markers. Transcript blocks may contain `•` only when it is literal program output.
- **No new decorative elements:** no gradient orbs, no icon-per-bullet lists, no rounded cards with accent borders, no invented statistics.

## Voice and content rules

- Simple, declarative English: short sentences, one idea each, stated as fact. Selling belongs to the first section of Learn only.
- One home per fact. A fact lives in exactly one page; everywhere else links to it with at most a one-line gloss. Security and trust warnings are the exception: they may be repeated verbatim at the point of use, but the full text is always in the [trust model](learn/trust-model.md).
- No filler: no section, example, or statistic that the reader did not come for. If a section feels empty, fix the layout, not the content.
- Placeholders beat fakes: an unverified output is marked as such rather than invented.
