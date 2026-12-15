# Audit: physics-01, physics-02, physics-03, tracks-01, render-01, render-02, game-01

## Scope

- Tasks: `docs/tasks/progress/{physics-01-bike, physics-02-drive, physics-03-terrain, tracks-01-endless, render-01-world, render-02-bike, game-01-settings}.yaml`.
- Domain documents: `docs/spec/architecture.yaml`, `physics.yaml`, `physics.rationale.yaml`, `tracks.yaml`, `tracks.rationale.yaml`, `render.yaml`, `game.yaml`, plus `documentation.yaml` for the doc rules.
- Code: `src/bike.ts`, `src/physics.ts`, `src/tracks.ts`, `src/render.ts`, `src/shell.ts`, `index.html`, `scripts/shot.mjs`.
- Tests: `test/physics.test.ts`, `test/tracks.test.ts`, `test/render.test.ts`, `test/shell.test.ts`.
- Surface: the browser game (canvas, selector, keys) and the headless physics/tracks API.

The session ran autonomously, so nobody confirmed the scope. No code was changed.

## Method and checks

- I read every file listed above from start to end.
- `make lint`: 0 document findings. 2 comment-budget warnings: `src/tracks.ts` has 15.3 % prose, over the 15 % limit, and `scripts/doc-lint.py` has too many articles.
- `npm test`: 90 tests, 84 pass, 0 fail, 6 todo. The todo tests are the physics.yaml issues on gas only, 100cc lean back and 220cc lean forward.
- Headless probes in a scratch folder outside the repo. Each one ran the real `src/` modules:
  - Gas only, and gas with lean forward, for all 20 league and gravity pairs on Medium, through `createGame`/`advance`.
  - Gas with lean forward from rest on a flat line, for all 20 pairs.
  - Lean torque against wheel torque for each league.
  - Range tops, and the alternative spike spacing derivation.
  - Spike tip-to-tip spacing over 2000 seeded spike rows at difficulty 1.
  - Rider limb lengths in five poses.
- Screenshots with `scripts/shot.mjs` at rest, after 2.5 s of gas with lean forward, and after 1.6 s of gas only (default settings).
- Second pass, to close the gaps of the first pass:
  - Camera offset at steady speed, at 60 and 144 frames per second.
  - Generated-track rides at all 36 difficulty, league and gravity combinations (gravity 0.5G, 1G and 1.5G) for 150 s each, checking the depth of each body after each step.
  - A re-run of the numeric claims in the task results and the rationale documents.
  - A rebuild of the Hard 250 s ride claim.
  - Browser runs at a device pixel ratio of 2, with a 5 s main-thread stall during gas, with keyboard focus on the selector, and with a click on the selected level.
  - A scan of the system documents for history text and code symbols.

## Rules

### architecture.yaml

| Rule | Kept | Code |
|---|---|---|
| "Physics and tracks do not read the clock or the DOM. Tracks takes its random numbers from its seed only." | yes | No `Date`, `performance`, `document`, `window` or `Math.random` outside `src/shell.ts`. Mulberry32 is at `src/tracks.ts:152-163`, seeded at `src/tracks.ts:131`. |
| "The same control sequence gives the same ride on one browser." | yes | `src/physics.ts:179-188` is a pure function of the world and the controls. The shell samples the controls once per step at `src/shell.ts:160`. |
| "Render does not change the ride." | yes | `src/render.ts:71` blends into new objects. `draw` writes only `view` (`src/render.ts:73-81`). |
| "Only the shell owns the loop. No other layer calls the animation frame or a timer." | yes | The only callers of `requestAnimationFrame` are at `src/shell.ts:166,174,176`. |
| "No step of the work depends on a person who plays the game." | yes | Headless tests in `test/`, screenshots from `scripts/shot.mjs`. |
| "Do not add a runtime dependency." | yes | `package.json` has `devDependencies` only. |

Design parts: the loop and accumulator are at `src/shell.ts:151-167`. The frame drop is at `src/shell.ts:39,164`. Interpolation is at `src/shell.ts:73,165` and `src/render.ts:71,112-128`. The controls are at `src/shell.ts:107-114`. All of these are kept. The architecture issue is vague (A1).

### physics.yaml

