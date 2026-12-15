# Audit: physics, tracks, render and game tasks

## Scope

- Task files in scope: `docs/tasks/progress/physics-01-bike.yaml`, `physics-02-drive.yaml`, `physics-03-terrain.yaml`, `tracks-01-endless.yaml`, `render-01-world.yaml`, `render-02-bike.yaml`, `game-01-settings.yaml`.
- Domain documents in scope: `docs/spec/architecture.yaml`, `physics.yaml`, `tracks.yaml`, `render.yaml`, `game.yaml`, plus their rationale documents and `docs/spec/documentation.yaml`.
- Code surface in scope: `src/physical-inputs.ts`, `src/physics.ts`, `src/tracks.ts`, `src/render.ts`, `src/shell.ts`, `index.html`.
- Surface checked: public layer APIs, fixed-step simulation, track generation, rendering and interpolation, shell loop, selector, restart and distance rules.
- Out of scope: new features, code changes, and task completion moves. No code file changes.

## Rule checks

### Architecture

- Rule: "Physics and tracks do not read the clock or the DOM. Tracks takes its random numbers from its seed only." Kept. `src/physics.ts:1-5` imports only physical inputs; `src/tracks.ts:226-246` uses seeded Mulberry32; no clock or DOM access appears in either file.
- Rule: "The same control sequence gives the same ride on one browser." Partial. `src/physics.ts:403-411` is deterministic at a fixed step, and track generation is seeded, but `src/shell.ts:242` samples controls once per frame and applies one value to every step in that frame, so key transitions depend on frame pacing.
- Rule: "Render does not change the ride." Kept in behaviour. `src/render.ts:161-194` only reads `ride`, `world`, `track` and canvas state; the mutable `Ride.world` type leaves the rule unenforced (`src/render.ts:3-9`).
- Rule: "Only the shell owns the loop. No other layer calls the animation frame or a timer." Kept. `src/shell.ts:272` and `src/shell.ts:279` are the only animation-frame calls; no timer calls exist in the other layers.
- Rule: "No step of the work depends on a person who plays the game. The agent confirms the behaviour in headless runs and screenshots." Partial. `scripts/shot.mjs` gives screenshots and Node imports the source directly, but several task result claims of headless checks have no committed check script or saved evidence.
- Rule: "Do not add a runtime dependency." Kept. `package.json` has development dependencies only, and source imports are local `.ts` files.

### Physics

- Rule: "Do not move the frame shape. Only the two wheels move relative to the frame." Kept. `src/physics.ts:227-232` fixes the four frame points; `src/physics.ts:727-769` moves each wheel along its suspension axis; `src/render.ts:359-424` draws the frame body and rider in the frame transform.
- Rule: "Do not change a sourced input to fix the feel. Fix the model or a derived input." Kept for listed values. `src/physical-inputs.ts:47-53` and `src/physical-inputs.ts:12-45` hold the sourced values; `src/physical-inputs.ts:55-70` holds derived values. The brake factor lives outside that table (`src/physics.ts:10-15`).
- Rule: "Do not add a hidden force toward an upright frame, a target speed or a target angle. The top spin and the lean spin limit only stop the push." Kept. `src/physics.ts:485-490` stops engine torque at top spin; `src/physics.ts:520-527` zeroes lean torque at the spin limit; no upright restoring torque exists.
- Rule: "Only the rider head point ends a ride by contact." Kept. `src/physics.ts:228` marks the head point; `src/physics.ts:694-699` sets `crashCause` to `'head'`; no other point sets a crash.
- Rule: "A body never ends a step inside the solid side of the track." Kept in tested range. `src/physics.ts:539-610` solves contact impulses; `src/physics.ts:624-682` corrects penetration; 324,000 fuzzed steps peaked at `9.9e-8 m`. The 256-substep cap at `src/physics.ts:440` can weaken this bound at extreme speed.
- Rule: "Physics reads no game setting. It gets the league values and the gravity as inputs." Kept. `src/physics.ts:371-375` takes `League` and gravity level; `src/physics.ts:1` imports only physical inputs; shell passes the settings at `src/shell.ts:81`.

