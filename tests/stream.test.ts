import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import { streamEvents } from '../src/modules/tracking/stream';

class ResponseStub extends EventEmitter {
  setHeader = jest.fn();
  flushHeaders = jest.fn();
  write = jest.fn(() => true);
  destroy = jest.fn(() => { this.emit('close'); });
  asResponse() { return this as unknown as Response; }
}

test('streams the initial snapshot and releases the subscription on disconnect', async () => {
  const response = new ResponseStub();
  const release = jest.fn(async () => {});
  let publish: (value: { status: string }) => void = () => {};
  const opened = await streamEvents<{ status: string }>(response.asResponse(), async emit => {
    publish = emit;
    emit({ status: 'READY' });
    return release;
  });
  expect(opened).toBe(true);
  expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'text/event-stream; charset=utf-8');
  expect(response.write).toHaveBeenCalledWith('event: tracking\ndata: {"status":"READY"}\n\n');
  publish({ status: 'DELIVERED' });
  expect(response.write).toHaveBeenCalledTimes(2);
  response.emit('close');
  response.emit('close');
  publish({ status: 'READY' });
  expect(release).toHaveBeenCalledTimes(1);
  expect(response.write).toHaveBeenCalledTimes(2);
});

test('does not start a stream for a missing source', async () => {
  const response = new ResponseStub();
  expect(await streamEvents(response.asResponse(), async () => null)).toBe(false);
  expect(response.flushHeaders).not.toHaveBeenCalled();
});

test('releases a subscription if the client disconnects during setup', async () => {
  const response = new ResponseStub();
  const release = jest.fn(async () => {});
  const opened = await streamEvents(response.asResponse(), async () => {
    response.emit('close');
    return release;
  });
  expect(opened).toBe(true);
  expect(release).toHaveBeenCalledTimes(1);
  expect(response.flushHeaders).not.toHaveBeenCalled();
});

test('closes a slow connection instead of buffering indefinitely', async () => {
  const response = new ResponseStub();
  response.write.mockReturnValue(false);
  const release = jest.fn(async () => {});
  await streamEvents(response.asResponse(), async emit => {
    emit('READY');
    return release;
  });
  expect(response.destroy).toHaveBeenCalledTimes(1);
  expect(release).toHaveBeenCalledTimes(1);
});
