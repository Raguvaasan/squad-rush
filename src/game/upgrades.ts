import { DEFAULT_BALANCE, WORLD, type Balance } from './balance.js';
import type { RunSetup } from './types.js';

export type UpgradeId = keyof Balance['upgrades'];
export type UpgradeLevels = Record<UpgradeId, number>;

export const UPGRADE_IDS = Object.keys(DEFAULT_BALANCE.upgrades) as UpgradeId[];

export const NO_UPGRADES: UpgradeLevels = { recruits: 0, firepower: 0, bounty: 0 };

/** How a run starts when there's no server: offline, or before the first ticket arrives. */
export const DEFAULT_SETUP: RunSetup = { balance: DEFAULT_BALANCE, upgrades: NO_UPGRADES };

export const isUpgradeId = (value: unknown): value is UpgradeId => UPGRADE_IDS.includes(value as UpgradeId);

/** Levels as stored, with anything missing (players from before the shop) at 0. */
export function upgradeLevels(stored: Partial<UpgradeLevels> | undefined): UpgradeLevels {
  return Object.fromEntries(UPGRADE_IDS.map((id) => [id, stored?.[id] ?? 0])) as UpgradeLevels;
}

/** Price of the next level, or null at max. A loop rather than `**`, like difficulty(), so client and server agree. */
export function upgradeCost(balance: Balance, id: UpgradeId, level: number): number | null {
  const spec = balance.upgrades[id];
  if (level >= spec.maxLevel) return null;
  let cost = spec.baseCost;
  for (let i = 0; i < level; i++) cost *= spec.costGrowth;
  return Math.round(cost);
}

/** Lowering a max level in Remote Config caps players who already bought past it. */
const effectiveLevel = (setup: RunSetup, id: UpgradeId): number =>
  Math.min(setup.upgrades[id], setup.balance.upgrades[id].maxLevel);

const bonus = (setup: RunSetup, id: UpgradeId): number => effectiveLevel(setup, id) * setup.balance.upgrades[id].perLevel;

export const startSquad = (setup: RunSetup): number =>
  Math.min(WORLD.maxSquad, Math.round(setup.balance.startSquad + bonus(setup, 'recruits')));

export const startDamage = (setup: RunSetup): number => 1 + bonus(setup, 'firepower');

export const coinMultiplier = (setup: RunSetup): number => 1 + bonus(setup, 'bounty');

export const coinsFor = (score: number, setup: RunSetup): number =>
  Math.floor((score / setup.balance.pointsPerCoin) * coinMultiplier(setup));
