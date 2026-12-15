# Audit of physics-01, physics-02, physics-03, tracks-01, render-01, render-02, game-01

Audit of the seven task files against the domain documents and the built code.
Report only. No code, spec or task file was changed by this audit.

## Scope

- Tasks: `docs/tasks/progress/physics-01-bike.yaml`, `physics-02-drive.yaml`,
  `physics-03-terrain.yaml`, `tracks-01-endless.yaml`, `render-01-world.yaml`,
  `docs/tasks/done/render-02-bike.yaml`, `game-01-settings.yaml`.
- Documents: `docs/spec/architecture.yaml`, `physics.yaml`, `tracks.yaml`,
  `render.yaml`, `game.yaml`, `documentation.yaml`, and the three rationale files.
- Code: all of `src/` (`inputs.ts`, `physics.ts`, `tracks.ts`, `render.ts`, `shell.ts`),
  `index.html`, `Makefile`, and the check scripts `physics-check.ts`, `tracks-check.ts`,
  `render-check.mjs`, `bike-check.mjs`, `game-check.mjs`, `air-probe.ts`.

## Method

- Read every file above from start to end.
- Ran `make lint` (exit 0; 27 non-fatal comment-budget warnings),
  `node scripts/physics-check.ts` (all pass), `node scripts/tracks-check.ts` (all pass),
  `node scripts/game-check.mjs` (pass), `node scripts/bike-check.mjs` (pass),
  `node scripts/render-check.mjs` (air shots land, no page error, but the crash poll
  misses and the script exits 1).
- Probed the solver directly: a wheel centre forced 0.5 m and 0.9 m below a 45 degree
  slope escapes the solid (the tilted normal moves the wheel toward lower ground, so
  clearance grows with every push); gas alone at 0.5G crashes 220cc at step 189 and
  325cc at step 168 on a flat line, and does not crash 100cc or 175cc, which matches
  the recorded tracks issue.
- Second pass, to close the gaps of the first:
  - Ran `npm run build`: Vite emits a static `dist/` of 9 modules and 25.7 kB of script,
    with no runtime dependency, so the architecture Build part holds. The artifact was
    removed afterwards; it is gitignored.
  - Confirmed the rendered states by eye from the check runs: at rest, on gas over rough
    ground, in the air in lean-back pose, and after a crash. The terrain band with its
    fan of joining lines, the start flag, the five-spoke wheels, the red tank, grey
    engine, blue rider and yellow helmet, the top-left distance and the top-right
    selector all match render.yaml and game.yaml, and the selector still shows 325cc and
    0.5G selected after the crash.
  - Grepped `src/` and `index.html` for image, audio and storage references and for zoom
    handling: none, so the render limits "no image files" and "one fixed zoom" and the
    game limit "no stored scores or settings" hold.
  - Probed the wheelie issue over all four leagues: gas with lean back lifts the front
    wheel only at 325cc; 100cc, 175cc and 220cc hold it down, matching the recorded
    physics issue and the physics-02 result.
  - Read the remaining tooling: `scan-crash.mjs` is a temporary crash scanner and
    `swarm-agent.mjs` is swarm infrastructure, both outside the seven tasks;
    `docs/README.md` confirms the `.audit.md` suffix of this file.

## Rule-by-rule verification

### architecture.yaml

- "Physics and tracks do not read the clock or the DOM. Tracks takes its random numbers
  from its seed only." — kept. `src/physics.ts` imports only `inputs.ts`;
  `src/tracks.ts:83-101` takes every number from the seeded mulberry32; a grep for
  `document`, `window`, `Date`, `performance`, `Math.random`, timers finds none in
  physics, tracks or render.
- "The same control sequence gives the same ride on one browser." — kept. Fixed step at
  `src/physics.ts:229-235`, deterministic inputs; engine drift is a recorded limit.
- "Render does not change the ride." — kept in behaviour. `src/render.ts:219-249` mutates
  only its own camera, wave and pose state and reads `ride.world.points` without writing.
  The type does not hold the rule; see finding A1.