| Rule | Kept | Code |
|---|---|---|
| "Do not move the frame shape. Only the two wheels move relative to the frame." | yes | Frame points are constants at `src/bike.ts:101-114`. Only the wheels move along their axes (`src/physics.ts:323-343`). |
| "Do not change a sourced input to fix the feel. Fix the model or a derived input." | yes | Sourced inputs at `src/bike.ts:33-50` equal physics.yaml (test at `test/physics.test.ts:106-137`). |
| "Do not add a hidden force toward an upright frame, a target speed or a target angle. The top spin and the lean spin limit only stop the push." | yes | `src/physics.ts:308-320`: the push is capped, nothing aims at a target. |
| "Only the rider head point ends a ride by contact." | yes | `src/physics.ts:262` and `src/physics.ts:496` set the crash only for `HEAD`. |
| "A body never ends a step inside the solid side of the track." | mostly | `src/physics.ts:267-268` ends each substep with the push out of the line. The push is capped at 8 passes with no signal when it does not converge (N3). |
| "Physics reads no game setting. It gets the league values and the gravity as inputs." | yes | `createWorld(track, league, gravity, x)` at `src/physics.ts:138`. |

| Design part | Kept | Code |
|---|---|---|
| Engine and throttle ramp | yes | `src/physics.ts:182,186,308-313` |
| Brake | yes, but ambiguous | `src/physics.ts:359-363`, `src/bike.ts:78`. The torque uses 1G weight (N1). |
| Rolling resistance | yes | `src/physics.ts:450-452` |
| Lean | yes as written | `src/physics.ts:316-320`. Its size is too small to hold a wheelie (B1). |
| Substeps | yes | `src/physics.ts:190-199` |
| Integration | yes | `src/physics.ts:201-269`, including warm start scaled by the substep ratio at `src/physics.ts:206,224-227,400-402` |
| Contact, corners and open side | yes | `src/physics.ts:536-564` |
| Grip | yes | `src/physics.ts:454-458` |
| Frame contact | yes | `src/physics.ts:410-413,424,436-438` |
| Crash | yes | `src/physics.ts:180,262` |
| Feel: "Lean forward keeps the front wheel down." | **no** | Fails at 175cc, 220cc and 325cc at low gravity (B1). |
| Feel: "Gas with lean back lifts the front wheel" | **no** at 100cc | Recorded as a physics.yaml issue. |

### tracks.yaml

| Rule | Kept | Code |
|---|---|---|
| "Do not draw, edit or store the points of a track. The generator gives them." | yes | Points come only from `src/tracks.ts:126-144`. |
| "Do not build a feature from smooth curves, sine waves or many equal small segments." | yes | `src/tracks.ts:220-315`. Test at `test/tracks.test.ts:99-115`. |
| "The line keeps x strictly increasing." | yes | `src/tracks.ts:191` (`Math.max(1, dx)`). |

| Design part | Kept | Code |
|---|---|---|
| Seed | yes | `src/tracks.ts:18,152-163` |
| Difficulty | yes | `src/tracks.ts:30-34,146-149` |
| Sequence | yes | `src/tracks.ts:165-173` |
| Rounding | yes | `src/tracks.ts:58-59,189-206` |
| Range tops: climb, step, drop, rough | yes | `src/tracks.ts:62-97` |
| Range tops: spike spacing, "keeps a wheel between two tips no deeper than the step that the wheel climbs from rest" | **no** | The formula mixes a tangent and a sine (B3), and the drawn spacing passes the top (B4). |
| Range tops: descent, "keeps the centre of mass behind the front wheel" | partly | Uses the frame centre of mass, not the whole bike (A5). |

### render.yaml

| Rule | Kept | Code |
|---|---|---|
| "Draw the frame, the bike body and the rider in one transform, the frame pose." | yes | `src/render.ts:408-411` |
| "Draw from the interpolated state only. Do not round positions to whole pixels." | yes | `src/render.ts:71-72`. No rounding in world space. |
| "The rider pose follows the same direction as the lean of the physics." | yes | `src/render.ts:79,344-362`. Lean +1 is forward in both layers. |
| "Do not draw an object that the physics does not have, except the rider figure and the start flag." | **contradicted by own design** | The Shadow part is drawn at `src/render.ts:524-543` (N2). |

The canvas, scale, terrain band, flag, wheels, bike, rider, shadow and display parts are kept at `src/shell.ts:122-128` and `src/render.ts:36-46,131-156,170-239,385-585`. The limb lengths stay fixed in all five probed poses: thigh 0.34, shin 0.32, arm 0.294.

