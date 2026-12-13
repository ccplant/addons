import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('uses a Japanese list-first screen with a guided creation flow', async () => {
  const html = await readFile(resolve(root, 'src/index.html'), 'utf8')
  assert.match(html, /<html lang="ja">/)
  assert.match(html, /id="webhook-list"/)
  assert.match(html, /id="open-create"[^>]*>[\s\S]*新規作成/)
  assert.match(html, /id="create-dialog"/)
  assert.match(html, /ステップ 1 \/ 4/)
  assert.match(html, /data-step="1"/)
  assert.match(html, /data-step="2"/)
  assert.match(html, /data-step="3"/)
  assert.match(html, /data-step="4"/)
  assert.match(html, /レビュー設定を作成/)
})

test('keeps creation behind explicit guide navigation', async () => {
  const script = await readFile(resolve(root, 'src/app.js'), 'utf8')
  assert.match(script, /openButtons/)
  assert.match(script, /validateStep\(currentStep\)/)
  assert.match(script, /setStep\(currentStep \+ 1\)/)
  assert.match(script, /レビュー設定を作成しました/)
})
