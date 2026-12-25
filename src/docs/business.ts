import { openapi } from './openapi';

const id = { type: 'string', format: 'uuid' };
const json = (schema: object) => ({ 'application/json': { schema } });
const pathId = { name: 'id', in: 'path', required: true, schema: id };
const offerId = { name: 'offerId', in: 'path', required: true, schema: id };
const reply = (description: string, schema: object = { type: 'object' }) => ({ description, content: json(schema) });
const body = (schema: object) => ({ required: true, content: json(schema) });
const errors = { '400': reply('Invalid request'), '404': reply('Not found'), '409': reply('Conflict') };
const order = { type: 'object', properties: { id, status: { type: 'string' }, total: { type: 'number' } } };
const trackingEvent = {
  type: 'object',
  required: ['id', 'status', 'assigned', 'rider', 'estimatedArrival', 'history', 'paymentStatus'],
  properties: {
    id, status: { type: 'string', enum: ['PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED'] },
    assigned: { type: 'boolean' },
    rider: { nullable: true, type: 'object', properties: {
      lat: { type: 'number' }, lng: { type: 'number' }, timestamp: { type: 'string', format: 'date-time' }
    } },
    estimatedArrival: { nullable: true, type: 'string', format: 'date-time' },
    history: { type: 'array', items: { type: 'object', properties: {
      status: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }
    } } },
    paymentStatus: { nullable: true, type: 'string', enum: ['PENDING','SUCCEEDED','FAILED'] }
  }
};
const delayReason = { type: 'string', enum: [
  'RESTAURANT_PREPARATION_DELAY', 'RIDER_ASSIGNMENT_DELAY', 'RIDER_TRAVEL_DELAY', 'PAYMENT_DELAY', 'UNKNOWN'
] };
export const businessOpenapi = {
  ...openapi,
  info: { ...openapi.info, description: 'Public and business API endpoints.' },
  paths: {
    ...openapi.paths,
    '/api/orders': { post: {
      summary: 'Create an order',
      parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', maxLength: 128 } }],
      requestBody: body({ type: 'object', required: ['restaurantId', 'destinationLat', 'destinationLng', 'items'], properties: {
        restaurantId: id, destinationLat: { type: 'number', minimum: -90, maximum: 90 },
        destinationLng: { type: 'number', minimum: -180, maximum: 180 },
        items: { type: 'array', minItems: 1, items: { type: 'object', required: ['menuItemId', 'quantity'], properties: {
          menuItemId: id, quantity: { type: 'integer', minimum: 1, maximum: 100 }
        } } }
      } }), responses: { '201': reply('Created', order), ...errors }
    } },
    '/api/orders/{id}': { get: { summary: 'Get an order', parameters: [pathId], responses: { '200': reply('Order', order), ...errors } } },
    '/api/orders/{id}/status': { post: {
      summary: 'Transition an order', parameters: [pathId],
      requestBody: body({ type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED'] } } }),
      responses: { '200': reply('Updated order', order), ...errors }
    } },
    '/api/orders/{id}/track': { get: {
      summary: 'Stream tracking events', description: 'SSE events use event: tracking and JSON data containing the TrackingEvent schema. Heartbeats are sent every 15 seconds.',
      parameters: [pathId], responses: { '200': {
        description: 'Event stream',
        content: { 'text/event-stream': { schema: { type: 'string' }, 'x-sse-event-schema': { $ref: '#/components/schemas/TrackingEvent' } } }
      }, ...errors }
    } },
    '/api/riders/{id}/location': { post: {
      summary: 'Send a rider location', parameters: [pathId],
      requestBody: body({ type: 'object', required: ['lat','lng','timestamp'], properties: {
        lat: { type: 'number', minimum: -85.05112878, maximum: 85.05112878 },
        lng: { type: 'number', minimum: -180, maximum: 180 }, timestamp: { type: 'string', format: 'date-time' }
      } }), responses: { '200': reply('Location processing result', { type: 'object', properties: { accepted: { type: 'boolean' } } }), ...errors }
    } },
    '/api/riders/{id}/offers': { get: {
      summary: 'List pending offers', parameters: [pathId], responses: { '200': reply('Offers', {
        type: 'object', properties: { offers: { type: 'array', items: { type: 'object', properties: { offer_id: id, order_id: id } } } }
      }), ...errors }
    } },
    '/api/riders/{id}/offers/{offerId}/accept': { post: {
      summary: 'Accept an offer', parameters: [pathId, offerId], responses: { '200': reply('Accepted'), ...errors }
    } },
    '/api/riders/{id}/offers/{offerId}/reject': { post: {
      summary: 'Reject an offer', parameters: [pathId, offerId], responses: { '204': { description: 'Processed' }, ...errors }
    } },
    '/api/support/ask': { post: {
      summary: 'Ask about an order', requestBody: body({ type: 'object', required: ['orderId','question'], properties: {
        orderId: id, question: { type: 'string', minLength: 1, maxLength: 1000 }
      } }), responses: { '200': reply('Support answer', { type: 'object', required: ['answer','delayReason'], properties: {
        answer: { type: 'string' }, delayReason
      } }), ...errors }
    } }
  },
  components: {
    ...openapi.components,
    schemas: { ...openapi.components.schemas, TrackingEvent: trackingEvent, DelayReason: delayReason }
  }
};
