export const openapi = {
  openapi: '3.0.3',
  info: { title: 'Tomato Live', version: '1.0.0', description: 'Currently available public endpoints.' },
  paths: {
    '/health': { get: { summary: 'Check database and Redis availability', responses: {
      '200': { description: 'Healthy', content: { 'application/json': { schema: { type: 'object', properties: { status: { type: 'string', example: 'ok' } } } } } },
      '503': { description: 'Unavailable' }
    } } },
    '/api/restaurants': { get: { summary: 'List restaurants', parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
      { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0, default: 0 } }
    ], responses: {
      '200': { description: 'Restaurant page', content: { 'application/json': { schema: { type: 'object', properties: {
        restaurants: { type: 'array', items: { $ref: '#/components/schemas/Restaurant' } }, limit: { type: 'integer' }, offset: { type: 'integer' }
      } } } } }, '400': { description: 'Invalid pagination' }
    } } },
    '/api/restaurants/{id}/menu': { get: { summary: 'List available menu items', parameters: [
      { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
    ], responses: {
      '200': { description: 'Restaurant and menu', content: { 'application/json': { schema: { type: 'object', properties: {
        restaurant: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
        items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, price: { type: 'string', example: '12.50' } } } }
      } } } } }, '400': { description: 'Invalid ID' }, '404': { description: 'Restaurant not found' }
    } } }
  },
  components: { schemas: { Restaurant: { type: 'object', properties: {
    id: { type: 'string', format: 'uuid' }, name: { type: 'string' }, lat: { type: 'number' }, lng: { type: 'number' }
  } } } }
};
