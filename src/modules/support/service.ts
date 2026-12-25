import { trackingSnapshot } from '../tracking/service';
export type DelayReason = 'RESTAURANT_PREPARATION_DELAY' | 'RIDER_ASSIGNMENT_DELAY' | 'RIDER_TRAVEL_DELAY' | 'PAYMENT_DELAY' | 'UNKNOWN';
export function classifyDelay(status: string, payment: string | null, assigned: boolean, elapsedMs: number): DelayReason {
  if (payment !== 'SUCCEEDED' && status === 'PLACED') return 'PAYMENT_DELAY';
  if (elapsedMs < 15 * 60000) return 'UNKNOWN';
  if (status === 'ACCEPTED') return 'RESTAURANT_PREPARATION_DELAY';
  if (status === 'READY' && !assigned) return 'RIDER_ASSIGNMENT_DELAY';
  if (status === 'PICKED_UP') return 'RIDER_TRAVEL_DELAY';
  return 'UNKNOWN';
}
export interface SupportProvider {
  answer(question: string, snapshot: NonNullable<Awaited<ReturnType<typeof trackingSnapshot>>>, reason: DelayReason): Promise<string>;
}
export class DeterministicSupport implements SupportProvider {
  async answer(_question: string, snapshot: NonNullable<Awaited<ReturnType<typeof trackingSnapshot>>>, reason: DelayReason) {
    const location = snapshot.rider ? 'The rider location is available in tracking.' : 'A current rider location is unavailable.';
    const eta = snapshot.estimatedArrival ? 'Estimated arrival: ' + snapshot.estimatedArrival + '.' : 'An arrival estimate is currently unavailable.';
    const delay = reason === 'UNKNOWN' ? 'The reason for any delay is unknown.' : 'The current delay category is ' + reason.toLowerCase().replaceAll('_', ' ') + '.';
    return 'Order status: ' + snapshot.status + '. ' + location + ' ' + eta + ' ' + delay;
  }
}
export async function askSupport(customerId: string, orderId: string, question: string, provider: SupportProvider = new DeterministicSupport()) {
  const snapshot = await trackingSnapshot(orderId, customerId);
  if (!snapshot) return null;
  const last = snapshot.history.at(-1);
  const reason = classifyDelay(snapshot.status, snapshot.paymentStatus, snapshot.assigned, last ? Date.now() - last.createdAt.getTime() : 0);
  return { answer: await provider.answer(question, snapshot, reason), delayReason: reason };
}