| Design part | Kept | Code |
|---|---|---|
| Camera: "The camera follows the frame centre with a look-ahead in the direction of motion." | **no in effect** | `src/render.ts:131-147`. The spring lag cancels the look-ahead (B5). |

### game.yaml

| Rule | Kept | Code |
|---|---|---|
| "A new ride keeps no state of the ride before, except the settings and the best distances." | yes | `src/shell.ts:52-67`. A new track and a new world are built each time. Render snaps the camera at `src/render.ts:73-76`. |
| "Only the shell reads keys and clicks. Physics gets the controls, the league values and the gravity." | yes | `src/shell.ts:140-149,180-204` |

| Design part | Kept | Code |
|---|---|---|
| Keys and controls | yes | `src/shell.ts:95-114,149` |
| Settings and selector | yes | `src/shell.ts:16-22,180-204`, `index.html:11-21` |
| Change | yes | `src/shell.ts:134-137,191-195` |
| Distance | yes | `src/shell.ts:83-84` |
| Crash and restart | yes | `src/shell.ts:36,78-82,144-145` |
| Pause | yes | `src/shell.ts:169-175` |
| Ride: "The bike drops onto the flat run-in of the track and the ride starts." | yes | `src/shell.ts:55-59`. With the opening settings, the first gas press ends the ride (B2). |

## Findings

### Bug

1. **B1** `src/physics.ts:316-320`, `src/bike.ts:46-49`: lean forward cannot hold the front wheel down against the engine.
   - The lean torque is the lean acceleration times the inertia of the whole bike. Per league it is 271, 218, 327 and 545 N m.
   - The engine reaction is up to the wheel torque, 236, 413, 519 and 766 N m. At 175cc, 220cc and 325cc the lean is only 42 to 71 % of the wheel torque.
   - On a flat line from rest, gas with lean forward flips 175cc at 0.75G (1.9 s) and 325cc at 0.5G (1.5 s) into a head crash.
   - Through the shell (drop onto the run-in, then gas with lean forward), the bike flips within 2 s and 0 to 11 m: 175cc at 0.5G and 0.75G, 220cc at 0.75G, 325cc at 0.5G and 0.75G.
   - The outcome is not monotonic in gravity. 175cc survives 0.5G on the flat line but not 0.75G, and 325cc the reverse. The wheelie is on a knife edge.
   - This breaks the Feel part of physics.yaml ("Lean forward keeps the front wheel down"). The physics.yaml issues record only the 220cc 3 cm lift at 1G.
   - Fix: make a physics.rationale decision that lean forward can always hold the peak wheelie moment of the league. Then either scale the lean torque so that it is at least the wheel torque, or model the rider weight shift by moving the frame centre of mass with the lean, as render already draws it. Record the low-gravity cases in physics.yaml issues now.
2. **B2** `src/shell.ts:22`: with the opening settings (Medium, 175cc, 1G), gas alone flips the bike into a head crash after 1.66 s and 4 m.
   - With gas only, 220cc crashes at each gravity up to 1.25G, 325cc at each gravity, and 100cc at 0.5G, all within 1.9 s.
   - The main control ends almost every ride at the start unless the player also holds lean forward. With B1, lean forward does not save every league either.
   - The physics.yaml issue states the flat-ground case. It does not state that this is the opening state of the game.
   - Fix: same root fix as B1. A wheelie under gas only is real, but a flip in under 2 s with no lean is not the stated Feel ("held long enough it flips the bike"). Add an acceptance that gas only at the opening settings rides the run-in.
3. **B3** `src/tracks.ts:78-79,93`: the spike spacing formula mixes a tangent and a sine.
   - `lift` is drive force over half weight, a tangent of the contact angle. The grip term `μ/√(1+μ²)` is a sine. The minimum of the two is then used as a sine in `2r·corner`.
   - With the correct sine, `lift/√(1+lift²)` = 0.561, the top is 296 mm. The code gives 357 mm, 21 % wider than its own derivation. That wheel pocket is deeper than the step the wheel climbs from rest.
   - Fix: `corner = min(lift / sqrt(1 + lift²), μ / sqrt(1 + μ²))`, then re-run the spike passability test.
