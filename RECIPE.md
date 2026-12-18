## Tools

Claude Code with Claude Opus 5.5 built the first two versions; Claude Code with Claude Fable 5.2 added the twin-core boards, the chapters, the window-filling layout and keyboard play. Headless Chrome driven by Playwright was used to play-test it and to render the cover.

## Concept

A calm puzzle about carrying light. Every tile holds a piece of a line, the core in the middle is the only source, and turning tiles joins the pieces until the light has reached every lamp and the whole board glows. There is no timer pressure and nothing can be lost: a move is one tap, and any move can be taken back.

The feeling it goes for is a dark board coming alive. Light visibly flows outward from the core in small pulses, each newly lit lamp rings one note higher than the last, and the final tile sets off a wave across the board. The player should be able to tell how close they are by looking and listening, without reading a number.

## Ideas

The puzzle is the old "rotate the pipes" idea with light instead of water. What makes this version its own is how the rule is bent twice. On a wrap board the edges are joined to the opposite side, so the tidy trick of solving the border first stops working. On a twin board there are two cores, cyan and pink, and the two colours must never join: if they do, that whole network short-circuits and goes dark. The second rule turned out to be the better one, because it makes a wrong move visible and loud instead of quietly leaving a tile unlit.

Things that were tried or decided along the way:

- Boards come from a seeded random generator, not from hand-made levels. The level number is the seed, so everyone gets the same board and the campaign can run to level 99,999.
- Par is the fewest turns that solve the scramble. Three stars for meeting it keeps the goal honest: there is no need to rush, only to avoid turning tiles you did not have to.
- A hint places one tile and locks it, at the price of the third star. It fixes one tile and not the whole board, so there is still a puzzle left afterwards.
- Locking tiles was added for the large boards, where the hard part is remembering which tiles you already trust.
- The first version unlocked levels strictly in order, which put the wrap boards fifteen levels away. Now the first level of each chapter is open from the start, and the rest of a chapter opens one level at a time.
- An automatic demo mode and a script that recorded a trailer from it used to live in the repository. They were removed: they were tooling, not game.
- The first level teaches inside the board instead of on a lesson screen: a ring marks a tile to tap for the first three moves, and one line of text above the board names each new rule the first time it appears.

What could come next: tiles that turn together, lamps that need a named colour, and a way to share a daily result.

## Game flow

The game opens on a title screen with Play, the daily puzzle and a short "How to play". The first level is a 4×4 board; for the first three moves a ring marks a tile worth turning. Tapping a tile turns it a quarter turn, holding it locks it. The stats above the board count lit lamps, moves against par, and time from the first move.

When every tile is lit, the clear screen shows one to three stars, the moves and time, and whether it was a new best. From there the player retries for a better score or goes on.

The campaign has four chapters. Classic (levels 1 to 15) grows from 4×4 to 8×8, one size every three levels. Wrap (16 to 27) starts again at 5×5 with joined edges. Twin cores (28 to 39) starts at 5×5 with two cores. Twin wrap (from 40 to 99,999) combines both, staying at 8×8 once it gets there. The daily puzzle is a 6×6 wrap board seeded by the date, with its own best score.

## Implementation tips

- **A tile is four bits.** North, east, south and west are bits 1, 2, 4 and 8, so turning a tile clockwise is a one-step bit rotation (`rotCW`). Everything else reads these masks.
- **Boards are spanning trees.** `generate()` grows a random tree from the core until it covers the board, so there is always a solution and no loops. Twin boards grow two trees at once from two cores. Each core is given one arm before the random growth starts; without that, one tree can wall in the other core and leave it with no arms at all.
- **Why "all lit" is enough.** The tiles of a tree have exactly as many arms as the tree needs, so if every tile is lit, every arm is in use and nothing dangles. On a twin board the same count means two separate trees: there are not enough arms to light everything and also join the colours. That is why the win test is only `powered.every(Boolean)`, and why other solutions than the generated one are accepted.
- **Light is a breadth-first search.** `computePower()` runs from each core and records who lights each tile (`owner`), how far it is, and which arm leads back. If the first core's search reaches the second core, its whole network is marked `SHORT` and counts as dark. The arm that leads back is what lets the pulses flow outward.
- **Do not change the seeds of old levels.** `levelConfig()` gives levels below 28 the same size and seed they have always had, and the order of random calls in `generate()` for single-core boards is unchanged, so saved stars still belong to the same boards. New kinds of board should go after the existing ones.
- **Filling the window.** The page is a fixed, non-scrolling layout: a column when the window is upright, and the board beside a side column when it is wider than tall (`min-aspect-ratio` in `style.css`). `layout()` makes the board the largest square that fits and resizes the canvas to real pixels, while drawing always uses a 560-unit square. A `ResizeObserver` is needed as well as `resize`, because the board's room also changes when the tip line appears.
- **Tap, hold and click share one path.** A press starts a timer; release before 450 ms turns the tile, the timer firing locks it. The canvas has `touch-action: none` so a hold does not scroll or zoom the page.
- **Sound.** Every sound is an oscillator made in `beep()`. The audio context is created by the first sound, which can only follow a tap, click or key press, so browsers do not block it. Lamp notes come from a five-note scale indexed by how many lamps are lit.
- **Saving.** The save is `{ v, unlocked, last, stars, best, daily }`: stars and best scores by level number (times to a tenth of a second), today's daily result, and the last level played. Earlier days' daily results are dropped because nothing reads them, so the save stays small. `index.html` loads the Forkomos save script with a plain tag before `game.js`; on the site it keeps the save on the player's account, and anywhere else it uses `localStorage`. The start screen says "Loading your progress…" and shows no buttons until `forkomos.load()` answers, with no timeout, because starting over while it waits would replace the save. Until then the game behind it is `inert`, so Tab cannot reach its buttons, and Esc does not close the sheet. Afterwards Play gets the focus only when the game is the top page: inside a frame such as the site's player, `focus()` without a tap or key press is refused with a console error. The game calls `forkomos.save()` when a level or the daily puzzle is cleared and when the player moves to another level. A save that is not kept only logs a warning. If the script does not load, the game keeps its own `localStorage` save under `SAVE_KEY`, wrapped in `try/catch` so it still runs where storage is blocked. `readSave()` checks every field because players can edit their saves: level numbers outside 1 to `MAX_LEVEL` (99,999, the last level, so an edited save cannot bring in any level number), stars outside 1 to 3, a level written another way (`"01"`) and unknown fields are dropped. A new deploy keeps players' saves, so if you change the fields, raise `SAVE_VERSION` and teach `readSave()` to read the older shape. The sound setting has its own `localStorage` key.
