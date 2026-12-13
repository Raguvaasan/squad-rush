/**
 * The world's shape. The renderer, the steering input and the replay encoding are built around these, so they
 * never change at runtime.
 */
export const WORLD = {
  roadHalfWidth: 4,
  chunkLength: 60,
  maxSquad: 9999,
  maxRenderedSoldiers: 300,
  soldierSpacing: 0.28,
  maxSquadRadius: 2.6,
} as const;

/**
 * Every tuning number, at its default. The server can override any of them from Firebase Remote Config
 * (server/remote-config.ts) and hands the result to the client with each run ticket, so both sims agree.
 */
export const DEFAULT_BALANCE = {
  forwardSpeed: 9,
  lateralSpeed: 16,

  startSquad: 10,
  /** Enemy HP one soldier absorbs on contact: a 25 HP enemy that reaches the squad kills 3 soldiers. */
  soldierHp: 10,

  fireInterval: 0.1,
  dpsPerSoldier: 10,
  maxBulletsPerVolley: 12,
  bulletSpeed: 45,
  bulletRange: 34,

  /** Enemy HP multiplier per chunk. Exponential, while gates and crates grow linearly, so every run ends. */
  difficultyGrowth: 1.15,
  bossEvery: 8,
  activateDistance: 42,

  enemies: {
    grunt: { hp: 10, speed: 2.2, steer: 1.6, radius: 0.35, score: 10 },
    brute: { hp: 60, speed: 1.6, steer: 1.0, radius: 0.6, score: 50 },
    boss: { hp: 450, speed: 1.2, steer: 0.9, radius: 1.6, score: 500 },
    crate: { hp: 40, speed: 0, steer: 0, radius: 0.5, score: 20 },
  },
  /** Added, not multiplied: compounding crates would grow as fast as the enemies and runs would never end. */
  crateDamageStep: 0.25,

  /** Coins the server awards per verified run: one per this many points. */
  pointsPerCoin: 100,

  gate: {
    doubleChance: 0.08,
    /** Damage needed to raise a shootable (+/-) gate by one point, before the difficulty multiplier. */
    damagePerPoint: 25,
    maxShotGainBase: 3,
    maxShotGainPerChunk: 0.5,
  },

  /** Bought with coins. Level n+1 costs baseCost × costGrowthⁿ; each level adds perLevel to the effect. */
  upgrades: {
    /** Extra soldiers at the start of a run. */
    recruits: { maxLevel: 10, baseCost: 30, costGrowth: 1.5, perLevel: 3 },
    /** Extra damage, as a fraction of the base: 0.1 is +10%. */
    firepower: { maxLevel: 10, baseCost: 40, costGrowth: 1.5, perLevel: 0.1 },
    /** Extra coins per run, as a fraction of the base. */
    bounty: { maxLevel: 10, baseCost: 50, costGrowth: 1.5, perLevel: 0.1 },
  },
} as const;

type Tunable<T> = { readonly [K in keyof T]: T[K] extends number ? number : Tunable<T[K]> };

/** The shape of DEFAULT_BALANCE, with any numbers. */
export type Balance = Tunable<typeof DEFAULT_BALANCE>;
