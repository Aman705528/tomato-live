import type { Response } from 'express';
import { observeTracking } from './service';
import { streamEvents } from './stream';

export function streamOrderTracking(res: Response, orderId: string, customerId: string): Promise<boolean> {
  return streamEvents(res, emit => observeTracking(orderId, customerId, emit));
}
