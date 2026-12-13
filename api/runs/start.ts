import { requirePlayer } from '../../server/auth.js';
import { getDb } from '../../server/db.js';
import { json, route } from '../../server/http.js';
import { startRun } from '../../server/players.js';
import { getBalance } from '../../server/remote-config.js';

export const POST = route(async (request) => {
  const player = await requirePlayer(request);
  const [db, balance] = await Promise.all([getDb(), getBalance()]);
  return json(await startRun(db, player, balance));
});
