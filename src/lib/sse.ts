import { EventEmitter } from 'node:events';

export const events = new EventEmitter();
events.setMaxListeners(1000);

export function publish(coopId: string, type: string, data: unknown) {
  events.emit(coopId, { type, data, at: new Date().toISOString() });
}