4. **B4** `src/tracks.ts:307-311`: the spike row passes its spacing top.
   - The gap is bounded by the spacing top less the rise and fall of the current spike. The tip-to-tip distance is the fall of spike i, plus the gap, plus the rise of spike i+1.
   - Over 2000 seeded spike rows at difficulty 1, the tip spacing reaches 393 mm against the 357 mm top.
   - Fix: draw the next rise before the gap and bound the gap by `spacing - fall - nextRise`, or bound it by `spacing - fall - 60`.
5. **B5** `src/render.ts:131-147`: the camera shows no look-ahead at speed.
   - The target leads the frame by up to 3 m (`src/render.ts:38-39,133`).
   - A critically damped spring at rate 5 trails a target that moves at speed v by 2v/5. At 7 to 8 m/s that lag is 3.0 to 3.3 m, which cancels the lead.
   - Gas with lean forward at the opening settings, at 60 and at 144 frames per second, measured from the screen centre:

     | Time | Speed | Look-ahead | Bike position |
     |---|---|---|---|
     | 2.5 s | 7.5 m/s | 2.6 m | 0.31 to 0.34 m ahead of the centre |
     | 5 s | 8.3 m/s | 2.9 m | 0.40 to 0.44 m ahead of the centre |

   - The screenshot of gas with lean forward shows the bike right of the centre.
   - `test/render.test.ts` checks only the target, not the camera that follows it.
   - Fix: lead the spring target by the lag, the frame velocity times 2 / rate, on top of the look-ahead. Add a test that at steady speed the bike sits behind the screen centre by the look-ahead.

### Architecture

1. **A1** `docs/spec/architecture.yaml` issues: "The physics layer and the physical inputs are built in part." states no gap. All physics parts are built, and the real gaps are the physics.yaml issues and B1. Fix: replace it with the concrete gap, or remove it.
2. **A2** `src/render.ts:33` (`START_X`): the start point is a track fact and a game rule (distance), but render owns it. Tracks builds its run-in around x 0 at `src/tracks.ts:123-131` without reading it, and the shell imports it from render (`src/shell.ts:4`). Moving the constant shifts the flag and the distance but not the run-in. Fix: declare the start point in tracks beside the run-in. Render and the shell import it from tracks.
3. **A3** `src/tracks.ts:21` (`GRAVITY_LEVELS`): a game setting list lives in the tracks layer, the shell reads it from tracks (`src/shell.ts:5,19`), and `test/physics.test.ts:40` declares it again. Fix: move the gravity levels into the physical inputs file beside the league table, which the selector already reads. Tracks and the shell import them from there.
4. **A4** `docs/spec/physics.yaml` issues are incomplete:
   - The game-01 open finding (gas with lean forward flips at low gravity) and B1 are not recorded.
   - Three estimates have no issue: the wheel mass share 0.1 (`src/bike.ts:53`), the rim and tyre radius 0.9 r (`src/bike.ts:55`, with no derivation comment), and the damping ratio 0.5 (`src/bike.ts:80`).
   - Gas only also flips 100cc at 0.5G.

   Fix: add these to the physics.yaml issues.
5. **A5** `src/tracks.ts:81`: the descent top uses the frame centre of mass height (0.833 m, without the wheels), so the limit is 0.78. `tracks.rationale.yaml` reports "0.83 from the centre of mass", which is the whole-bike value (0.785 m). Code and rationale disagree, and `tracks.yaml` has no issue for this, B3 or B4. Fix: export the whole-bike centre of mass height from the physical inputs and use it, or correct the rationale. Record B3 and B4 as tracks.yaml issues until they are fixed.
6. **A6** `index.html:6`: the page title is "Gravity Defied", the name of the original product. The project is a game "in the spirit of" it. Shipping the original name makes the page present itself as that game. Fix: give the game its own title.

### Friction

1. **F1** `src/render.ts:159-168,387-391`: render re-implements code that physics already has.
   - `firstVisible` copies `segmentAt` (`src/physics.ts:588-597`), and its comment says so.
   - The local `toWorld` copies the frame transform that physics exports as `framePoint` (`src/physics.ts:166,283-287`).

   Fix: export `segmentAt` and a frame-to-world helper from physics, and reuse them.
