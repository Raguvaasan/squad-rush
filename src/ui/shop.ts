import type { RunSetup } from '../game/types';
import { coinMultiplier, startDamage, startSquad, UPGRADE_IDS, upgradeCost, type UpgradeId } from '../game/upgrades';
import type { Online } from '../net/online';
import type { Profile } from '../net/protocol';
import { byId, messageOf } from './dom';

interface UpgradeInfo {
  name: string;
  /** The effect at a setup, e.g. "130%"; shown with `unit` as "130% → 140% damage". */
  value: (setup: RunSetup) => string;
  unit: string;
}

const percent = (x: number): string => `${Math.round(x * 100)}%`;

const UPGRADES: Record<UpgradeId, UpgradeInfo> = {
  recruits: { name: 'Recruits', value: (s) => String(startSquad(s)), unit: 'soldiers at the start' },
  firepower: { name: 'Firepower', value: (s) => percent(startDamage(s)), unit: 'damage' },
  bounty: { name: 'Bounty', value: (s) => percent(coinMultiplier(s)), unit: 'coins per run' },
};

interface Row {
  level: HTMLElement;
  effect: HTMLElement;
  buy: HTMLButtonElement;
  cost: number | null;
}

/** The upgrades dialog: spends coins on levels that every later run starts with. */
export class ShopUi {
  private readonly dialog = byId<HTMLDialogElement>('shop');
  private readonly coins = byId('shop-coins');
  private readonly status = byId('shop-status');
  private readonly rows = {} as Record<UpgradeId, Row>;
  private online: Online | null = null;
  private busy = false;

  constructor(private readonly onProfile: (profile: Profile) => void) {
    const list = byId('shop-list');
    for (const id of UPGRADE_IDS) {
      const row = this.createRow(id);
      list.append(row.element);
      this.rows[id] = row;
    }
    for (const button of document.querySelectorAll('[data-shop]')) {
      button.addEventListener('click', () => this.open());
    }
  }

  attach(online: Online): void {
    this.online = online;
  }

  private open(): void {
    if (!this.online) return;
    this.status.textContent = '';
    this.render();
    this.dialog.showModal();
  }

  private createRow(id: UpgradeId): Row & { element: HTMLLIElement } {
    const element = document.createElement('li');
    const info = document.createElement('div');
    const title = document.createElement('p');
    title.className = 'upgrade-name';
    const level = document.createElement('span');
    level.className = 'upgrade-level';
    title.append(UPGRADES[id].name, ' ', level);
    const effect = document.createElement('p');
    effect.className = 'upgrade-effect';
    info.append(title, effect);

    const buy = document.createElement('button');
    buy.type = 'button';
    buy.className = 'buy';
    buy.addEventListener('click', () => void this.buy(id));
    element.append(info, buy);
    return { element, level, effect, buy, cost: null };
  }

  /**
   * Updates the rows in place rather than rebuilding them, so keyboard focus stays on the button just pressed.
   * Unaffordable buttons are aria-disabled rather than disabled for the same reason.
   */
  private render(): void {
    const online = this.online!;
    const setup = online.setup();
    const { coins } = online.profile;
    this.coins.textContent = coins.toLocaleString();

    for (const id of UPGRADE_IDS) {
      const row = this.rows[id];
      const info = UPGRADES[id];
      const level = setup.upgrades[id];
      const max = setup.balance.upgrades[id].maxLevel;
      row.cost = upgradeCost(setup.balance, id, level);
      row.level.textContent = `${Math.min(level, max)}/${max}`;

      if (row.cost === null) {
        row.effect.textContent = `${info.value(setup)} ${info.unit}`;
        row.buy.textContent = 'MAX';
        row.buy.setAttribute('aria-label', `${info.name} is at the top level`);
      } else {
        const next = info.value({ ...setup, upgrades: { ...setup.upgrades, [id]: level + 1 } });
        row.effect.textContent = `${info.value(setup)} → ${next} ${info.unit}`;
        row.buy.textContent = `${row.cost.toLocaleString()} coins`;
        row.buy.setAttribute('aria-label', `Buy ${info.name} level ${level + 1} for ${row.cost.toLocaleString()} coins`);
      }
      row.buy.setAttribute('aria-disabled', String(row.cost === null || row.cost > coins));
    }
  }

  private async buy(id: UpgradeId): Promise<void> {
    const online = this.online;
    const { cost } = this.rows[id];
    if (!online || this.busy || cost === null || cost > online.profile.coins) return;
    this.busy = true;
    this.status.textContent = '';
    try {
      await online.buy(id, cost);
    } catch (err) {
      this.status.textContent = messageOf(err);
    } finally {
      this.busy = false;
      this.onProfile(online.profile);
      this.render();
    }
  }
}
