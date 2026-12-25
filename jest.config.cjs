module.exports = {
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/scripts/test-env.cjs'],
  testMatch: ['**/tests/**/*.test.ts'],
  transform: { '^.+\\.tsx?$': ['ts-jest', { tsconfig: { rootDir: '.' } }] }
};