2. **F2** `src/tracks.ts:51`: `BIKE_MASS` copies the private `BIKE_MASS` of `src/bike.ts:71` (same value, a different formula). Fix: export the whole-bike mass, and with A5 its centre of mass height, from the physical inputs.
3. **F3** `src/physics.ts:67`: `Wheel.radius` repeats `WHEEL_RADIUS`. Physics uses the field at lines 312, 407, 450 and 455 but the constant at lines 239 and 417. Fix: use one. Either drop the field or use it in the friction mass and the warm start.
4. **F4** `src/physics.ts:144`: `createWorld` marks both wheels in contact before any contact test runs. The shell then clears the flags after it lifts the bike (`src/shell.ts:59`), and the drop test does the same (`test/physics.test.ts:153`). Fix: start with `contact: false` and let the first step set it.
5. **F5** `src/shell.ts:73`: `structuredClone` of the whole bike at each of 240 steps per second, only to keep the pose for interpolation. Fix: copy the pose fields into one reused object.
6. **F6** `src/shell.ts:63,84,89-92`: the best distance lives in two places, `ride.best` and the `bests` map. They are synced only on a change of settings. Fix: make the map the single owner, keyed by settings, and have the ride read it.
7. **F7** `docs/tasks/progress/tracks-01-endless.yaml` results: the claims do not match the test they cite.
   - The results claim "2880 cases with seeded draws, each case passes at 5 m/s and at 7 m/s" with `test/tracks.test.ts` as evidence.
   - That test runs 3 draws (`test/tracks.test.ts:212-218`), not 15. It accepts a pass at any one of 5, 7 or 3 m/s (`test/tracks.test.ts:226`).
   - The Hard 250 s rides (36 of 40) and the 1.25 and 1.5 times top rides are in no script.
   - An audit rebuild of the Hard run used 4 seeds, 5 league and gravity pairs, 5 and 7 m/s, and the rider of the tracks test. It gave 37 of 40 past 1000 m, with the shortest at 520 m. So the claim is plausible, but nobody can reproduce it from the repo.

   Fix: commit the harness that gave the numbers as a test or script, or restate the results to what the test proves.
8. **F8** `src/render.ts:270-278` with `src/bike.ts:114`: the tail and body pass through flat ground on each backflip. Only the head and the skid plate collide (a recorded limit). The default-settings crash screenshot shows the red tail under the line. Fix: add a frame point at the tail end. It reuses the frame point contact and lets a looped-out bike rest on its tail.
9. **F9** `src/tracks.ts`: the comment budget warns at 15.3 % prose against the 15 % limit. Fix: trim the comments.

### Note

1. **N1** `src/bike.ts:78`: the brake torque uses the 1G weight, so it does not change with the gravity level. physics.yaml says "half the weight of the bike and rider". Fix: write "at 1G" in physics.yaml to match the code.
2. **N2** `docs/spec/render.yaml` rules: "Do not draw an object that the physics does not have, except the rider figure and the start flag" conflicts with the Shadow part. Fix: add the shadow to the exceptions.
3. **N3** `src/physics.ts:481-499`: the push out of the line stops after 8 passes. If a body still overlaps, the step ends inside the line and nothing reports it. Fix: count or assert non-convergence in tests, or loop until no move with a larger bound.
4. **N4** `src/physics.ts:558-561`: the corner normal divides by `length`. It is NaN when a circle centre sits exactly on a corner point. Fix: skip the corner when `length` is 0.
5. **N5** `src/shell.ts:107-111`: `controlsOf` indexes a plain object with any string, so a code like `constructor` resolves to a prototype member. It is safe only because the key handler filters with `Object.hasOwn`. Fix: use a `Map` or `Object.hasOwn` inside `controlsOf`.
6. **N6** `src/shell.ts:122-128`: the canvas size updates only on `resize`. A change of device pixel ratio with no resize, such as moving the window to another monitor, leaves the canvas blurred. Fix: also listen to a `matchMedia` resolution query.
7. **N7** `src/render.ts:518-521`: the shadow clearance uses the line height under the wheel centre, not the wheel contact. On a crest a wheel can touch while the shadow shows height. Fix: use 0 when either wheel has contact.
8. **N8** `src/render.ts:12`: `Ride.message` is `string | null` but takes only `'Crashed'`. Fix: a literal type.
9. **N9** `src/bike.ts:36`: a 2.75-21 front tyre gives 0.337 m, not 0.33 m. physics.yaml gives both wheels 0.33 m. The 2 % difference is within the tyre profile spread. Fix: state the rounding in physics.yaml.
10. **N10** `src/shell.ts:187-195`: the selector buttons still take keyboard focus. In the browser, Tab focuses Easy, and Space then selects Easy and starts a new ride. The code comment at `src/shell.ts:190` says focus stays off the buttons. Fix: set `tabIndex = -1` on each button.
11. **N11** `docs/spec/physics.rationale.yaml` tests: two measured values have drifted from the code.
    - Held lean in the air for 3 s reaches 99.9 to 100 % of the spin limit, and 98.5 % at 325cc. The rationale states 99.8 % and 96.9 %.
    - Gas with lean back flips 220cc at 1G in 0.97 s. The rationale states 1.0 to 1.2 s.

    Fix: update the rationale tests to the current values.

