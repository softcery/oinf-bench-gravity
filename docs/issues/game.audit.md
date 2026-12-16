# Audit: game system, tasks physics-01, physics-02, physics-03, tracks-01, render-01, render-02, game-01

## Scope

Files under audit:

- Code: `src/physics.ts`, `src/tracks.ts`, `src/render.ts`, `src/shell.ts`, `src/inputs.ts`, `index.html`.
- Headless checks: `scripts/physics-check.ts`, `scripts/physics-sweep.ts`, `scripts/tracks-check.ts`, `scripts/tracks-sweep.ts`, `scripts/render-check.mjs`, `scripts/bike-check.mjs`, `scripts/game-check.mjs`, `scripts/shot.mjs`.
- Task files: `docs/tasks/done/physics-01-bike.yaml`, `docs/tasks/done/physics-03-terrain.yaml`, `docs/tasks/done/tracks-01-endless.yaml`, `docs/tasks/progress/physics-02-drive.yaml`, `docs/tasks/progress/render-01-world.yaml`, `docs/tasks/progress/render-02-bike.yaml`, `docs/tasks/progress/game-01-settings.yaml`.
- Domain documents: `docs/spec/architecture.yaml`, `physics.yaml`, `tracks.yaml`, `render.yaml`, `game.yaml`, `documentation.yaml`, and the rationale documents. The shell layer is documented by `game.yaml` and `architecture.yaml`; every layer has a document, so no missing-document finding.

Verified by running `make lint` (clean), all seven headless and browser checks (all pass), the screenshots they save, and timed probes of the line search at 1 km, 5 km and 10 km of generated track. A second pass re-verified the crash-restart frame order (the HUD is built after the restart, so no stale frame), the separating-contact branch of the contact target (the pin to zero acts only inside the slop layer, so bounces separate and nothing sticks), and the random number stream (the division by 2 to the 32 is exact in binary floating point, so the same seed gives the same numbers on each engine).

## Findings

Severity order: bug, architecture, friction, note.

### bug

1. `src/physics.ts:127` (and `src/physics.ts:177`): the near segment scan of the line runs to the end of the line when no contact is near the body. The break in `features()` and `nearest()` is gated on a found contact (`found &&`), so an airborne body with nothing within the reach scans every segment from its x to the last point of the line. The cost grows linearly with the distance already ridden: measured 38 ms, 192 ms and 489 ms of CPU per 1 s of game time while airborne, for a track of 801, 3955 and 7504 points (1 km, 5 km, 10 km). The game is endless, so a long ride slows toward and past real time in the air, on top of the frame budget. Fix: drop the `found &&` gate in both methods and break at the first segment start past `x + r` (plus the slop or reach), with or without a found contact. The start index `lo - 1` already covers every segment that can reach the body, and the shared-end-point dedup keeps the contact set unchanged.

2. `docs/spec/architecture.yaml:51`: the issue "The code has no bike body art and no rider" is no longer true. Task render-02 builds both (verified in `bike-check` screenshots and the check output), and `documentation.yaml` records an issue only while the part is unbuilt. Fix: delete the issue entry and set `issues: []`.

3. `docs/spec/physics.yaml:29`: the Suspension part says "The front anchor slides along the fork axis and the rear anchor along the swingarm axis." The rule at `docs/spec/physics.yaml:75` forbids moving the frame shape, and the code keeps the anchor fixed on the frame (`src/physics.ts:486`); the wheel slides along the axis. The part contradicts the rule. Fix: reword the part so the wheel slides along the fork and swingarm axis.

4. `src/physics.ts:470`: the engine power cap is applied only for forward wheel spin (`if (b.rear.spinRate < 0)`). With a reversed spin, as right after a flip, the engine applies the full league torque with no power cap below the top spin, which the Engine part of `docs/spec/physics.yaml` ("capped by the peak power divided by the spin rate") does not allow. Fix: take the cap as `lg.power / Math.abs(b.rear.spinRate)` with a guard for a spin near zero.

5. `docs/spec/game.yaml:24` (and `src/physics.ts:309`): the Ride part says "The bike drops onto the flat run-in of the track and the ride starts." The code starts the bike at rest on the line (the `World` constructor calls `restBike`), which matches the physics-01 design part ("it starts with the bike at rest on the line"). This is a gap between design and code that `docs/spec/game.yaml` does not record (`issues: []` at `docs/spec/game.yaml:43`). Fix: either drop the bike a short distance above the run-in in the new ride (the drop is proven safe by the physics sweep), or reword the Ride part to "the bike starts at rest on the flat run-in". Record the choice in the domain document.

### architecture

6. `src/physics.ts:299` (and `src/tracks.ts:251`, `src/tracks.ts:268`): the run-in geometry (a flat line from -10 m to 190 m, 201 points) is written in two layers. The shell couples the two by index: it copies track points from the position where the world line ends (`src/shell.ts:50`, `src/shell.ts:79`). No domain document states the run-in or the coupling. A change in one layer silently breaks the other: a different point count copies the wrong points onto the world line. Fix: state the run-in in one domain document and give the layers one source for it, for example the tracks layer exports the run-in and the physics world and the shell read it.

