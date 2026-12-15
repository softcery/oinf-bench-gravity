// Headless sweep of the physics layer. Run: node scripts/physics-sweep.ts
// Each league, game gravity and drop height settles, bounces little, stays above the line.
import { BIKE, LEAGUES, type LeagueId } from '../src/inputs.ts';
import { World, type Controls } from '../src/physics.ts';

const IDLE: Controls = { throttle: 0, lean: 0 };
const GRAVITY_LEVELS = [0.5, 0.75, 1, 1.25, 1.5];
const HEIGHTS = [0.1, 0.5, 1, 2];
let failed = 0;

function atRest(w: World): boolean {
  const b = w.bike;
  return (
    Math.abs(b.vx) < 0.005 &&
    Math.abs(b.vy) < 0.005 &&
    Math.abs(b.spin) < 0.005 &&
    Math.abs(b.front.vx) < 0.005 &&
    Math.abs(b.front.vy) < 0.005 &&
    Math.abs(b.front.spinRate) < 0.02 &&
    Math.abs(b.rear.vx) < 0.005 &&
    Math.abs(b.rear.vy) < 0.005 &&
    Math.abs(b.rear.spinRate) < 0.02
  );
}

for (const id of Object.keys(LEAGUES) as LeagueId[]) {
  for (const g of GRAVITY_LEVELS) {
    for (const h of HEIGHTS) {
      const w = new World(LEAGUES[id], g);
      const b = w.bike;
      b.y += h;
      b.front.y += h;
      b.rear.y += h;
      let landed = false;
      let airborne = false;
      let bounces = 0;
      let restAt = -1;
      let quiet = 0;
      let minDepth = Infinity;
      const total = Math.round(5 / BIKE.step);
      for (let i = 0; i < total; i++) {
        w.step(IDLE);
        minDepth = Math.min(minDepth, b.front.y - BIKE.wheelRadius, b.rear.y - BIKE.wheelRadius);
        const down = b.contactFront || b.contactRear;
        if (!landed) {
          if (down) landed = true;
        } else if (!down) {
          airborne = true;
        } else if (airborne) {
          bounces++;
          airborne = false;
        }
        if (atRest(w)) {
          quiet++;
          if (quiet === Math.round(0.5 / BIKE.step)) restAt = (i + 1) * BIKE.step;
        } else {
          quiet = 0;
        }
      }
      const ok =
        restAt > 0 && restAt < 4 && bounces <= 2 && minDepth >= -1e-6 && Number.isFinite(b.x) && Number.isFinite(b.y);
      if (!ok) {
        failed++;
        console.log(
          `FAIL ${id} g=${g} h=${h}: bounces=${bounces} restAt=${restAt >= 0 ? `${restAt.toFixed(2)}s` : 'never'} minDepth=${(Math.max(0, -minDepth) * 1000).toFixed(2)}mm`,
        );
      }
    }
  }
}
console.log(failed === 0 ? 'sweep clean: all cases settle' : `${failed} case(s) fail`);
process.exit(failed === 0 ? 0 : 1);