- "Only the shell owns the loop. No other layer calls the animation frame or a timer." —
  kept. `requestAnimationFrame` and `cancelAnimationFrame` appear only at
  `src/shell.ts:148,205,211`.
- "No step of the work depends on a person who plays the game. The agent confirms the
  behaviour in headless runs and screenshots." — kept for physics and tracks, which run
  headless under `make check`. The browser confirmations are automated but not wired into
  the Makefile, and render-check currently fails on this machine; see findings B1 and F8.
- "Do not add a runtime dependency." — kept. `package.json` lists devDependencies only.

### physics.yaml

- "Do not move the frame shape. Only the two wheels move relative to the frame." — kept.
  Frame points are fixed offsets (`src/physics.ts:64-69`); the frame is one rigid body
  (`src/physics.ts:274-279`); only the wheels move along the suspension axis
  (`src/physics.ts:475-503`, `555-604`).
- "Do not change a sourced input to fix the feel." — kept. The sourced table
  (`src/inputs.ts:15-22`) and the league table (`src/inputs.ts:25-30`) match the document
  exactly; `checkInputs` in `scripts/physics-check.ts:39-80` proves it each run.
- "Do not add a hidden force toward an upright frame, a target speed or a target angle.
  The top spin and the lean spin limit only stop the push." — kept. The engine cuts at
  the top spin (`src/physics.ts:324-331`), the lean torque scales to zero at the limit
  (`src/physics.ts:344-349`), the brake stops at zero spin (`src/physics.ts:333-342`);
  no upright or target force exists anywhere in the file.
- "Only the rider head point ends a ride by contact." — kept. Only the head flag sets the
  cause (`src/physics.ts:514`); the other frame points contact and stop without a crash
  (`src/physics.ts:527-551`, proved by `checkEngineContact`).
- "A body never ends a step inside the solid side of the track." — kept.
  `solvePositions` (`src/physics.ts:555-604`) pushes wheels out along the out-of-solid
  normal and lifts the frame; `checkTerrain` measures worst penetration 0.0000; the
  steep-slope probe above confirms the lift-out formula escapes for non-vertical normals.
- "Physics reads no game setting. It gets the league values and the gravity as inputs." —
  kept. The constructor takes league and gravity level (`src/physics.ts:193-214`); no
  setting is read from anywhere else.

### tracks.yaml

- "Do not draw, edit or store the points of a track. The generator gives them." — kept.
  No track file exists; points come only from `TrackGenerator` (`src/tracks.ts:240-268`);
  physics copies them (`src/physics.ts:204`) and the shell appends (`src/shell.ts:118-125`).
- "Do not build a feature from smooth curves, sine waves or many equal small segments." —
  kept. Every emitter uses integer random lengths and spacings
  (`src/tracks.ts:128-234`); `checkAngular` rejects a smooth control line
  (`scripts/tracks-check.ts:129-135`).
- "The line keeps x strictly increasing." — kept. The world constructor and `addPoints`
  reject a non-increasing x (`src/physics.ts:200-203`, `219-221`); the determinism check
  proves it over 1500 m (`scripts/tracks-check.ts:81-83`).

### render.yaml

- "Draw the frame, the bike body and the rider in one transform, the frame pose. Do not
  move a part of the frame alone." — kept. One frame transform `fp` maps body and rider
  (`src/render.ts:381-385`, used at `404-447` and `476-508`); wheels draw at their own
  positions, which the physics model allows.
- "Draw from the interpolated state only. Do not round positions to whole pixels." —
  kept for world positions. `blendBike` (`src/render.ts:221`) and the float `toScreen`
  (`src/render.ts:237-240`) never round. The HUD pad rounds; see note N2.
- "The rider pose follows the same direction as the lean of the physics." — kept.
  `riderPose` blends to forward at lean >= 0 (`src/render.ts:122-124`); physics lean plus
  one is nose down (`src/physics.ts:345`); the shell maps ArrowRight to plus one
  (`src/shell.ts:109`); `bike-check.mjs` proves the centroid moves forward and back.
