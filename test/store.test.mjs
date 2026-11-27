import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as store from '../lib/store.js'

const fresh = async () => {
  const root = await mkdtemp(join(tmpdir(), 'mb-'))
  await store.ensure(root)
  return root
}

test('发一封、列出来、读出正文', async () => {
  const root = await fresh()
  const sent = await store.send({ from: '工作鱼', to: '主对话', kind: 'task', ref: '工单-X', text: '回执写了吗？' }, root)
  assert.equal(sent.ok, true)
  const listed = await store.list({ to: '主对话' }, root)
  assert.equal(listed.count, 1)
  assert.equal(listed.items[0].from, '工作鱼')
  assert.equal(listed.items[0].kind, 'task')
  assert.equal(listed.items[0].ref, '工单-X')
  const one = await store.read(sent.id, root)
  assert.equal(one.body, '回执写了吗？')
  assert.equal(one.box, 'inbox')
})

test('to 为空或正文为空要报错', async () => {
  const root = await fresh()
  await assert.rejects(() => store.send({ from: 'A', to: '', text: 'x' }, root), /to/)
  await assert.rejects(() => store.send({ from: 'A', to: 'B', text: '  ' }, root), /正文/)
  await assert.rejects(() => store.send({ from: '', to: 'B', text: 'x' }, root), /from/)
})

test('done 搬一次成功，第二次说已经收下（抢锁语义）', async () => {
  const root = await fresh()
  const sent = await store.send({ from: 'A', to: 'B', text: '一' }, root)
  const first = await store.done(sent.id, root)
  assert.equal(first.moved, true)
  const second = await store.done(sent.id, root)
  assert.equal(second.ok, true)
  assert.equal(second.moved, false)
  assert.equal(second.box, 'done')
  const inbox = await store.list({}, root)
  assert.equal(inbox.count, 0)
  const doneBox = await store.list({ box: 'done' }, root)
  assert.equal(doneBox.count, 1)
})

test('过期把老信挪进 expired', async () => {
  const root = await fresh()
  const sent = await store.send({ from: 'A', to: 'B', text: '老信' }, root)
  const p = join(root, 'inbox', sent.id + '.md')
  const past = (Date.now() - 30 * 3600 * 1000) / 1000
  await writeFile(p, await (await import('node:fs/promises')).readFile(p, 'utf8'), 'utf8')
  const { utimes } = await import('node:fs/promises')
  await utimes(p, past, past)
  const res = await store.expire({ hours: 24 }, root)
  assert.equal(res.moved.length, 1)
  const expired = await store.list({ box: 'expired' }, root)
  assert.equal(expired.count, 1)
})

test('list 按收件人过滤，另可按发件人过滤', async () => {
  const root = await fresh()
  await store.send({ from: '工作鱼', to: '主对话', text: 'a' }, root)
  await store.send({ from: '主对话', to: '工作鱼', text: 'b' }, root)
  await store.send({ from: '看画面', to: '主对话', text: 'c' }, root)
  const mine = await store.list({ to: '主对话' }, root)
  assert.equal(mine.count, 2)
  const theirs = await store.list({ to: '工作鱼' }, root)
  assert.equal(theirs.count, 1)
  const sentBy = await store.list({ from: '工作鱼' }, root)
  assert.equal(sentBy.count, 1)
})

test('文件名排序即时间序，id 可只给前缀', async () => {
  const root = await fresh()
  const a = await store.send({ from: 'A', to: 'B', text: '1' }, root)
  await new Promise((r) => setTimeout(r, 1100))
  const b = await store.send({ from: 'A', to: 'B', text: '2' }, root)
  const listed = await store.list({}, root)
  assert.deepEqual(listed.items.map((m) => m.id), [b.id, a.id])
  const byPrefix = await store.read(a.id.slice(0, 14), root)
  assert.equal(byPrefix.body, '1')
})

test('sweepTmp 清掉半截文件', async () => {
  const root = await fresh()
  await writeFile(join(root, 'inbox', 'x.md.tmp'), 'half', 'utf8')
  const gone = await store.sweepTmp(root)
  assert.deepEqual(gone, ['x.md.tmp'])
  const names = await readdir(join(root, 'inbox'))
  assert.deepEqual(names, [])
})

test('setMeta 改文件头、正文一字不动', async () => {
  const root = await fresh()
  const sent = await store.send({ from: 'A', to: 'B', kind: 'task', ref: '工单-X', text: '第一行\n第二行' }, root)
  await store.setMeta(sent.id, { status: 'undeliverable', note: '找不到收件人：C' }, root)
  const one = await store.read(sent.id, root)
  assert.equal(one.status, 'undeliverable')
  assert.equal(one.note, '找不到收件人：C')
  assert.equal(one.body, '第一行\n第二行')
  assert.equal(one.from, 'A')
  assert.equal(one.ref, '工单-X')
  await store.setMeta(sent.id, { status: 'delivered', note: '' }, root)
  const two = await store.read(sent.id, root)
  assert.equal(two.status, 'delivered')
  assert.equal(two.note, '')
})

test('done 之后可以补写 doneAt', async () => {
  const root = await fresh()
  const sent = await store.send({ from: 'A', to: 'B', text: 'x' }, root)
  await store.done(sent.id, root)
  const at = store.stamp()
  await store.setMeta(sent.id, { status: 'done', doneAt: at }, root)
  const one = await store.read(sent.id, root)
  assert.equal(one.box, 'done')
  assert.equal(one.status, 'done')
  assert.equal(one.doneAt, at)
})
