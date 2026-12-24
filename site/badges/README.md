# Move grade badge images

An original family of thirty-six metallic "coin" badges, used by live play, PGN/history review and the board overlays. Each grade has a scalable SVG original and a transparent 256 × 256 PNG with the same basename. `preview.png` is the contact sheet (all thirty-six at 112 px, plus 48/32/24 px strips on dark, light and board-square backgrounds). `sprite.png` is a transparent horizontal strip of thirty-six 64 × 64 cells; `manifest.json` records each cell's key, label, face colour, symbol and coordinates.

## Core eleven grades

| Grade | Key | Coin | Symbol |
| --- | --- | --- | --- |
| Brilliant | `brilliant` | Violet, soft aura | Four-point sparkle in a laurel, crown on the rim, gem below |
| Great | `great` | Teal-emerald | Double up chevron |
| Best | `best` | Green | Faceted five-point star |
| Excellent | `excellent` | Yellow-green | Thumbs up |
| Good | `good` | Sage | Check |
| OK | `ok` | Silver-slate | Diamond on a dash |
| Inaccuracy | `inaccuracy` | Gold | Single down chevron |
| Mistake | `mistake` | Orange | Double down chevron |
| Blunder | `blunder` | Red | Impact burst with debris |
| Disaster | `disaster` | Crimson | Skull |
| Catastrophe | `catastrophe` | Oxblood, ember aura | Shattered crown |

## Grading v2 special & tactical badges (25)

| Grade | Key | Coin | Symbol |
| --- | --- | --- | --- |
| Galaxy Brain | `galaxy_brain` | Iridescent violet-cyan, aura | Crowned cosmic 8-point nova |
| Oracle | `oracle` | Deep sapphire-indigo | Faceted all-seeing prism eye |
| Quiet Genius | `quiet_genius` | Cool teal-slate | Crescent and silent wave diamond |
| Lifeline | `lifeline` | Bright emerald-cyan | Pulse shield |
| Zwischenzug | `zwischenzug` | Electric teal-blue | Sidestep lightning arrow |
| Underpromotion | `underpromotion` | Royal cyan-gold | Knight silhouette with upward star |
| Desperado | `desperado` | Fiery amber-teal | Snapping saber and spark |
| Flex | `flex` | Vivid magenta-gold | Gleaming crown with double-star flourish |
| Book | `book` | Warm bronze-brown | Open book |
| Forced | `forced` | Cool steel-blue | Bold right arrow |
| Tricky | `tricky` | Sly amber-indigo | Hooked feint arrow and glint |
| Blorn | `blorn` | Split violet/crimson, dual aura | Half sparkle + half-crown, half burst, jagged diagonal crack |
| Double Blorn | `double_blorn` | Twin-fractured violet/crimson, aura | Quad-fractured chaos burst |
| Swindle | `swindle` | Emerald-gold | Rising U-turn reversal arrow |
| Stalemate Trap | `stalemate_trap` | Silver-violet | Balanced interlocking lock ring |
| Miss | `miss` | Coral-red-orange | Broken crosshair with X |
| Poisoned | `poisoned` | Toxic lime-purple | Faceted potion droplet with fangs |
| Cheap Shot | `cheap_shot` | Dull ochre-orange | Crooked dart and hollow star |
| Botez Gambit | `botez_gambit` | Hot crimson-pink | Upside-down cracked queen crown |
| Mouse Slip | `mouse_slip` | Dusty orange-gray | Tilted slipped cursor arrow |
| Reverse Uno | `reverse_uno` | Deep crimson-violet, ember aura | Opposing twin reversal arrows |
| Rollercoaster | `rollercoaster` | Neon orange-purple | Zig-zag swing wave |
| Premonition | `premonition` | Electric cyan-violet | Double fast-forward chevrons |
| Bullet Reflex | `bullet_reflex` | Bright electric-gold | Sharp lightning bolt |
| Think Tank | `think_tank` | Slate-red | Cracked hourglass |

## Design rules

- One shared coin construction: cast shadow, metallic rim with a vertical gradient, inverted inner lip (the bevel), domed radial face, soft top gloss, a specular arc on the upper-left rim.
- Glyphs are white, angular, filled shapes with a vertical white-to-tint gradient, a darker facet, a short drop shadow and a restrained colour glow. They stay within a radius of about 31 of 64 units, so nothing crowds the rim.
- Hierarchy: cosmic/extreme specials (`brilliant`, `galaxy_brain`, `catastrophe`, `reverse_uno`, `blorn`, `double_blorn`) receive auras, crowns or split-coin fractures; the rest differ by colour family and silhouette so every grade remains recognisable at 24 px.
- No text inside icons, no rectangular backgrounds; every PNG has fully transparent corners and edges.

## Regenerate

All artwork is defined in `scripts/export-badges.js`, and its SVG output is deterministic. Rendering uses either an external Playwright installation or a local Chrome/Chromium binary over headless CDP:

```sh
node scripts/export-badges.js /path/to/playwright-tools
# or without Playwright:
node scripts/export-badges.js
```

This rewrites every `*.svg`, `*.png`, `sprite.png`, `preview.png` and `manifest.json` in this directory. Keep the basenames: the play, review and overlay code loads `badges/<grade>.png` directly.

Created for Sharpfish; distributed under the repository GPL-3.0 license.
