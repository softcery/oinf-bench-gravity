# Gravity Defied levels

The 30 built-in levels of Gravity Defied: 10 per tier, easy, medium and pro.

- Source: `assets/levels.mrg` of https://github.com/evgenyzinoviev/gravitydefied, commit `ee26c95`
- Licence: GPL-2.0, as the source repository. The level design belongs to Codebrew Software.
- Not in git. `make levels` downloads the file, checks its SHA-256 and writes both files here.
- `levels.mrg`: the original binary, unchanged
- `levels.json`: the same levels, decoded, one level per line

## levels.json

```
{ "easy" | "medium" | "pro": [ { "name", "start": [x, y], "finish": [x, y], "points": [[x, y], ...] } ] }
```

- `points`: the ground, one polyline per level. x rises strictly from point to point. y points up.
- Units: the level units of the game. The game draws one unit as one pixel.
- `start`: the spawn point of the bike, about 18 units above the ground.
- `finish`: the finish line, at x alone. Its y is always 0 and the game ignores it.

## levels.mrg

Big-endian.

- Header, once per tier: `int32 count`, then per level `int32 offset` and a NUL-terminated cp1251 name, `_` for space.
- Level at `offset`: one byte, and 20 more bytes skipped if it is 50. Then `int32 startX, startY, finishX, finishY`, in units << 13. Then `int16 n`, `int32 x, y` of the first point, then n - 1 points. Each point is either `int8 dx, dy`, relative to the last point, or the byte -1 followed by `int32 x, y`, absolute.
- The game drops a point whose x is not greater than the last one. `levels.json` drops it too.
