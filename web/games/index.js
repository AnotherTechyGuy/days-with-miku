// Classic scripts also power the file:// versions without a build or a local server.
import './arcade.js';
import './characters.js';
import './leek-loop.js';
import './beat-wing.js';
import './echo-rush.js';
import { drawOverlay, clickKey } from './overlay.js';

const { games: registry, create, badgeCanvas } = globalThis.mikuArcade;
export const games = [...registry.values()].map(({id, name, help, badge}) => ({
  id, name, help, icon: badgeCanvas(badge),
  create(random = Math.random, options = {}) {
    const round = create(id, { ...options, random });
    return {
      update: round.update, mode: round.mode,
      get done() { return round.done(); },
      get score() { return round.score(); },
      draw(ctx, width, height) {
        round.render();
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(round.screen, 0, 0, width, height);
        ctx.scale(width / 328, height / 212);
        drawOverlay(ctx, name, help, round.snapshot(false), round.item);
        ctx.restore();
      },
      click: (x, y) => clickKey(id, round.mode(), x, y),
      snapshot: round.snapshot,
      dispose: round.dispose,
    };
  },
}));