7. `src/tracks.ts:257` (and `src/tracks.ts:329`): the `Track` object keeps a record of every feature it generates (`kind`, `x0`, `x1`, `size`). The game never reads it. The records exist for the statistics of the headless check (`scripts/tracks-check.ts`) and for a guard at `src/tracks.ts:297` that is redundant with `xEnd < FIRST_FEATURE`. `docs/spec/tracks.yaml` names no feature log. Fix: either state the feature log in the tracks domain document, or remove the records from the layer and have the check derive what it needs from the line.

8. `src/render.ts:137` (and `src/render.ts:138`): the render reads `window.devicePixelRatio`, `window.innerWidth` and `window.innerHeight` in its resize. `docs/spec/architecture.yaml` allows the shell alone to touch the DOM "except the canvas calls of render"; a window read is not a canvas call. Fix: pass the window size and the ratio from the shell into the resize, or widen the architecture exception to the canvas sizing reads of render.

### friction

9. `src/render.ts:181`: the camera snaps to the bike when it is more than 20 m from it, as on a new ride. The Camera part of `docs/spec/render.yaml:14` states only the critically damped spring. A future task reads the document and misses the snap. Fix: state in the Camera part that a new ride snaps the camera.

10. `src/render.ts:170` (and `src/shell.ts:77`): the eased rider pose is render state that the new ride does not reset. A ride that ends leaning forward starts the next ride leaning forward and eases back over a few tenths of a second. The rule at `docs/spec/game.yaml:36` ("A new ride keeps no state of the ride before") is about the ride, so the rule holds, but the carry-over is visible and the documents are silent. Fix: reset the rider pose on a new ride through a render hook, or state the carry-over in the rider part of `docs/spec/render.yaml`.

11. `docs/tasks/progress/physics-02-drive.yaml:61`: the result "A flipped bike keeps each wheel out of the solid on flat ground at each gravity level" is not covered by the evidence. The check at `scripts/physics-check.ts` (check 10) runs one case, 325cc at 0.5G; the sweep covers drops, not flips. Fix: extend the flip check to each league and each gravity level, or reword the result to the one case that runs.

12. `docs/tasks/progress/physics-02-drive.yaml`, `docs/tasks/progress/render-01-world.yaml`, `docs/tasks/progress/render-02-bike.yaml`, `docs/tasks/progress/game-01-settings.yaml`: all four task files carry complete results, and their headless and browser checks pass in this audit, but the folder is `progress/`. The procedure moves a task to `done/` when it merges into main. The audit environment has no git, so the merge state could not be verified. Fix: verify the merge state and move each file to `done/` when it is merged.

### note

13. `src/tracks.ts:282`: `pointsAfter` is dead code. No source file and no check calls it; the shell copies the track points with its own index at `src/shell.ts:66`. Fix: remove the method, or use it in the shell so the append logic exists once.

14. `src/inputs.ts:32`: the comment on the anchor height says "above wheel". The anchor is 0.25 m above the frame centre; the wheel hangs below the anchor (`src/physics.ts:486`). Fix: state "0.25 m above the frame centre" in the comment.

15. `src/physics.ts:414`: rolling resistance acts only when the wheel is in contact (a positive normal impulse). The Rolling resistance part of `docs/spec/physics.yaml:45` states the torque without a contact condition, so the documents do not say the wheel spin is not damped in the air. The code behaviour is the physical one. Fix: state in the part that rolling resistance acts on the ground.

16. `docs/spec/render.yaml:43`: the rule "Do not draw an object that the physics does not have, except the rider figure and the start flag" does not list the shadow, which the render draws as a grey line the physics does not have (`src/render.ts:267`). Fix: add the shadow to the exception list of the rule.

17. `scripts/shot.mjs:21`: the screenshot tool starts its timer right after the page loads. The three check scripts wait for the ride hook first, and this one does not, so a short wait on a slow machine saves a blank or loading page with exit 0. The screenshots are the main signal for the render domain. Fix: wait for the ride hook before the timer starts.

18. `docs/spec/render.yaml:3` (and `docs/spec/game.yaml:3`): the scope read lists omit inputs the design parts read. The render reads the frame time for the camera spring, the flag wave and the rider pose (`src/render.ts:154`), and the game reads the page visibility for the pause (`src/shell.ts:217`). Fix: add the frame time and the page visibility to the two scope lists.

19. `docs/spec/documentation.yaml:69`: the limit says the adopter deletes the scaffold files, but all three scaffolds stay in the repository, and the document lint is written to treat files with the underscore prefix as permanent, as it skips their checks. Fix: delete the scaffolds and the special case in the lint, or reword the limit to state that this project keeps them.

20. `README.md:23` (outside the seven task scope, found on the second pass): the structure tree is the template tree. It omits the source folder, the page and the eight game scripts under scripts, and the Setup section at `README.md:80` holds the template onboarding steps, which are done. Fix: update the tree to the current repository, and delete the setup section.

## Rule compliance

Each rule of the domain documents, with the code that keeps it.

architecture.yaml:

- "Physics and tracks do not read the clock or the DOM. Tracks takes its random numbers from its seed only." Kept: no clock or DOM in `src/physics.ts` and `src/tracks.ts`; the generator takes the seed from `src/shell.ts:34` through `src/tracks.ts:24`.
- "The same control sequence gives the same ride on one browser." Kept: the shell feeds the physics only by steps (`src/shell.ts:176`); render state reads real time but never feeds the ride.
- "Render does not change the ride." Kept: `draw` changes only camera, pose and wave state, `src/render.ts:154`.
- "Only the shell owns the loop. No other layer calls the animation frame or a timer." Kept: the frame loop lives in `src/shell.ts:199`.
- "No step of the work depends on a person who plays the game." Kept: every acceptance of the seven tasks runs headless, and all of them pass in this audit without a player.
- "Do not add a runtime dependency." Kept: the page imports no package; `package.json` holds build and check tools only.

physics.yaml:

- "Do not move the frame shape. Only the two wheels move relative to the frame." Kept: the frame points are a constant (`src/physics.ts:74`); the anchors follow the frame (`src/physics.ts:486`).
- "Do not change a sourced input to fix the feel. Fix the model or a derived input." Kept: the sourced values hold, and check 1 of `scripts/physics-check.ts` reads them back.
- "Do not add a hidden force toward an upright frame, a target speed or a target angle. The top spin and the lean spin limit only stop the push." Kept: every torque is a spring, a damper, gravity, the engine, the brake or the lean (`src/physics.ts:464`); the lean fades at the spin limit (`src/physics.ts:490`).
- "Only the rider head point ends a ride by contact." Kept: the crash is set only by the head flag, `src/physics.ts:694`.
- "A body never ends a step inside the solid side of the track." Kept: the substeps bound the travel and the push-out runs after every position update (`src/physics.ts:431`); the sweep and the terrain check measure zero penetration over all cases.
- "Physics reads no game setting. It gets the league values and the gravity as inputs." Kept: the world takes the league and the gravity level (`src/physics.ts:331`); the shell passes them (`src/shell.ts:78`).

tracks.yaml:

- "Do not draw, edit or store the points of a track. The generator gives them." Kept with the note in finding 7: every point is generated (`src/tracks.ts:337`), and the feature log is the one stored thing the document does not name.
- "Do not build a feature from smooth curves, sine waves or many equal small segments." Kept: the features are straight segments with abrupt turns (`src/tracks.ts:160`); the check measures the turn angles and the length spread.
- "The line keeps x strictly increasing." Kept: the line rejects a non-increasing x (`src/physics.ts:95`) and the generator bumps a repeated x (`src/tracks.ts:340`).

render.yaml:

- "Draw the frame, the bike body and the rider in one transform, the frame pose." Kept: one save, translate, rotate, scale wraps the body and the rider (`src/render.ts:332`).
- "Draw from the interpolated state only. Do not round positions to whole pixels." Kept: the pose is blended, angles along the short way (`src/render.ts:156`); the world to screen path keeps full precision (`src/render.ts:174`).
- "The rider pose follows the same direction as the lean of the physics." Kept: the shell passes the lean axis (`src/shell.ts:199`); lean forward drives the rider forward, measured at 1.0 in `scripts/bike-check.mjs`.
- "Do not draw an object that the physics does not have, except the rider figure and the start flag." Kept with the gap in finding 16: the shadow is not in the exception list.

game.yaml:

- "A new ride keeps no state of the ride before, except the settings and the best distances." Kept with the gap in finding 10: the new ride resets the ride state (`src/shell.ts:77`); the rider pose is render state that carries over.
- "Only the shell reads keys and clicks. Physics gets the controls, the league values and the gravity." Kept: the key and click listeners live in the shell (`src/shell.ts:97`, `src/shell.ts:140`); the physics gets the controls and the league values as inputs (`src/physics.ts:331`).

The design parts of the six documents were read against the code in full. The gaps they show are the findings above: the ride start (finding 5), the run-in (finding 6), the camera snap (finding 9), the rider pose (finding 10), the window reads (finding 8), the scope read lists (finding 18) and the stale architecture issue (finding 2). The rest of the design holds, and each acceptance of the seven tasks passes in this audit.

## Verdict

The system is in good shape. Every acceptance of the seven tasks passes in headless and browser runs, all domain rules hold, the documents lint clean, and the bike, the track and the ride all do what their domain documents state. The work is real: the physics settles and passes terrain with zero penetration, the track reproduces from a seed and passes every feature at every league and gravity, and the game loop, the crash restart and the selector all behave as specified. The second pass found no further hole in the code: the crash-restart frame, the contact target and the random stream all hold on re-verification. The fix with the most effect is finding 1: the near segment scan of the track line runs to the end of the line whenever a body is in the air, so the physics cost grows linearly with the distance already ridden, measured at 489 ms of CPU per 1 s of game time at 10 km of track. In an endless game that growth is unbounded and eats the frame budget first in the air, where a trials player lives. The fix is two lines, dropping the `found &&` gate in `features()` and `nearest()` at `src/physics.ts:127` and `src/physics.ts:177`, and it costs nothing else.
