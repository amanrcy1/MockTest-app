import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['rules-tests/security.rules.test.mjs'],
  },
})
