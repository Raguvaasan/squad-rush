import { describe, expect, it } from 'vitest';
import { DEFAULT_BALANCE, WORLD, type Balance } from '../src/game/balance';
import { difficulty, generateChunk, isBossChunk } from '../src/game/chunks';
import { applyGate, gateLabel, isGoodGate } from '../src/game/gates';
import { createRng } from '../src/game/rng';
import { MAX_RUN_TICKS } from '../src/game/replay';
import { createGame, score, step, TICK } from '../src/game/sim';
import type { Gate, GameState, GateRow, RunSetup } from '../src/game/types';
import {
  coinsFor,
  NO_UPGRADES,
  startSquad,
  UPGRADE_IDS,
  upgradeCost,
  upgradeLevels,
  type UpgradeLevels,
} from '../src/game/upgrades';

const gate = (op: Gate['op'], value: number): Gate => ({
  op,
  value,
  pointCost: 1,
  maxShotGain: 0,
  shotDamage: 0,
  shotGain: 0,
});

const setup = (upgrades: Partial<UpgradeLevels>, balance: Balance = DEFAULT_BALANCE): RunSetup => ({
  balance,
  upgrades: { ...NO_UPGRADES, ...upgrades },
});

const runUntil = (s: GameState, targetX: number, done: () => boolean, maxTicks = 10_000): void => {
  for (let i = 0; i < maxTicks && !done(); i++) step(s, targetX);
};

/** Clears the generated level so a test can place exactly what it needs. */
const emptyGame = (): GameState => {
  const s = createGame(1);
  s.enemies = [];
  s.gateRows = [];
  s.nextChunk = Number.MAX_SAFE_INTEGER;
  return s;
};