### Tracks

- Rule: "Do not draw, edit or store the points of a track. The generator gives them." Kept. No track data file exists; `src/tracks.ts:248-265` creates points from the seed; `src/shell.ts:77-81` and `src/shell.ts:204-211` pass generated points to the line. The exposed point objects are mutable (`src/tracks.ts:267-269`).
- Rule: "Do not build a feature from smooth curves, sine waves or many equal small segments." Kept. `src/tracks.ts:333-348` gives uneven lengths; `src/tracks.ts:358-525` uses straight segments only; no curve or sine call exists.
- Rule: "The line keeps x strictly increasing." Kept. `src/tracks.ts:293-300` rounds to millimetres and bumps duplicates; `src/physics.ts:83-88` rejects non-increasing x; generated samples kept strict order.

### Render

- Rule: "Draw the frame, the bike body and the rider in one transform, the frame pose. Do not move a part of the frame alone." Kept. `src/render.ts:359-424` sets the frame transform once and draws fork, swingarm, body and rider inside it; wheels draw separately at `src/render.ts:355-356`.
- Rule: "Draw from the interpolated state only. Do not round positions to whole pixels." Kept. `src/render.ts:161-165` interpolates the bike; `src/render.ts:178-179` maps positions without rounding; rounding appears only for canvas size (`src/render.ts:157-158`) and shade colour (`src/render.ts:223`).
- Rule: "The rider pose follows the same direction as the lean of the physics." Kept. `src/physics.ts:521` reverses the lean input so positive lean drops the nose; `src/render.ts:206` and `src/render.ts:428-430` move the rider forward for positive lean; shell maps right and D to positive lean at `src/shell.ts:45-46` and `src/shell.ts:197-201`.
- Rule: "Do not draw an object that the physics does not have, except the rider figure and the start flag." Kept for physical objects; `src/render.ts:343-532` draws only bike parts, wheels, rider, flag, terrain, shadow and HUD; the shadow is a specified effect, not a physics body.

### Game

- Rule: "A new ride keeps no state of the ride before, except the settings and the best distances." Mostly kept. `src/shell.ts:76-91` creates new generator, track and world; `src/shell.ts:184-188` resets session, accumulator and best distance; `held` keys survive (`src/shell.ts:107`, `src/shell.ts:184`).
- Rule: "Only the shell reads keys and clicks. Physics gets the controls, the league values and the gravity." Kept. Key and click listeners live in `src/shell.ts:140-144` and `src/shell.ts:218-235`; physics receives controls in `src/physics.ts:403-404` and league/gravity in `src/physics.ts:371-375`.

### Documentation

- All five product and technical domains plus the documentation domain have YAML documents in `docs/spec/`; no document is missing.
- `make lint` reports 0 document findings and 0 TypeScript or Biome findings; `npm run build` completes the strict Vite build.
- The empty `issues` lists in `docs/spec/physics.yaml:91`, `docs/spec/tracks.yaml:39`, `docs/spec/render.yaml:49`, `docs/spec/game.yaml:43` and `docs/spec/architecture.yaml:50` do not record the design-to-code gaps below. The documentation rule states that issues are gaps between design and code.

## Findings

### Bugs

