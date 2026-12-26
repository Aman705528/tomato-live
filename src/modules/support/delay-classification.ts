export type DelayReason =
  | 'RESTAURANT_PREPARATION_DELAY'
  | 'RIDER_ASSIGNMENT_DELAY'
  | 'RIDER_TRAVEL_DELAY'
  | 'PAYMENT_DELAY'
  | 'UNKNOWN';

export function classifyDelay(
  status: string,
  payment: string | null,
  assigned: boolean,
  elapsedMs: number
): DelayReason {
  if (payment !== 'SUCCEEDED' && status === 'PLACED') {
    return 'PAYMENT_DELAY';
  }

  if (elapsedMs < 15 * 60000) {
    return 'UNKNOWN';
  }

  if (status === 'ACCEPTED') {
    return 'RESTAURANT_PREPARATION_DELAY';
  }

  if (status === 'READY' && !assigned) {
    return 'RIDER_ASSIGNMENT_DELAY';
  }

  if (status === 'PICKED_UP') {
    return 'RIDER_TRAVEL_DELAY';
  }

  return 'UNKNOWN';
}