import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { Queue } from 'bullmq';
import { config } from '../config';
export const db = new PrismaClient();
export const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
export const dispatchQueue = new Queue('dispatch', { connection: redis });
export async function closeResources(): Promise<void> {
  await dispatchQueue.close();
  await redis.quit();
  await db.$disconnect();
}
export function log(event: string, fields: Record<string, unknown> = {}): void {
  process.stdout.write(JSON.stringify({ time: new Date().toISOString(), event, ...fields }) + '\n');
}
