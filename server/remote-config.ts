import { importPKCS8, SignJWT } from 'jose';
import { DEFAULT_BALANCE, type Balance } from '../src/game/balance.js';

/** The Remote Config parameter holding balance overrides, as JSON: `{"forwardSpeed": 10, "enemies": {"boss": {"hp": 600}}}`. */
export const BALANCE_PARAMETER = 'balance';
/** How long a warm function instance keeps its copy. A change published in the console reaches new runs within this. */
const CACHE_MS = 60_000;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.remoteconfig';

/** Values the sim can't run with otherwise: a fireInterval of 0 would fire forever, a fractional bossEvery never. */
const WHOLE = new Set(['startSquad', 'bossEvery', 'maxBulletsPerVolley', 'maxLevel']);
const ABOVE_ZERO = new Set(['startSquad', 'bossEvery', 'maxBulletsPerVolley', 'fireInterval', 'soldierHp', 'pointsPerCoin']);

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id: string;
}

interface RemoteConfigParameter {
  defaultValue?: { value?: string; useInAppDefault?: boolean };
}

interface RemoteConfigTemplate {
  parameters?: Record<string, RemoteConfigParameter>;
  parameterGroups?: Record<string, { parameters?: Record<string, RemoteConfigParameter> }>;
}

let cached: { balance: Promise<Balance>; at: number } | null = null;
let accessToken: { value: string; email: string; expiresAt: number } | null = null;

/**
 * The balance new runs are played with: the defaults, plus any overrides from Remote Config when
 * FIREBASE_SERVICE_ACCOUNT is set. If Remote Config can't be reached, the last good balance stays in use.
 */
export function getBalance(): Promise<Balance> {
  const account = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!account) return Promise.resolve(DEFAULT_BALANCE);
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    const previous = cached?.balance ?? Promise.resolve(DEFAULT_BALANCE);
    cached = {
      at: Date.now(),
      balance: loadBalance(account).catch((err: unknown) => {
        console.error('Remote Config unavailable; keeping the previous balance.', err);
        return previous;
      }),
    };
  }
  return cached.balance;
}

/** Fetches the Remote Config template and applies its overrides. Uncached; getBalance() is what routes use. */
export async function loadBalance(serviceAccountJson: string): Promise<Balance> {
  const account = parseServiceAccount(serviceAccountJson);
  const projectId = process.env.VITE_FIREBASE_PROJECT_ID || account.project_id;
  const response = await fetch(`https://firebaseremoteconfig.googleapis.com/v1/projects/${projectId}/remoteConfig`, {
    headers: { Authorization: `Bearer ${await getAccessToken(account)}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Remote Config answered ${response.status}: ${await response.text()}`);

  const raw = findParameter((await response.json()) as RemoteConfigTemplate)?.defaultValue?.value;
  if (raw === undefined) return DEFAULT_BALANCE;
  let overrides: unknown;
  try {
    overrides = JSON.parse(raw);
  } catch {
    console.warn(`Remote Config "${BALANCE_PARAMETER}" is not valid JSON; using the defaults.`);
    return DEFAULT_BALANCE;
  }
  const { balance, problems } = applyOverrides(overrides);
  if (problems.length > 0) console.warn(`Remote Config "${BALANCE_PARAMETER}" ignored: ${problems.join('; ')}`);
  return balance;
}

/**
 * Layers overrides onto the defaults. Anything that isn't a known key with a sensible number is skipped and reported,
 * so a typo in the console can't break the game.
 */
export function applyOverrides(overrides: unknown): { balance: Balance; problems: string[] } {
  const problems: string[] = [];
  const merge = (base: Record<string, unknown>, over: unknown, path: string): Record<string, unknown> => {
    if (!isObject(over)) {
      problems.push(`${path || 'the value'} should be an object`);
      return base;
    }
    const out = { ...base };
    for (const [key, value] of Object.entries(over)) {
      const at = path ? `${path}.${key}` : key;
      const current = base[key];
      if (!Object.hasOwn(base, key)) {
        problems.push(`${at} is not a tuning value`);
      } else if (typeof current !== 'number') {
        out[key] = merge(current as Record<string, unknown>, value, at);
      } else if (isValidNumber(key, value)) {
        out[key] = value;
      } else {
        problems.push(`${at} can't be ${JSON.stringify(value)}`);
      }
    }
    return out;
  };
  return { balance: merge(DEFAULT_BALANCE, overrides, '') as unknown as Balance, problems };
}

function isValidNumber(key: string, value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return false;
  if (WHOLE.has(key) && !Number.isInteger(value)) return false;
  return !ABOVE_ZERO.has(key) || value > 0;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The parameter may sit at the top level or inside a parameter group. Conditions are ignored: everyone gets the default value. */
function findParameter(template: RemoteConfigTemplate): RemoteConfigParameter | undefined {
  return (
    template.parameters?.[BALANCE_PARAMETER] ??
    Object.values(template.parameterGroups ?? {})
      .map((group) => group.parameters?.[BALANCE_PARAMETER])
      .find(Boolean)
  );
}

function parseServiceAccount(json: string): ServiceAccount {
  const account = JSON.parse(json) as Partial<ServiceAccount>;
  if (!account.client_email || !account.private_key || !account.project_id) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT must be a service account key file (JSON)');
  }
  // Some hosts store the key with its newlines escaped twice.
  return { ...account, private_key: account.private_key.replace(/\\n/g, '\n') } as ServiceAccount;
}

/** Google's OAuth flow for service accounts: a signed JWT traded for an hour-long access token. */
async function getAccessToken(account: ServiceAccount): Promise<string> {
  if (accessToken && accessToken.email === account.client_email && Date.now() < accessToken.expiresAt) {
    return accessToken.value;
  }
  const assertion = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(account.client_email)
    .setAudience(TOKEN_URL)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(await importPKCS8(account.private_key, 'RS256'));
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`Google sign-in for Remote Config failed (${response.status}): ${await response.text()}`);
  const { access_token, expires_in } = (await response.json()) as { access_token: string; expires_in: number };
  // Refresh a minute early, so a token never expires mid-request.
  accessToken = { value: access_token, email: account.client_email, expiresAt: Date.now() + (expires_in - 60) * 1000 };
  return access_token;
}
