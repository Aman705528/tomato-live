import { Worker } from 'bullmq';
import { redis, db, dispatchQueue, log } from '../services/resources';
import { dispatch, expireOffer, recoverOffers } from '../modules/dispatch/service';
import { sweepOffline } from '../modules/riders/location';
import { z } from 'zod';

export async function startDispatchWorker(): Promise<() => Promise<void>> {
  const worker = new Worker('dispatch', async job => {
    if (job.name === 'dispatch') await dispatch(z.object({ orderId: z.string() }).parse(job.data).orderId);
    else if (job.name === 'expire') await expireOffer(z.object({ offerId: z.string() }).parse(job.data).offerId);
    else throw new Error('Unknown job');
  }, { connection: redis, concurrency: 10 });
  worker.on('failed', (job, err) => log('dispatch.failed', { jobId: job?.id, error: err.message }));
  worker.on('error', err => log('dispatch.error', { error: err.message }));
  async function reconcile() {
    await recoverOffers();
    await sweepOffline();
    const ready = await db.order.findMany({ where: { status: 'READY', assignments: { none: {} }, offers: { none: { status: 'PENDING' } } }, select: { id: true } });
    for (const order of ready) await dispatchQueue.add('dispatch', { orderId: order.id }, {
      jobId: 'ready-' + order.id, attempts: 5, backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true, removeOnFail: true
    });
    const entries = await db.outbox.findMany({ where: { publishedAt: null }, orderBy: { createdAt: 'asc' }, take: 100 });
    for (const entry of entries) {
      if (entry.kind === 'dispatch') await dispatchQueue.add('dispatch', entry.payload, { jobId: 'outbox-' + entry.id, attempts: 5, backoff: { type: 'exponential', delay: 1000 } });
      else if (entry.kind === 'status') {
        const message = JSON.stringify(entry.payload);
        await redis.publish('order:status', message);
        if (entry.payload && typeof entry.payload === 'object' && !Array.isArray(entry.payload) &&
          typeof entry.payload.orderId === 'string') {
          await redis.publish('order:status:' + entry.payload.orderId, message);
        }
      }
      else continue;
      await db.outbox.update({ where: { id: entry.id }, data: { publishedAt: new Date() } });
    }
  }
  try { await worker.waitUntilReady(); }
  catch (error) { await worker.close(); throw error; }
  log('dispatch.started');
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (pending) return;
    pending = reconcile().catch(error => log('reconcile.failed', { error: String(error) }))
      .finally(() => { pending = undefined; });
  }, 2000);
  return async () => {
    clearInterval(timer);
    if (pending) await pending;
    await worker.close();
  };
}