- `src/physics.ts:485`: Gas alone on flat ground crashes before top speed on 8 of 20 league and gravity pairs, including 220cc at 1.61 s and 325cc at 1.14 s at 1G (peak 27.2 and 20.2 km/h against 32 and 35 km/h), violating `physics-02-drive.yaml:20`. Fix the model or a derived input so gas alone reaches top speed for every league and gravity, and verify all 20 pairs.
- `src/physics.ts:487`: Gas with lean forward crashes at 175cc and 0.5G after 2.01 s, and all 19 non-crashing pairs pass top speed by 1.1 to 12.3 percent (0.75G 175cc peaks at 30.3 km/h against 27; 1G 325cc at 36.22 against 35) because contact friction spins the wheel past top spin after the engine cap. Cap slip or wheel spin so top speed is not passed, or state the allowed overshoot in the rule and acceptance; `physics-02-drive.yaml:20`, `physics-02-drive.yaml:22`, `physics-03-terrain.yaml:19` and the gas-only results at `physics-02-drive.yaml:40` fail for these settings.
- `src/physics.ts:520`: Gas with lean back fails to flip the bike in 9 of 20 league and gravity pairs and barely lifts the front wheel at 100cc and 175cc at 1G (peak lift 0.00002 m and 0.0043 m; no head crash in 4 s), while `physics.yaml` Feel and `physics-02-drive.yaml:23` and `physics-03-terrain.yaml:19` require the lift and flip. Fix the wheelie model or derived inertia and mass placement, or record the league and gravity limit in the domain and task acceptance; the default 175cc ride feels flat.
- `src/physics.ts:513`: Brake in the air from rest applies zero torque because the brake impulse is proportional to existing wheel spin, and gas then brake from rest keeps lifting the nose (`0.266` to `0.519 rad`) through the residual throttle ramp. Fix the brake reaction or clarify `physics-02-drive.yaml:22` with a moving-air test; the claimed `-0.122 rad` result holds only after coasting a spinning bike.
- `src/physics.ts:377`: The constructor uses `track.points[0].y` for ground height instead of `track.heightAt(startX)`, so `WorldOptions.startX` on a sloped line spawns the bike inside the solid and correction launches it (test line y = 0.5x, startX = 5: frame starts at y = 0.66 under a 4 m line). Use `track.heightAt(startX)` for ground height and place both wheels against the local line.
- `src/physics.ts:378`: The start offset `startX + wheelbase/2 + wheelbase/4` puts the front wheel 1.63 m past the start point, so `src/shell.ts:69` floors distance to 1 m and the HUD opens at `Distance: 1 m` and `Best: 1 m`. Align the start point and flag with the initial front wheel or start the run-in behind the flag so initial distance is 0.
- `src/tracks.ts:520`: `#spikeRowShape` pushes each apex without first pushing the base point at `x, 0`, so `gapBase` joins the left ramp and `leftSlope` no longer sets the left face; the feature has no flat gap and the shape parameters lie. Push the base point before each apex and re-check `RANGE_TOPS` passability.
- `src/render.ts:219`: Shadow darkness uses vertical wheel clearance instead of wheel contact or normal distance, so a wheel touching a slope has positive clearance and a lighter shade. Use the interpolated `contact` flag or perpendicular distance to the line so the shadow stays dark when either wheel touches.

### Architecture

- `src/physics.ts:1`: `physics.ts` is 978 lines and mixes linear algebra, geometry, contact solving and the world loop; `architecture.yaml` Source layout requires a large file to become a folder of the same name with the same imports. Split the module into a `src/physics/` folder around linear algebra, contact and world state.
- `src/physics.ts:10`: Brake torque and the `0.35` coefficient are duplicated at `src/tracks.ts:72`, and the track copy counts one wheel while physics applies brake torque to both wheels. Put the derived brake torque and total mass in `src/physical-inputs.ts` and import them from physics and tracks.
- `src/physics.ts:284`: `invert` and `solveSmall` duplicate Gaussian elimination with separate pivot and tolerance code. Extract one shared linear solver and keep the matrix helpers in one place.
- `src/physics.ts:20`: `Controls.throttle` and `Controls.lean` are typed `number` although the axis rule is minus one, zero or plus one. Use a shared `type Axis = -1 | 0 | 1` so the type holds the control rule.
- `src/render.ts:3`: `Ride.world` exposes the mutable `PhysicsWorld` instance, so "Render does not change the ride" is only a convention. Pass a readonly snapshot or readonly interface with only the fields render reads.
- `src/tracks.ts:267`: `points` returns mutable point objects and `TrackLine.points` does the same, so callers can edit track points despite the track rule. Return readonly views or copies at the layer boundary.
- `src/shell.ts:32`: Gravity levels are duplicated in `src/tracks.ts:48`, so selector options and range-top derivation can drift. Export one gravity level table and type from a shared domain and use it in both layers.
- `src/shell.ts:242`: Controls are sampled once per frame and applied to every fixed step in that frame, so key transitions depend on frame pacing and the same key timeline differs with refresh rate. Sample held keys inside the fixed-step loop or timestamp input changes.
- `src/tracks.ts:289`: Extra unused surface remains: `extendAhead`, `generateTrack` at `src/tracks.ts:528`, and `TrackLine.appendPoints` at `src/physics.ts:90` have no callers. Remove them or route shell and headless checks through them.

