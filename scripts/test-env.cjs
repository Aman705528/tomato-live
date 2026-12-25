// Test processes use separate local services even when .env is loaded.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://tomato:tomato@localhost:5433/tomato_test';
process.env.REDIS_URL = process.env.TEST_REDIS_URL || 'redis://localhost:6380';
process.env.NODE_ENV = 'test';
