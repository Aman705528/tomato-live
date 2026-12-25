import { db, redis } from '../../services/resources';
import { z } from 'zod';
export const locationSchema = z.object({
  lat: z.number().min(-85.05112878).max(85.05112878),
  lng: z.number().min(-180).max(180),
  timestamp: z.string().datetime()
});
const GEO = 'riders:geo';
const PINGS = 'riders:pings';
export async function ingestLocation(riderId: string, input: z.infer<typeof locationSchema>): Promise<boolean> {
  const parsed = locationSchema.safeParse(input);
  if (!parsed.success) return false;
  input = parsed.data;
  const time = Date.parse(input.timestamp);
  const now = Date.now();
  if (time > now + 5000 || time < now - 60000) return false;
  const rider = await db.rider.findUnique({ where: { id: riderId }, select: { id: true } });
  if (!rider) throw new Error('Rider not found');
  // Compare timestamps and update coordinates atomically across processes.
  const result = await redis.eval(
    'local old=redis.call("ZSCORE",KEYS[2],ARGV[1]); if old and tonumber(old)>=tonumber(ARGV[4]) then return 0 end; redis.call("GEOADD",KEYS[1],ARGV[2],ARGV[3],ARGV[1]); redis.call("ZADD",KEYS[2],ARGV[4],ARGV[1]); local event=cjson.encode({id=ARGV[1],lng=tonumber(ARGV[2]),lat=tonumber(ARGV[3]),timestamp=tonumber(ARGV[4])}); redis.call("PUBLISH","rider:location",event); redis.call("PUBLISH","rider:location:"..ARGV[1],event); return 1',
    2, GEO, PINGS, riderId, input.lng, input.lat, time);
  if (result !== 1) return false;
  // Online state is a coarse durable flag. Ping freshness is authoritative in Redis.
  await db.rider.updateMany({ where: { id: riderId, online: false }, data: { online: true } });
  return true;
}
export async function isFresh(riderId: string): Promise<boolean> {
  const stamp = await redis.zscore(PINGS, riderId);
  return stamp !== null && Number(stamp) > Date.now() - 60000;
}
export async function sweepOffline(): Promise<void> {
  const stale = await redis.zrangebyscore(PINGS, 0, Date.now() - 60000);
  for (const id of stale) {
    // Remove only if the ping is still stale.
    const removed = await redis.eval('local s=redis.call("ZSCORE",KEYS[2],ARGV[1]); if s and tonumber(s)<=tonumber(ARGV[2]) then redis.call("ZREM",KEYS[2],ARGV[1]); redis.call("ZREM",KEYS[1],ARGV[1]); return 1 end; return 0', 2, GEO, PINGS, id, Date.now() - 60000);
    if (removed === 1) {
      await db.rider.updateMany({ where: { id }, data: { online: false } });
      // A new ping may have arrived between removing the old position and
      // updating PostgreSQL. Restore the flag if that happened.
      if (await isFresh(id)) await db.rider.updateMany({ where: { id }, data: { online: true } });
    }
  }
}
export async function nearby(lat: number, lng: number, radiusKm: number): Promise<Array<{ id: string; km: number }>> {
  const rows = await redis.call('GEORADIUS', GEO, String(lng), String(lat), String(radiusKm), 'km', 'WITHDIST', 'ASC') as Array<[string, string]>;
  return rows.map(([id, distance]) => ({ id, km: Number(distance) }));
}
export async function coordinates(id: string): Promise<{ lat: number; lng: number; timestamp: string } | null> {
  if (!await isFresh(id)) return null;
  const [pos, stamp] = await Promise.all([redis.geopos(GEO, id), redis.zscore(PINGS, id)]);
  const point = pos[0];
  if (!point || !stamp) return null;
  return { lng: Number(point[0]), lat: Number(point[1]), timestamp: new Date(Number(stamp)).toISOString() };
}
