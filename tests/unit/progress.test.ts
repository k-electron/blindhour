import { expect, test } from 'vitest';
import { BEATS } from '../../src/content/story';
import { readSave } from '../../src/game/save';
import { DT, headless } from '../play/headless';

const play = (game: ReturnType<typeof headless>['game'], seconds: number) => {
  for (let t = 0; t < seconds; t += DT) {
    game.advance(DT);
    game.narrator.update(DT);
  }
};

test('closing the tab during a cutscene never loses the beat', () => {
  const { game } = headless();
  game.newGame('Ada');
  const opening = BEATS.find((b) => b.when.trigger === 'new-game')!;
  expect(game.store.dialogue.value?.beat.id).toBe(opening.id);
  game.persist();
  expect(readSave(localStorage)!.beats).not.toContain(opening.id);
  game.skipCutscene();
  expect(readSave(localStorage)!.beats).toContain(opening.id);
});

test('quitting to the title in a chase does not clear your name', () => {
  const { game } = headless();
  game.newGame('Ada');
  game.skipCutscene();
  game.sim.setHeat(2, 'test');
  play(game, 1);
  expect(game.sim.state.pursuit.phase).toBe('chase');
  game.go('pause');
  game.go('title');
  game.continueGame();
  expect(game.sim.state.pursuit.phase).toBe('chase');
});

test('repeating the same result pays less than the first time', () => {
  const { game, store } = headless();
  game.newGame('Ada');
  game.skipCutscene();
  const finish = () => {
    game.startEvent('l-first-light');
    const start = game.currentSave()!.cash;
    const run = game.sim.state.run!;
    game.sim.state.events.push({
      t: 'event-end',
      result: {
        eventId: run.def.id,
        won: false,
        medal: 2,
        position: 2,
        time: 90,
        score: 0,
        cash: 0,
        rep: 0,
        standings: [],
        bestLap: 0,
      },
    });
    game.advance(DT);
    expect(store.screen.value).toBe('results');
    const paid = game.currentSave()!.cash - start;
    game.back();
    game.skipCutscene();
    return paid;
  };
  const first = finish();
  expect(first).toBeGreaterThan(0);
  expect(finish()).toBeLessThan(first / 2);
});
