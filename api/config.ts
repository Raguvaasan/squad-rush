import { json, route } from '../server/http.js';
import { getBalance } from '../server/remote-config.js';
import type { GameConfig } from '../src/net/protocol.js';

/** Public: the same numbers ship to every player with their run tickets anyway. */
export const GET = route(async () => json({ balance: await getBalance() } satisfies GameConfig));
