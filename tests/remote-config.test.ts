import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BALANCE } from '../src/game/balance';
import { applyOverrides, BALANCE_PARAMETER, getBalance, loadBalance } from '../server/remote-config';

describe('applyOverrides', () => {
  it('layers nested overrides onto the defaults without touching them', () => {
    const { balance, problems } = applyOverrides({ forwardSpeed: 11, enemies: { boss: { hp: 900 } } });
    expect(problems).toEqual([]);
    expect(balance.forwardSpeed).toBe(11);
    expect(balance.enemies.boss).toEqual({ ...DEFAULT_BALANCE.enemies.boss, hp: 900 });
    expect(balance.enemies.grunt).toEqual(DEFAULT_BALANCE.enemies.grunt);
    expect(DEFAULT_BALANCE.forwardSpeed).toBe(9);
    expect(DEFAULT_BALANCE.enemies.boss.hp).toBe(450);
  });

  it('skips and reports anything the sim could not run with', () => {
    const { balance, problems } = applyOverrides({
      forwardSpeed: 'fast',
      lateralSpeed: -1,
      fireInterval: 0,
      bossEvery: 2.5,
      startSquad: 12,
      typo: 3,
      enemies: { grunt: 5, dragon: { hp: 1 } },
      upgrades: { recruits: { maxLevel: 20 } },
    });
    expect(problems).toEqual([
      'forwardSpeed can\'t be "fast"',
      "lateralSpeed can't be -1",
      "fireInterval can't be 0",
      "bossEvery can't be 2.5",
      'typo is not a tuning value',
      'enemies.grunt should be an object',
      'enemies.dragon is not a tuning value',
    ]);
    expect(balance).toEqual({
      ...DEFAULT_BALANCE,
      startSquad: 12,
      upgrades: { ...DEFAULT_BALANCE.upgrades, recruits: { ...DEFAULT_BALANCE.upgrades.recruits, maxLevel: 20 } },
    });
  });

  it('ignores a value that is not an object at all', () => {
    expect(applyOverrides([1, 2])).toEqual({ balance: DEFAULT_BALANCE, problems: ['the value should be an object'] });
  });
});

describe('loadBalance', () => {
  const email = 'balance-reader@squad-rush-rc.iam.gserviceaccount.com';
  const projectId = 'squad-rush-rc';
  const templateUrl = `https://firebaseremoteconfig.googleapis.com/v1/projects/${projectId}/remoteConfig`;
  let account: string;
  let publicKey: CryptoKey;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    publicKey = pair.publicKey;
    account = JSON.stringify({ client_email: email, private_key: await exportPKCS8(pair.privateKey), project_id: projectId });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** Plays Google's token endpoint and the Remote Config API, checking what the server sends to each. */
  function serveTemplate(template: unknown) {
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', '');
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        const form = new URLSearchParams(String(init?.body));
        expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
        const { payload } = await jwtVerify(form.get('assertion')!, publicKey, { issuer: email, audience: url });
        expect(payload.scope).toBe('https://www.googleapis.com/auth/firebase.remoteconfig');
        return Response.json({ access_token: 'token-1', expires_in: 3600 });
      }
      if (url === templateUrl) {
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer token-1');
        return Response.json(template);
      }
      return new Response('Not found', { status: 404 });
    });
  }

  const parameter = (value: string) => ({ defaultValue: { value }, valueType: 'JSON' });

  it('reads overrides from the balance parameter', async () => {
    serveTemplate({ parameters: { [BALANCE_PARAMETER]: parameter('{"startSquad": 15, "gate": {"doubleChance": 0.2}}') } });
    const balance = await loadBalance(account);
    expect(balance.startSquad).toBe(15);
    expect(balance.gate).toEqual({ ...DEFAULT_BALANCE.gate, doubleChance: 0.2 });
  });

  it('finds the parameter inside a parameter group', async () => {
    serveTemplate({ parameterGroups: { Tuning: { parameters: { [BALANCE_PARAMETER]: parameter('{"bossEvery": 6}') } } } });
    expect((await loadBalance(account)).bossEvery).toBe(6);
  });

  it.each([
    ['there is no balance parameter', { parameters: { other: parameter('{}') } }],
    ['the parameter uses the in-app default', { parameters: { [BALANCE_PARAMETER]: { defaultValue: { useInAppDefault: true } } } }],
    ['the parameter is not JSON', { parameters: { [BALANCE_PARAMETER]: parameter('forwardSpeed=10') } }],
  ])('uses the defaults when %s', async (_, template) => {
    serveTemplate(template);
    expect(await loadBalance(account)).toEqual(DEFAULT_BALANCE);
  });

  it('fails loudly on a bad service account, so getBalance keeps the last good balance', async () => {
    await expect(loadBalance('{"client_email": "x"}')).rejects.toThrow('service account');
  });
});

describe('getBalance', () => {
  it('uses the defaults when Remote Config is not set up', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT', '');
    expect(await getBalance()).toBe(DEFAULT_BALANCE);
    vi.unstubAllEnvs();
  });
});
