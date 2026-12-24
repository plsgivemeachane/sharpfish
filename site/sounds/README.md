# Chess sound effects

These samples are the Chess.com default sound pack. The maintainer downloaded
them from `images.chesscomfiles.com/chess-themes/sounds/_MP3_/default/` and
added them to the site at the maintainer's request. They are **not** covered
by this repository's GPL license or by a Creative Commons license. Chess.com
retains its rights to them. Replace them before redistributing the site if
permission to use them is unclear. `scripts/export-sounds.py` still rebuilds
the previous CC0 Kenney Casino Audio set, recorded in `License.txt`.

| Local file | Chess.com file | Use |
| --- | --- | --- |
| move.mp3 | move-self.mp3 | Your move, and replay/backward steps |
| move-opponent.mp3 | move-opponent.mp3 | The opponent's (bot or friend's) ordinary move |
| capture.mp3 | capture.mp3 | Capture, including en passant |
| castle.mp3 | castle.mp3 | Castling |
| promotion.mp3 | promote.mp3 | Promotion |
| check.mp3 | move-check.mp3 | Check |
| premove.mp3 | premove.mp3 | A premove is queued |
| start.mp3 | game-start.mp3 | Explicit new game |
| end.mp3 | game-end.mp3 | Draw, resignation, time out or other ending |

Checkmate layers `check.mp3` and `end.mp3`. The pack's `notify`, `illegal`, and
`tenseconds` sounds are not included.

`sound.js` plays one cue per completed move. Priority runs ending, check,
promotion, castle, capture, then ordinary move. A replay jump sounds once
rather than for every skipped move. Sound is on by default. It unlocks on a
user gesture and mutes through the shared `sharpfish-sound` local preference.
Failed downloads or blocked audio do not affect gameplay. Late sounds are
discarded.
