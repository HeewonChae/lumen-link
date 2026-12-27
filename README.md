# Lumen Link

A light-routing puzzle for the browser. Every tile holds a piece of a line; turn the tiles until the light of the core reaches every lamp and the whole board glows. Boards are built from the level number, so the campaign runs to level 99,999: plain boards first, then boards whose edges wrap around, then boards with two cores whose colours must never touch. A new daily puzzle appears each day. Playable by touch, mouse or keyboard, upright or sideways.

## How to play

- Tap or click a tile to turn it a quarter turn. The board is clear when every tile is lit.
- Hold a tile to lock it, or switch on **Lock** and tap. Locked tiles do not turn.
- **Undo** takes back a move. **Hint** (three per level) places one tile for you and caps the level at two stars.
- Stars: three for finishing within par, two within one and a half times par, one otherwise.
- **Wrap** boards (dashed border): light that leaves one edge comes back in on the opposite edge.
- **Twin** boards: two cores, cyan and pink. If the two colours join, that is a short circuit and both go dark.
- Mouse: right click or Shift+click turns the other way, middle click locks.
- Keyboard: arrows or WASD move, Space turns (Shift+Space the other way), `X` locks, `Z` undo, `H` hint, `L` lock mode, `R` restart, `M` sound, Enter goes to the next level.

On Forkomos, stars, best moves and times are saved to the player's account with the site's save script, so they follow the player to another browser or device. Opened anywhere else, they are kept in the browser's `localStorage`. The sound setting is always kept in the browser's `localStorage`.

## Run it locally

Open `game/index.html` in a browser, or serve the folder:

```
cd game
python3 -m http.server 8000 --bind 127.0.0.1
```

## Files

| Path | What it is |
|---|---|
| `game/` | The game: `index.html`, `style.css`, `game.js`. One canvas, sound made with Web Audio, no build step. The only file from outside this folder is the Forkomos save script, which the site serves |
| `media/cover.png` | The cover image, 1280×720 |
| `media/gameplay.mp4` | A 10-second preview video, 1280×720 |
| `RECIPE.md` | How the game was made |

## Forkomos

This game is made for [Forkomos](http://heeon-macbookair.tail19d071.ts.net:3100/), a place to publish browser games made with AI tools, play them, and fork them. It follows the layout of the [Forkomos starter template](https://github.com/HeewonChae/forkomos-starter), and the [creator docs](http://heeon-macbookair.tail19d071.ts.net:3100/docs) explain how to publish your own.

## License

The code is released under the GPL-3.0 license (see `LICENSE`).

### Additional permission for the Forkomos scripts

As a special exception to this game's license (for GPL-3.0 and AGPL-3.0, an additional permission under section 7), the copyright holders of this game give you permission to combine it with the Forkomos scripts (sdk/v1.js, sdk/v1-rooms.js and newer versions of them) and to share the combined game, without putting the scripts under this game's license or providing their source code. The scripts have their own terms. This game's license still applies to everything else. If you change the game, you may extend this exception to your version, but you don't have to.