### Friction

- `src/render.ts:197`: The renderer resets camera and lean pose when game time goes backwards (`src/render.ts:242`), and shell resets the accumulator to zero on visibility resume, so resuming mid-step rewinds the fraction and resets both states. Reset only on world identity and keep render time monotonic across pause.
- `src/physics.ts:440`: The 256-substep cap can violate the 2 mm body-travel bound at extreme speed (`WorldOptions.speed` is unchecked). Validate or bound speed, or remove the cap and keep the travel bound.
- `src/shell.ts:184`: `startNewRide` leaves `held` keys untouched, so a held gas or lean key from the old ride acts immediately on the new ride. Clear held keys on restart if a new ride must start with no carried state; otherwise state this exception in the game rule.
- `docs/tasks/progress/physics-01-bike.yaml:45`: The result still says controls do not act and a wheel passes thin spikes, while later tasks change both behaviours. Update this result or mark it as an earlier phase limit.
- `docs/tasks/progress/render-01-world.yaml:38`: The result says the render document records unbuilt bike art, rider figure and shadow as an issue, but `docs/spec/render.yaml` has `issues: []` after render-02. Update the stale result.
- `docs/tasks/progress/tracks-01-endless.yaml:43`: Headless passability claims and the other unlabelled headless claims have no committed check script or saved output. Add a reproducible headless check script and evidence path.
- `docs/spec/physics.yaml:91`: Domain issue lists remain empty in `physics.yaml:91`, `tracks.yaml:39`, `render.yaml:49`, `game.yaml:43` and `architecture.yaml:50` despite the gaps in this audit, contrary to the documentation rule that issues are gaps between design and code. Record each gap in its domain issues or close it with a fix.

### Notes

- `src/physics.ts:227`: The head collision point is fixed at `(0.08, 0.56)` while the rendered rider head moves from x = -0.10 to 0.25 with lean (`src/render.ts:47-72`). Decide whether the crash point tracks the rider pose or document the fixed point; the rendered helmet can touch the line without a crash or crash without visual contact.
- `src/render.ts:161`: Render computes `gameTime = world.time + alpha * FIXED_STEP` for flag, camera and pose animation; the world clock still advances only by fixed steps. This is a visual interpolation time, not physics time, and the distinction is worth stating in the render document.
- `scripts/shot.mjs:1`: The screenshot helper holds keys after the wait and takes one screenshot, so it does not check selector focus, per-setting best distance or crash timing. Add a browser check harness when task results claim those checks.

## Verdict

The four layers are built, lint is clean, the strict Vite build succeeds, track generation is deterministic, render writes no ride state, and fuzzed collision steps keep the bike out of the solid line within 1e-7 m. The largest defect is the bike model at `src/physics.ts:485-490`: gas alone crashes on 8 of 20 league and gravity pairs, gas with lean forward crashes at 0.5G 175cc and passes top speed by up to 12.3 percent elsewhere, and gas with lean back fails to flip in 9 of 20 pairs; the next fix is the derived frame and wheelie model plus the top-spin slip cap across all gravity settings, followed by the start placement, spike row and duplicated brake/gravity inputs.
