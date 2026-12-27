## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Start | Click Play or Daily puzzle, or `Tab` to it and `Enter` | Tap Play or Daily puzzle |
| Choose a tile | Point with the mouse, or arrow keys or `W` `A` `S` `D` | Touch it |
| Turn a tile | Click, `Space` or `Enter` | Tap |
| Turn it the other way | Right-click, `Shift`+click or `Shift`+`Space` | Tap three times, which counts as three moves |
| Lock or unlock a tile | Hold the click, middle-click or `X` | Hold |
| Lock mode, where a tap locks | `L` or click Lock | Tap Lock |
| Undo | `Z` or click Undo | Tap Undo |
| Hint | `H` or click Hint | Tap Hint |
| Restart the level | `R` or click Restart | Tap Restart |
| Next level after a clear | `Space`, `Enter` or click Next level | Tap Next level |
| Change level or mode | Click `‹` `›`, Levels, Campaign or Daily | Tap `‹` `›`, Levels, Campaign or Daily |
| How to play | Click Help | Tap Help |
| Close a panel | `Esc` or click its button | Tap its button |
| Sound on or off | `M` or click the sound button | Tap the sound button |

## Tools

Claude Code (Opus 5.5 and Fable 5.2, high effort), Playwright

## Prompt

Make a calm puzzle for the browser about carrying light. Every tile holds a piece of a line and a core is the only source. Turning tiles joins the pieces until the whole board glows. Nothing can be lost and every move can be undone.

- Light flows outward from the core in small pulses. Each newly lit lamp plays a higher note, and the last tile sends a wave across the board.
- Four chapters: a plain board, a board whose edges join the opposite side, a board with two cores whose colours must never touch, and both rules together. If the colours touch, that network goes dark.
- Boards come from a seeded generator, so a level number always gives the same board. Every board can be solved.
- Par is the fewest turns that solve it. Meeting par earns three stars. A hint places and locks one tile but costs the third star.
- Tiles can be locked so the player remembers which ones are right.
- The first level of every chapter is open from the start. The others open one by one.
- A daily puzzle is seeded by the date.
- Teach inside the board: a ring marks the first few tiles to tap, and one line explains each new rule.

Use one canvas and generated sounds, no asset files. Make the board the largest square that fits, with the buttons below it in an upright window and beside it in a wide one. Support touch, mouse and keyboard, and save progress.

## Tips

- **Tiles:** a tile is four bits, one per side, and `rotCW` turns it. `generate` grows a random tree from each core, so there is always a solution.
- **Winning:** a tree has no spare arms, so "every tile is lit" is the whole test, and solutions other than the generated one count too.
- **Two cores:** `generate` gives each core one arm before growing, or one tree can wall the other in. `computePower` marks joined colours as `SHORT`.
- **Old levels:** don't change the seeds in `levelConfig` or the order of random calls in `generate`. Saved stars belong to those boards. Add new kinds after the existing `CHAPTERS`.
- **Window:** `layout` sizes the board, but drawing always uses a square of `S` units. Watch the board's box as well as the window, because the tip line changes its height.
- **Saves:** players keep theirs after an update. If you change the fields, raise `SAVE_VERSION` and teach `readSave` the old shape. Wait for the save to load before showing Play.
- **Dropped:** strictly ordered levels, which hid the second chapter behind fifteen boards, and an automatic demo mode.
- **To try next:** tiles that turn together, lamps that need a colour, and a way to share a daily result.
