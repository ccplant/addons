import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('publishes the least-privilege ccplant permission manifest', async () => {
  const manifest = JSON.parse(await readFile(resolve(root, 'src/.well-known/ccplant-addon.json'), 'utf8'))
  assert.deepEqual(manifest, {
    version: 1,
    permissions: {
      capabilities: ['session-profiles.read', 'webhooks.read', 'webhooks.create'],
      tag_policy: { visible_keys: ['repository'] },
    },
  })
})
