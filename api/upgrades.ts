import { requirePlayer } from '../server/auth.js';
import { getDb } from '../server/db.js';
import { json, readJson, route } from '../server/http.js';
import { buyUpgrade } from '../server/players.js';
import { getBalance } from '../server/remote-config.js';

export const POST = route(async (request) => {
  const player = await requirePlayer(request);
  const [db, balance, body] = await Promise.all([getDb(), getBalance(), readJson(request)]);
  return json(await buyUpgrade(db, player, balance, body));
});
