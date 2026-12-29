/**
 * Plays the whole story through the real game class, headless: every cutscene, call, event and garage visit.
 * Local only (`pnpm play`): it simulates hours of driving in a few minutes.
 */
import { expect, test } from 'vitest';
import { eventById } from '../../src/content/events';
import { hasWon } from '../../src/game/director';
import { DT, headless } from './headless';

test('a new driver can finish the story', { timeout: 1_800_000 }, () => {
  const { game, store } = headless();
  const log: string[] = [];
  const run = (seconds: number, until?: () => boolean): boolean => {
    for (let t = 0; t < seconds; t += DT) {
      if (store.screen.value === 'cutscene') game.skipCutscene();
      if (until?.()) return true;
      if (store.screen.value === 'busted') game.go('drive');
      if (store.screen.value === 'drive') game.advance(DT);
      game.narrator.update(DT);
    }
    return until?.() ?? false;
  };
  game.newGame('Ada');
  const tries: Record<string, number> = {};
  const limit = Number(process.env.PLAY_EVENTS ?? 160);
  for (let turn = 1; !hasWon(game.currentSave()!, 'final-pale'); turn++) {
    if (turn > limit) {
      console.log(log.join('\n'));
      throw new Error(`Still in chapter ${game.currentSave()!.chapter} after ${limit} events`);
    }
    run(6);
    const save = game.currentSave()!;
    // Follow the on-screen objective, or the easiest open event if it names none.
    const goal = store.objective.value?.eventId;
    const id =
      goal && (tries[goal] ?? 0) < 6
        ? goal
        : store.available.value.find((e) => !hasWon(save, e) && !eventById(e)?.boss && (tries[e] ?? 0) < 3);
    if (!id) {
      console.log(log.join('\n'));
      throw new Error(`Nothing to do in chapter ${save.chapter}: ${store.objective.value?.text}`);
    }
    tries[id] = (tries[id] ?? 0) + 1;
    game.startEvent(id);
    const done = run(900, () => store.screen.value === 'results');
    const r = store.results.value?.result;
    log.push(
      `${turn} ch${save.chapter} L${save.level} ${id} ${eventById(id)?.type} ${done ? `P${r?.position} medal${r?.medal} ${r?.time.toFixed(0)}s` : 'TIMEOUT'} $${save.cash} rep ${Math.round(save.rep)}+${Math.round(save.nightRep)}`,
    );
    if (done) game.back();
    else game.quitEvent();
    run(4);
    // Bank and spend like a sensible player.
    const garage = game.world.pois.find((p) => p.kind === 'garage')!;
    game.sim.clearPursuit();
    game.sim.teleport(garage.x, garage.y, garage.z, 0);
    run(0.6);
    game.interact();
    if (store.screen.value === 'cutscene') run(1);
    if (store.screen.value === 'garage') {
      for (const slot of ['engine', 'tyres', 'chassis', 'nitro', 'brakes'] as const) game.buyUpgrade(slot);
      game.go('drive');
    } else log.push(`  garage did not open: ${store.screen.value}`);
  }
  console.log(log.join('\n'));
  expect(game.currentSave()!.chapter).toBe(6);
});