## Verified in the second pass

These claims hold. Re-run values equal the task results and the rationale except where N11 says otherwise.

- **physics-01:**
  - Sag is 1.0000 rear and 1.0009 front.
  - Roll times are 36.6, 18.3 and 12.2 s.
  - Drop travel is 0.155 m at 1G and 0.171 m at 1.5G.
- **physics-02:**
  - With gas only, 100cc reaches 99.6 % of its top speed.
  - With lean forward, each league ends at 99.6 to 99.7 % of top speed and never passes it.
  - The 220cc front wheel lifts 2.8 cm for 0.44 s.
  - In the air, gas gives a spin of 0.31 rad/s and the brake gives -0.60 rad/s.
  - The brake stops each league at 0.60 g, with pitch above -0.11 rad.
  - 175cc and 100cc do not flip at 1.25G and 1.5G.
- **physics-03:** across 36 rides of 150 s on generated tracks, no body ends a step inside the line (worst depth 2.4e-14 m). Every ride runs the full 150 s with no crash.
- **tracks-01:** the height change per metre equals the stated values: Easy 0.079 and 0.135, Medium 0.084 and 0.153, Hard 0.108 and 0.175.
- **render-01, render-02 and game-01:**
  - At a pixel ratio of 2, the canvas is 1920 by 1080 for a 960 by 540 page, and the lines are sharp.
  - A 5 s stall during gas leaves the bike near 0 m.
  - A click on the selected level starts a new ride and keeps the best distance, as game.yaml states.
  - No browser run logs a page error.
- **Documents:** the system documents hold no history text and no code symbols.

## Not covered

- No run with a real mouse, a real monitor change, or frame rates other than 60 in the browser.
- No run on a second browser engine. The cross-engine sameness of the tracks rests on its arithmetic argument.
- The art is judged from screenshots only.

## Task status

| Task | Acceptance | State |
|---|---|---|
| physics-01 | All 4 hold (`npm test`). | Inputs are complete, but three estimates are unrecorded (A4). |
| physics-02 | 2 of 6 do not fully hold: gas only for 3 leagues, lean back at 100cc and lean forward at 220cc. Recorded as todo tests. | Open. B1 widens the lean forward failure to low gravity. |
| physics-03 | "Gas with lean back flips the bike into a head crash" fails at 100cc. The rest hold. | Open on the physics.yaml issue. |
| tracks-01 | All 3 hold in the test. | B3 and B4 break the spike spacing derivation. F7 overstates the evidence. |
| render-01 | Holds. Screenshots reproduced. Pixel ratio 2 and frame drop verified in the browser. | B5 (no visible look-ahead), A2 (start point owner). |
| render-02 | Holds. Limb lengths and poses verified. | F8 visible on backflip crashes. N2 doc conflict. |
| game-01 | Holds. | B2 at the opening settings. N10 keyboard focus on the selector. The open physics finding is not recorded in physics.yaml (A4). |

## Verdict

The game is built end to end and its parts match their documents closely. The fixed step loop, interpolation, seeded generator, contact solver and selector all keep their rules, and lint and the 84 passing tests are clean. The product fails at the first thing a player does. At the opening settings, gas flips the bike in under 2 s. At 175cc, 220cc and 325cc the lean torque is 42 to 71 % of the wheel torque, so lean forward cannot hold the wheelie, and at low gravity the bike flips even with lean forward held. The documents record only part of this. The tracks layer has two smaller faults in the spike spacing (B3, B4), and its results overstate the test evidence (F7). The camera look-ahead is cancelled by the spring lag, so the player sees no more ahead than behind at speed (B5). The fix with the most effect is B1: make a physics.rationale decision that lean forward always holds the league's peak wheelie moment, by lean torque size or by a rider weight shift. That also clears B2, the open physics-02 and physics-03 acceptances, and the game-01 finding.
