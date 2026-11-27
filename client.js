// 同机信箱 · 设置页：工单看板（只读）
// 看板由 toolkit/work-orders.mjs 生成；这里只读它，不写。
window.__ModuleLoader__.load({
  id: 'dsh-mailbox-local',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo } = React

    const C = {
      text: '#1c2430',
      dim: '#6b7785',
      line: '#e3e8ef',
      accent: '#2563eb',
      ok: '#0f9d58',
      warn: '#b26a00',
      bg: '#fff',
      soft: '#f7f9fc',
    }
    const S = {
      wrap: { display: 'flex', flexDirection: 'column', gap: 12, color: C.text, fontSize: 13, fontFamily: 'inherit' },
      row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
      card: { border: '1px solid ' + C.line, borderRadius: 10, padding: '12px 14px', background: C.bg },
      chip: { display: 'inline-block', padding: '1px 8px', borderRadius: 999, background: C.soft, color: C.dim, fontSize: 11, border: '1px solid ' + C.line },
      chipWarn: { display: 'inline-block', padding: '1px 8px', borderRadius: 999, background: '#fff4e5', color: C.warn, fontSize: 11, border: '1px solid #f0dcc0' },
      chipOk: { display: 'inline-block', padding: '1px 8px', borderRadius: 999, background: '#eaf7ef', color: C.ok, fontSize: 11, border: '1px solid #cfe9d8' },
      dim: { color: C.dim, fontSize: 12 },
      btn: { padding: '4px 10px', borderRadius: 6, border: '1px solid ' + C.line, background: C.bg, color: C.text, fontSize: 12, cursor: 'pointer' },
      btnTiny: { padding: '1px 7px', borderRadius: 5, border: '1px solid ' + C.line, background: C.bg, color: C.accent, fontSize: 11, cursor: 'pointer' },
    }

    const ts = (v) => (typeof v === 'number' ? v : Date.parse(String(v || '')) || 0)
    const fmtTime = (ms) => {
      if (!ms) return '—'
      const d = new Date(ms)
      const p = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }

    function statusChip(s) {
      if (s === '进行中') return h('span', { style: S.chipWarn }, s)
      if (s === '已完成') return h('span', { style: S.chipOk }, s)
      return h('span', { style: S.chip }, s || '—')
    }

    function parseBoard(text) {
      const rows = []
      for (const line of String(text || '').split(/\r?\n/)) {
        if (!line.startsWith('|')) continue
        if (/^\|[\s:|-]+\|$/.test(line.replace(/ /g, ''))) continue
        const cells = line.split('|').slice(1, -1).map((s) => s.trim().replace(/`/g, ''))
        if (!cells.length) continue
        if (cells[0] === '状态') continue
        rows.push({ status: cells[0] || '', title: cells[1] || '', receipt: cells[2] || '', changed: cells[3] || '', file: cells[4] || '' })
      }
      return rows
    }

    function Orders() {
      const [data, setData] = useState(null)
      const [err, setErr] = useState('')
      const [docView, setDocView] = useState(null)
      const [cfgInfo, setCfgInfo] = useState(null)
      const [pathInput, setPathInput] = useState('')
      const [savingPath, setSavingPath] = useState(false)

      const load = async () => {
        try {
          const r = await fetch('/dsh-mailbox.orders', { cache: 'no-store' })
          const j = await r.json()
          if (j && j.ok) setData(j)
          else setErr(String((j && j.error) || '读取失败'))
        } catch (e) {
          setErr(String((e && e.message) || e))
        }
      }
      const loadCfg = async () => {
        try {
          const r = await fetch('/dsh-mailbox.board', { cache: 'no-store' })
          const j = await r.json()
          if (j && j.ok) {
            setCfgInfo(j)
            setPathInput(j.source === 'override' ? j.override : '')
          }
        } catch {}
      }
      useEffect(() => {
        load()
        loadCfg()
      }, [])

      // 原文浮层开着时，Esc 只关浮层：用 window 捕获阶段拦下来，别让它冒泡到设置面板把整个插件页关掉
      useEffect(() => {
        if (!docView) return undefined
        const onKey = (e) => {
          if (e.key !== 'Escape' && e.key !== 'Esc') return
          e.preventDefault()
          e.stopPropagation()
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation()
          setDocView(null)
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [docView])

      const savePath = async (value) => {
        setSavingPath(true)
        try {
          const r = await fetch('/dsh-mailbox.board', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ordersFile: value }),
          })
          const j = await r.json()
          if (j && j.ok) {
            setErr('')
            await loadCfg()
            await load()
          } else {
            setErr(String((j && j.error) || '存不进去'))
          }
        } catch (e) {
          setErr(String((e && e.message) || e))
        } finally {
          setSavingPath(false)
        }
      }

      const openDoc = async (file) => {
        if (!file) return
        try {
          const r = await fetch('/dsh-mailbox.order?file=' + encodeURIComponent(file), { cache: 'no-store' })
          const j = await r.json()
          if (j && j.ok) setDocView({ file, text: j.text })
          else setErr(String((j && j.error) || '读不到原文'))
        } catch (e) {
          setErr(String((e && e.message) || e))
        }
      }

      const c = (data && data.counts) || {}
      const rows = data ? parseBoard(data.text) : []
      const group = (s) => rows.filter((r) => r.status === s)

      const table = (list, empty) =>
        list.length
          ? h('div', { style: { display: 'flex', flexDirection: 'column' } },
              list.map((r) =>
                h('div', { key: r.title + r.file, style: { padding: '7px 2px', borderBottom: '1px solid ' + C.line, display: 'flex', flexDirection: 'column', gap: 3 } },
                  h('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline' } },
                    statusChip(r.status),
                    h('div', { style: { flex: 1, whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: 1.5 } }, r.title),
                  ),
                  h('div', { style: { color: C.dim, fontSize: 11, display: 'flex', gap: 10, flexWrap: 'wrap', paddingLeft: 2, alignItems: 'baseline' } },
                    h('span', null, '改动 ' + ((r.changed || '').slice(0, 16) || '—')),
                    r.receipt ? h('span', null, '回执 ' + r.receipt) : null,
                    h('span', { style: { wordBreak: 'break-all' }, title: r.file }, r.file),
                    r.file ? h('button', { style: S.btnTiny, onClick: () => openDoc(r.file) }, '原文') : null,
                  ),
                )),
            )
          : h('div', { style: S.dim }, empty)

      const block = (label, list, empty) =>
        h('div', { style: S.card },
          h('div', { style: { ...S.dim, marginBottom: 6 } }, label + '（' + list.length + '）'),
          table(list, empty),
        )

      return h('div', { style: S.wrap },
        h('div', { style: S.row },
          h('div', { style: { fontWeight: 600 } }, '工单看板'),
          h('span', { style: S.chip }, '只读'),
          h('div', { style: { flex: 1 } }),
          h('button', { style: S.btn, onClick: load }, '刷新'),
        ),
        h('div', { style: { fontSize: 12, color: '#555', lineHeight: 1.7, marginBottom: 10 } },
          '一行一件事；点右边「原文」看那一份的全文（Esc 关掉）。',
        ),
        h('div', { style: S.card },
          h('div', { style: { ...S.dim, marginBottom: 6 } }, '看板文件'),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            h('code', { style: { fontSize: 11, color: C.dim, wordBreak: 'break-all', flex: 1, minWidth: 220 } }, (cfgInfo && cfgInfo.path) || '…'),
            h('span', { style: S.chip },
              cfgInfo && cfgInfo.source === 'override' ? '面板里改的' : cfgInfo && cfgInfo.source === 'config' ? '插件配置' : '默认位置'),
          ),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' } },
            h('input', {
              value: pathInput,
              placeholder: (cfgInfo && cfgInfo.defaultPath) || '留空 = 默认位置',
              onChange: (e) => setPathInput(e.target.value),
              style: { flex: 1, minWidth: 240, padding: '4px 8px', border: '1px solid ' + C.line, borderRadius: 6, fontSize: 12, fontFamily: 'inherit' },
            }),
            h('button', { style: S.btn, disabled: savingPath, onClick: () => savePath(pathInput.trim()) }, savingPath ? '保存中…' : '保存'),
            h('button', { style: S.btn, disabled: savingPath, onClick: () => savePath('') }, '恢复默认'),
          ),
          h('div', { style: { ...S.dim, marginTop: 6 } }, '填一个 .md 的完整路径；留空就用默认位置。改完立刻生效。'),
        ),
        data
          ? h('div', { style: S.row },
              h('span', { style: S.chipWarn }, '进行中 ' + (c.doing || 0)),
              h('span', { style: S.chip }, '待办 ' + (c.todo || 0)),
              h('span', { style: S.chipOk }, '已完成 ' + (c.done || 0)),
              h('span', { style: S.dim }, '更新于 ' + fmtTime(data.at)),
            )
          : h('div', { style: S.dim }, '读取中…'),
        err
          ? h('div', { style: { color: '#c0392b', fontSize: 12, lineHeight: 1.6 } },
              err,
              data && data.file ? h('div', { style: { color: C.dim } }, '期望的位置：' + data.file) : null,
              h('div', { style: { color: C.dim } }, '把 work-orders 生成的 markdown 放到上面这个位置，或在插件配置里把 ordersFile 指过去。'),
            )
          : null,
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
          block('进行中', group('进行中'), '没有正在做的'),
          block('待办', group('待办'), '没有待办的'),
          block('搁置', group('搁置'), '没有搁置的'),
          block('已完成', group('已完成'), '还没有完成的'),
        ),
        docView
          ? h('div', { style: { position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(10,14,22,0.86)', display: 'flex', flexDirection: 'column', padding: 18, gap: 10 } },
              h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', color: '#cfd8e3', fontSize: 12 } },
                h('span', { style: { flex: 1, wordBreak: 'break-all' } }, docView.file + '（Esc 或点「关闭」）'),
                h('button', { style: S.btn, onClick: () => setDocView(null) }, '关闭'),
              ),
              h('pre', { style: { flex: 1, margin: 0, overflow: 'auto', background: '#0f1620', color: '#dbe4ee', border: '1px solid #2a3644', borderRadius: 6, padding: 12, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, docView.text),
            )
          : null,
      )
    }

    function Boundary() {
      try {
        return h(Orders)
      } catch (e) {
        return h('div', { style: { padding: 14, color: '#c0392b', fontSize: 12 } }, '工单看板出错了：' + String((e && e.message) || e))
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        slots.inject('settings.section', () =>
          slots.register({ name: 'settings.section', id: 'dsh-mailbox-local', order: 70, label: '工单看板' }, () => h(Boundary)),
        )
      },
    }
  },
})