- "Do not draw an object that the physics does not have, except the rider figure and the
  start flag." — kept for every drawn object, but the exception list omits the shadow,
  which the design specifies and the physics does not have; see note N1.

### game.yaml

- "A new ride keeps no state of the ride before, except the settings and the best
  distances." — kept. `startRide` builds a fresh world, generator, time, distance and
  message (`src/shell.ts:82-100`); `bestDistances` and the settings persist
  (`src/shell.ts:18-27`). Held keys are player input, not ride state.
- "Only the shell reads keys and clicks. Physics gets the controls, the league values
  and the gravity." — kept. Key, blur and visibility listeners live only in
  `src/shell.ts:182-217`; selector clicks only in `src/shell.ts:251-262`; physics takes
  league and gravity by constructor (`src/physics.ts:193-214`).

## Findings

Sorted by severity: bug, architecture, friction, note. Each finding carries an id used
by the task mapping below.

### bug

- B1. `scripts/render-check.mjs:82: The exit code fails when the crash poll misses, and
  the poll misses on this machine: the run ends "no crash message within the hold" and
  exits 1, exactly as the render-02 result records. The render-01 acceptance "A crash
  gives Crashed and a new ride with the best distance kept, and the page logs no error"
  then has no passing automated proof; game-check.mjs proves only the message at 0.5G and
  325cc. Fix: make the crash deterministic as game-check does, treat a miss as a warning,
  and assert the restart and the kept best distance.`

### architecture

- A1. `src/render.ts:8: Ride carries the whole mutable World, so the render layer holds
  step(), addPoints() and the mutable points array (src/physics.ts:178); the rule "Render
  does not change the ride" rests on discipline, not on the type. Fix: give Ride a
  read-only track view and the two bike states, and drop the World field.`
- A2. `src/physics.ts:467 vs src/physics.ts:540-547: The wheel friction budget
  approximates the normal impulse as load*h plus wheel mass times approach speed, while
  frame contacts accumulate the true normal impulse and budget against it; the Grip rule
  "limited by the friction coefficient times the normal impulse" is followed literally
  only by the frame path, and the wheel path underestimates the impact impulse because it
  ignores the frame mass. Fix: accumulate the normal impulse in GroundContact as the frame
  contacts do, and budget the wheel grip against it.`

### friction

- F1. `docs/tasks/progress/render-01-world.yaml results: The result "The new ride keeps
  the best distance of the session and resets the distance to zero" cites render-check.mjs,
  but the script never reads a distance; it only screenshots the restart. No script
  asserts the kept best distance. Fix: assert the HUD distance after the restart, or
  re-record the result with evidence that checks it.`
- F2. `docs/tasks/progress/physics-02-drive.yaml results: The result "the bike stops from
  its top speed in 3.5 m" no longer reproduces; the check now reports 3.0 m. Fix: update
  the result text.`
- F3. `docs/tasks/progress/tracks-01-endless.yaml results: The result "hard features rise
  0.90 m early while easy features rise 0.47 m late" no longer reproduces; the check now
  reports 0.84 m and 0.67 m. Fix: update the result text.`
- F4. `docs/tasks/progress/physics-01-bike.yaml results: The result "The physics issue
  list names the throttle ramp, the frame reaction and the lean spin limit as the
  remaining gaps" is stale; the physics issues now name the wheelie limit of the small
  leagues, the suspension angular momentum and the vertical axes, because physics-02 built
  the named parts. Fix: update the result to the current issue list.`
- F5. `src/tracks.ts:39-46 vs docs/spec/tracks.yaml Range tops: The design says "Each top
  comes from the league and gravity pair that limits it most", but only climbSlopePermille
  and rampSlopePermille derive from the 100cc at 1.5G wheel force over weight
  (src/tracks.ts:31-37); the other six tops are fixed multiples of the wheel radius or
  the suspension travel with no league or gravity term, justified by qualitative
  derivations and proved only by the passability check. Fix: reword the design part to
  state the passability proof, or add the limiting pair to the six derivations.`