describe('rng', () => {
  it('repeats for the same seed and stays in [0, 1)', () => {
    const a = createRng(42);
    const b = createRng(42);
    for (let i = 0; i < 1000; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('chunks', () => {
  it('are deterministic per (seed, index)', () => {
    expect(generateChunk(7, 5, DEFAULT_BALANCE)).toEqual(generateChunk(7, 5, DEFAULT_BALANCE));
    expect(generateChunk(7, 5, DEFAULT_BALANCE)).not.toEqual(generateChunk(8, 5, DEFAULT_BALANCE));
  });

  it('start with an empty runway', () => {
    expect(generateChunk(7, 0, DEFAULT_BALANCE)).toEqual({ index: 0, enemies: [], gateRows: [] });
  });

  it('put a boss in every boss chunk', () => {
    for (let i = 1; i <= 40; i++) {
      const bosses = generateChunk(3, i, DEFAULT_BALANCE).enemies.filter((e) => e.kind === 'boss');
      expect(bosses.length).toBe(isBossChunk(i, DEFAULT_BALANCE) ? 1 : 0);
    }
  });

  it('always offer at least one helpful gate', () => {
    for (let i = 1; i <= 100; i++) {
      for (const row of generateChunk(11, i, DEFAULT_BALANCE).gateRows) {
        expect(isGoodGate(row.left) || isGoodGate(row.right)).toBe(true);
      }
    }
  });

  it('get harder further along', () => {
    expect(difficulty(0, DEFAULT_BALANCE)).toBe(1);
    expect(difficulty(20, DEFAULT_BALANCE)).toBeGreaterThan(difficulty(10, DEFAULT_BALANCE));
  });

  it('follow the balance they are given', () => {
    const balance = { ...DEFAULT_BALANCE, bossEvery: 3 };
    expect(generateChunk(3, 3, balance).enemies.map((e) => e.kind)).toEqual(['boss']);
    expect(generateChunk(3, 3, DEFAULT_BALANCE).enemies.some((e) => e.kind === 'boss')).toBe(false);
  });
});

describe('gates', () => {
  it('apply add, multiply and divide, clamped to [0, maxSquad]', () => {
    expect(applyGate(10, gate('add', 5))).toBe(15);
    expect(applyGate(10, gate('add', -50))).toBe(0);
    expect(applyGate(10, gate('mul', 3))).toBe(30);
    expect(applyGate(11, gate('div', 2))).toBe(6);
    expect(applyGate(9000, gate('mul', 2))).toBe(WORLD.maxSquad);
  });

  it('label themselves', () => {
    expect(gateLabel(gate('add', 5))).toBe('+5');
    expect(gateLabel(gate('add', -5))).toBe('-5');
    expect(gateLabel(gate('mul', 2))).toBe('×2');
    expect(gateLabel(gate('div', 2))).toBe('÷2');
  });
});

describe('sim', () => {
  it('replays identically from the same seed and inputs', () => {
    const play = () => {
      const s = createGame(1234);
      for (let t = 0; t < 3600 && !s.over; t++) step(s, Math.sin(t / 50) * 3);
      return { z: s.z, x: s.x, squad: s.squad, kills: s.kills, score: score(s), enemies: s.enemies.length };
    };
    expect(play()).toEqual(play());
  });

  it('applies the gate on the side the squad passes through', () => {
    const row = (z: number): GateRow => ({ id: 1, z, left: gate('mul', 2), right: gate('div', 2), taken: null, version: 0 });

    const left = emptyGame();
    left.gateRows.push(row(5));
    runUntil(left, -3, () => left.z > 5);
    expect(left.squad).toBe(DEFAULT_BALANCE.startSquad * 2);

    const right = emptyGame();
    right.gateRows.push(row(5));
    runUntil(right, 3, () => right.z > 5);
    expect(right.squad).toBe(DEFAULT_BALANCE.startSquad / 2);
  });

  it('lets bullets raise a negative gate', () => {
    const s = emptyGame();
    const bad: Gate = { ...gate('add', -5), maxShotGain: 8 };
    s.gateRows.push({ id: 1, z: 20, left: gate('mul', 2), right: bad, taken: null, version: 0 });
    runUntil(s, 3, () => s.z > 20);
    expect(bad.shotGain).toBe(8);
    expect(s.squad).toBe(DEFAULT_BALANCE.startSquad + 3);
  });

  it('ends the run when an enemy overwhelms the squad', () => {
    const s = emptyGame();
    s.enemies.push({ id: 1, kind: 'brute', x: 0, z: 3, hp: 1e6, maxHp: 1e6, active: true, dead: false });
    runUntil(s, 0, () => s.over, 600);
    expect(s.over).toBe(true);
    expect(s.squad).toBe(0);
  });

  it('boosts firepower when a crate is shot open', () => {
    const s = emptyGame();
    s.enemies.push({ id: 1, kind: 'crate', x: 0, z: 25, hp: 5, maxHp: 5, active: false, dead: false });
    runUntil(s, 0, () => s.z > 20);
    expect(s.damageMult).toBe(1 + DEFAULT_BALANCE.crateDamageStep);
  });

  it('plays with the balance it is given', () => {
    const s = createGame(1, setup({}, { ...DEFAULT_BALANCE, startSquad: 25, forwardSpeed: 18 }));
    step(s, 0);
    expect(s.squad).toBe(25);
    expect(s.z).toBe(18 * TICK);
  });
});

describe('upgrades', () => {
  it('start a run with more soldiers and more damage', () => {
    const s = createGame(1, setup({ recruits: 2, firepower: 3 }));
    expect(s.squad).toBe(DEFAULT_BALANCE.startSquad + 2 * DEFAULT_BALANCE.upgrades.recruits.perLevel);
    expect(s.damageMult).toBeCloseTo(1 + 3 * DEFAULT_BALANCE.upgrades.firepower.perLevel);
  });

  it('pay out more coins with bounty', () => {
    expect(coinsFor(1234, setup({}))).toBe(12);
    expect(coinsFor(1234, setup({ bounty: 5 }))).toBe(18);
  });

  it('cost more each level, up to the max', () => {
    for (const id of UPGRADE_IDS) {
      const { maxLevel, baseCost } = DEFAULT_BALANCE.upgrades[id];
      const costs = Array.from({ length: maxLevel }, (_, level) => upgradeCost(DEFAULT_BALANCE, id, level)!);
      expect(costs[0]).toBe(baseCost);
      for (let i = 1; i < maxLevel; i++) expect(costs[i]).toBeGreaterThan(costs[i - 1]!);
      expect(upgradeCost(DEFAULT_BALANCE, id, maxLevel)).toBeNull();
    }
  });

  it('are capped when a max level is lowered after purchase', () => {
    const { upgrades } = DEFAULT_BALANCE;
    const balance = { ...DEFAULT_BALANCE, upgrades: { ...upgrades, recruits: { ...upgrades.recruits, maxLevel: 2 } } };
    expect(startSquad(setup({ recruits: 5 }, balance))).toBe(startSquad(setup({ recruits: 2 })));
  });

  it('read as zero when never bought', () => {
    expect(upgradeLevels(undefined)).toEqual(NO_UPGRADES);
    expect(upgradeLevels({ firepower: 2 })).toEqual({ ...NO_UPGRADES, firepower: 2 });
  });
});

describe('balance', () => {
  /** Picks the better gate of each row; otherwise holds the centre. A stand-in for a decent player. */
  const bot = (seed: number, upgrades: Partial<UpgradeLevels> = {}) => {
    const s = createGame(seed, setup(upgrades));
    while (!s.over && s.tick < 200_000) {
      const next = s.gateRows.find((r) => !r.taken && r.z > s.z);
      const target = next && applyGate(s.squad, next.left) >= applyGate(s.squad, next.right) ? -3 : 3;
      step(s, next ? target : 0);
    }
    return s;
  };

  // A perfect-gate bot currently dies around chunk 36-50 (4-6 minutes). Retune if this starts failing.
  it('lets a decent player beat the first boss, but every run still ends', () => {
    const firstBossZ = DEFAULT_BALANCE.bossEvery * WORLD.chunkLength + 50;
    for (const s of [1, 2, 3].map((seed) => bot(seed))) {
      expect(s.over).toBe(true);
      expect(s.z).toBeGreaterThan(firstBossZ);
      expect(s.z).toBeLessThan(80 * WORLD.chunkLength);
    }
  }, 120_000);

  it('ends every run even with every upgrade maxed', () => {
    const maxed = Object.fromEntries(UPGRADE_IDS.map((id) => [id, DEFAULT_BALANCE.upgrades[id].maxLevel]));
    const s = bot(1, maxed);
    expect(s.over).toBe(true);
    expect(s.tick).toBeLessThan(MAX_RUN_TICKS);
  }, 120_000);
});