- F6. `src/tracks.ts:70-80 vs docs/spec/tracks.yaml Feature table: The design says each
  kind holds "parameter ranges that grow with the difficulty", but the table holds only
  the minimum difficulty and the weight; the ranges live inside emitFeature
  (src/tracks.ts:168-230). Fix: move the ranges into the feature table, or reword the
  design part.`
- F7. `docs/spec/physics.yaml Engine and Brake parts: "An equal and opposite torque acts
  on the frame" contradicts the code, which applies a same-sign reaction that lifts the
  nose on gas (src/physics.ts:331) and dips it on brake (src/physics.ts:341), matching the
  Feel part, the acceptance checks and the rationale prior art. Fix: reword the two
  sentences to name the effect instead of the sign relation.`
- F8. `Makefile:9-11: The check target runs only the two node checks; the browser
  acceptances in render-check.mjs, bike-check.mjs and game-check.mjs are not wired in,
  yet the render-01 result cites the Makefile as evidence that "the lint and the headless
  checks pass". Fix: add the browser checks to a make target, kept separate from the fast
  check because render-check runs near sixteen minutes.`
- F9. `src/physics.ts:116-126, src/render.ts:169-190, scripts/air-probe.ts:12-25,
  scripts/physics-check.ts:295-308: Four implementations of the segment search at a given
  x exist, each with its own out-of-range behaviour; the render and the checks duplicate
  the physics search. Fix: expose one line-height query from the physics layer and reuse
  it in render and the checks.`
- F10. `scripts/game-check.mjs:69-77: The acceptance "A click on a level selects it and
  starts a new ride, and the ride keys then move the bike" is asserted only for the
  selected state; the new ride and the key-driven motion rest on screenshots, and the
  motion is proved only indirectly by the later crash. Fix: assert the distance reset or
  the bike place after the click.`

### note

- N1. `docs/spec/render.yaml rules: The exception list "except the rider figure and the
  start flag" omits the shadow, which the design specifies and the physics does not have.
  Fix: add the shadow to the exceptions, or reword the rule to except the parts the design
  names.`
- N2. `src/render.ts:531-534: The HUD pad and font size round to whole pixels while the
  rule says "Do not round positions to whole pixels"; world positions are not rounded and
  the rounding is invisible. Fix: exempt the heads-up display in the rule, or drop the
  rounding.`
- N3. `docs/tasks/progress/render-01-world.yaml: The task sits in progress while its
  dependents render-02 and game-01 sit in done; the task README reads done as built and
  reviewed and moves a task on merge. Fix: review and move render-01, or record why it
  stays in progress.`
- N4. `scripts/bike-check.mjs:60: The comment says "20000 steps hold two air windows";
  the probe returns four at this seed. Fix: update the comment.`
- N5. `docs/spec/: The acceptance harness (the check scripts and the probe) has no domain
  document; its run commands and its crash-poll flakiness live in AGENTS.md, script
  comments and task results. Fix: record the harness in a document or extend the
  architecture build part.`
- N6. `scripts/render-check.mjs:37: The air-shot name uses String.fromCharCode(97 + n),
  so past the 26th window the names run past z into punctuation and control characters
  (air-{.png, air-|.png, and so on); this run produced 51 windows, leaving 25 shots with
  unusable names that are hard to inspect and risk colliding. Fix: number the shots with
  a zero-padded index under one fixed prefix.`

## Verdict

The system is in good shape: the seven tasks built a coherent four-layer game, every
domain rule holds in the code that the audit could test, the headless physics and tracks
acceptances pass with margin, the browser checks for the selector, the bike art and the
crash message pass, and no product behaviour bug was found — the solver stays out of the
solid on steep slopes, the leagues hold their sourced values, the build emits static files
with no runtime dependency, the four rendered states match the documents by eye, the
no-image, no-sound, no-storage and fixed-zoom limits hold, and the recorded issues match
the measured behaviour over all leagues. The weak point is the evidence, not the game:
render-check fails on this machine exactly as render-02 recorded, no script proves the kept
best distance, and several result texts and spec sentences name values or relations the code
no longer or never had. The fix with the most effect is to make the crash acceptance
deterministic the way game-check does it at 0.5G and 325cc, assert the restart and the
best distance in that run, and wire the browser checks into a make target; that turns the
one failing check into a passing one and closes the only acceptance without proof.

## Task result mapping

Each finding is listed under the task it affects. Results marked stale or unevidenced
are the findings above; all other recorded results hold.

### physics-01 (`docs/tasks/progress/physics-01-bike.yaml`)

- Holds: sourced values and derivations, rest sag, drop bounce, roll past 3 s (34.7 s at
  86.6 m, matching the recorded "35 s at 87 m"), headless run, vertical suspension axes.
- Stale: "The physics issue list names the throttle ramp, the frame reaction and the lean
  spin limit as the remaining gaps." — finding F4 above.

### physics-02 (`docs/tasks/progress/physics-02-drive.yaml`)

- Holds: derived ramp rate and lean inertia, engine and reaction in the step, top speed,
  air lean, air reaction, wheelie at 325cc with the issue recorded, physics-01 acceptance,
  engine cut at the top spin.
- Stale: "the bike stops from its top speed in 3.5 m" — now 3.0 m; finding F2 above.

### physics-03 (`docs/tasks/progress/physics-03-terrain.yaml`)

- Holds: all nine results. Substeps, solid-safe lift-out, corner and multi-segment
  contact, frame points, head crash with neutral controls after the crash, terrain, head
  crash flip, engine contact without a crash, and the earlier acceptances.
- Note: the task has an empty steps list; the schema allows it and the results carry the
  record, so no finding is raised.

### tracks-01 (`docs/tasks/progress/tracks-01-endless.yaml`)

- Holds: generator and run-in, mulberry32 integers on the millimetre grid, determinism,
  angular check with the smooth control rejected, growth order, passability on the
  limiting pair with three seeds, the two discriminating controls, the recorded 0.5G flip
  issue (measured: 220cc step 189, 325cc step 168), physics-03 acceptance.
- Partial: "The feature table holds nine kinds, each with a minimum difficulty, a weight
  and ranges that grow with the level" — the ranges live outside the table; finding F6.
- Partial: "The range tops come from the 100cc league at 1.5G" — six of the eight tops
  carry no league or gravity term; finding F5.
- Stale: "hard features rise 0.90 m early while easy features rise 0.47 m late" — now
  0.84 m and 0.67 m; finding F3.

### render-01 (`docs/tasks/progress/render-01-world.yaml`)

- Holds: interpolated draw and camera ownership, look-ahead spring with snap, terrain
  band, flag, display, loop with capped steps and drop, key summing and blur release,
  hidden-page pause, track growth from the seed, crash message with one-second restart on
  the same track, R restart with snap, opening on Medium 175cc 1G.
- Failing: "The browser run shows the scene at rest, on gas, in the air and after the
  crash, with no page error" — the crash part no longer reproduces; finding B1.
- Unevidenced: "The new ride keeps the best distance of the session and resets the
  distance to zero" — no script reads a distance; finding F1.
- Partial: "The lint and the headless checks pass after the fixes" — the Makefile runs
  only the two node checks; finding F8.

### render-02 (`docs/tasks/done/render-02-bike.yaml`)

- Holds: all fourteen results. Bike and rider art in one frame transform, tank, engine,
  seat, handlebar, fork and swingarm, wheels with five spokes, rider colours and poses,
  shadow, lean axis carried by the ride and passed as zero after a crash, the browser run
  at rest and with both leans, the rider centroid moving with the lean, the air probe,
  the air shots landing on the probe windows with no page error, the recorded crash-poll
  miss (confirmed by this audit), and the crash-time limit in the game document.

### game-01 (`docs/tasks/done/game-01-settings.yaml`)

- Holds: three selector rows at the top right with the opening levels, selected state
  persisting across rides and crashes, click starting a new ride and blurring, each level
  passing its difficulty, league values and gravity, track points changing with the
  difficulty setting only, one best distance per settings set, and the browser run
  clicking each row, crashing at 0.5G and 325cc with no page error.
- Partial: the click acceptance asserts only the selected state; finding F10.