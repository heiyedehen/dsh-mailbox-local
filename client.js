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
      btnOn: { padding: '4px 12px', borderRadius: 6, border: '1px solid ' + C.accent, background: C.accent, color: '#fff', fontSize: 12, cursor: 'pointer' },
      input: { flex: 1, minWidth: 240, padding: '4px 8px', border: '1px solid ' + C.line, borderRadius: 6, fontSize: 12, fontFamily: 'inherit' },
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

    function Orders() {
      const [data, setData] = useState(null)
      const [err, setErr] = useState('')
      const [docView, setDocView] = useState(null)
      const [docExpand, setDocExpand] = useState(false)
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
            setPathInput('')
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
      const orders = (data && data.orders) || []
      const group = (s) => orders.filter((o) => o.status === s)

      const saveDir = async (value) => {
        setSavingPath(true)
        try {
          const r = await fetch('/dsh-mailbox.board', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ workOrdersDir: value }),
          })
          const j = await r.json()
          if (j && j.ok) {
            setErr('')
            await loadCfg()
            await load()
          } else setErr(String((j && j.error) || '存不进去'))
        } catch (e) {
          setErr(String((e && e.message) || e))
        } finally {
          setSavingPath(false)
        }
      }

      const newOrder = async () => {
        try {
          const r = await fetch('/dsh-mailbox.orderNew', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({}),
          })
          const j = await r.json()
          if (j && j.ok) {
            setErr('')
            await load()
            setDocView({ file: j.file, text: '' })
            await openDoc(j.file)
          } else setErr(String((j && j.error) || '建不了'))
        } catch (e) {
          setErr(String((e && e.message) || e))
        }
      }

      const openRow = (file) => {
        setDocExpand(false)
        openDoc(file)
      }

      const rowOf = (o) =>
        h('div', { key: o.file, style: { padding: '8px 2px', borderBottom: '1px solid ' + C.line, display: 'flex', flexDirection: 'column', gap: 4 } },
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline' } },
            statusChip(o.status),
            h('div', { style: { flex: 1, lineHeight: 1.55, wordBreak: 'break-word' } }, o.title),
            h('button', { style: S.btnTiny, onClick: () => openRow(o.file) }, '打开'),
          ),
          h('div', { style: { color: C.dim, fontSize: 11, display: 'flex', gap: 10, flexWrap: 'wrap', paddingLeft: 2, alignItems: 'baseline' } },
            h('span', null, '改 ' + fmtTime(o.mtime)),
            h('span', { style: o.hasReceipt ? { color: '#2f9e6e' } : null }, o.hasReceipt ? '有回执' : '没有回执'),
            h('span', { style: { wordBreak: 'break-all' }, title: o.file }, o.file),
          ),
        )

      const block = (label, list, empty) =>
        h('div', { style: S.card },
          h('div', { style: { ...S.dim, marginBottom: 6 } }, label + '（' + list.length + '）'),
          list.length ? h('div', null, list.map(rowOf)) : h('div', { style: S.dim }, empty),
        )

      const docLines = docView ? String(docView.text || '').split(/\r?\n/) : []
      const showAll = docExpand || docLines.length <= 40
      const docShown = showAll ? docView && docView.text : docLines.slice(0, 40).join('\n')

      return h('div', { style: S.wrap },
        h('div', { style: S.row },
          h('div', { style: { fontWeight: 600 } }, '工单看板'),
          h('span', { style: S.chip }, '只读'),
          h('div', { style: { flex: 1 } }),
          h('button', { style: S.btn, onClick: newOrder }, '新建工单'),
          h('button', { style: S.btn, onClick: load }, '刷新'),
        ),
        h('div', { style: { fontSize: 12, color: '#555', lineHeight: 1.7, marginBottom: 10 } },
          '一行一件事；点右边「打开」看全文和回执（Esc 关掉）。',
        ),
        h('div', { style: S.card },
          h('div', { style: { ...S.dim, marginBottom: 6 } }, '工单目录'),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
            h('code', { style: { fontSize: 11, color: C.dim, wordBreak: 'break-all', flex: 1, minWidth: 220 } }, (cfgInfo && cfgInfo.workOrdersDir) || '…'),
          ),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' } },
            h('input', {
              value: pathInput,
              placeholder: (cfgInfo && cfgInfo.defaultWorkOrdersDir) || '留空 = 默认位置',
              onChange: (e) => setPathInput(e.target.value),
              style: S.input,
            }),
            h('button', { style: S.btn, disabled: savingPath, onClick: () => saveDir(pathInput.trim()) }, savingPath ? '保存中…' : '保存'),
            h('button', { style: S.btn, disabled: savingPath, onClick: () => saveDir('') }, '恢复默认'),
          ),
          h('div', { style: { ...S.dim, marginTop: 6 } }, '填一个文件夹的完整路径；留空就用默认位置。面板只读这些文件，不搬它们。'),
          cfgInfo && cfgInfo.path && data && data.board
            ? h('div', { style: { ...S.dim, marginTop: 6 } }, '另有一份老的看板表格：' + cfgInfo.path)
            : null,
        ),
        data
          ? h('div', { style: S.row },
              h('span', { style: S.chipWarn }, '进行中 ' + (c.doing || 0)),
              h('span', { style: S.chip }, '待办 ' + (c.todo || 0)),
              h('span', { style: S.chip }, '搁置 ' + (c.held || 0)),
              h('span', { style: S.chipOk }, '已完成 ' + (c.done || 0)),
            )
          : h('div', { style: S.dim }, '读取中…'),
        err ? h('div', { style: { color: '#c0392b', fontSize: 12, lineHeight: 1.6 } }, err) : null,
        data && data.missing
          ? h('div', { style: S.card },
              h('div', { style: { ...S.dim, marginBottom: 6 } }, '这个目录还不存在'),
              h('div', { style: { fontSize: 12, lineHeight: 1.8 } },
                '工单就是这儿的 markdown 文件：一份一个「工单-.md」，写清要做什么。',
              ),
              h('div', { style: { fontSize: 12, lineHeight: 1.8, color: C.dim } },
                '收工会往里补一节「## 回执」——有回执的工单才算做完，这里会给它标「已完成」。',
              ),
              h('div', { style: { fontSize: 12, lineHeight: 1.8, color: C.dim, marginBottom: 8 } },
                '想放到别处，就在上面「工单目录」填路径；不然点下面按钮，它会把目录建出来。',
              ),
              h('button', { style: S.btnOn, onClick: newOrder }, '新建第一条工单'),
            )
          : null,
        orders.length
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
              block('进行中', group('进行中'), '没有正在做的'),
              block('待办', group('待办'), '没有待办的'),
              block('搁置', group('搁置'), '没有搁置的'),
              block('已完成', group('已完成'), '还没有完成的'),
            )
          : data && !data.missing
            ? h('div', { style: { ...S.dim, marginTop: 6 } }, '这个目录里还没有「工单*.md」。上面点「新建工单」就能开一份。')
            : null,
        docView
          ? h('div', { style: { position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(10,14,22,0.86)', display: 'flex', flexDirection: 'column', padding: '46px 18px 18px', gap: 10 } },
              h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', color: '#cfd8e3', fontSize: 12 } },
                h('span', { style: { flex: 1, wordBreak: 'break-all' } }, docView.file + '（Esc 或点「关闭」）'),
                docLines.length > 40 && !docExpand
                  ? h('button', { style: S.btn, onClick: () => setDocExpand(true) }, '展开全文（共 ' + docLines.length + ' 行）')
                  : null,
                h('button', { style: S.btn, onClick: () => setDocView(null) }, '关闭'),
              ),
              h('pre', { style: { flex: 1, margin: 0, overflow: 'auto', background: '#0f1620', color: '#dbe4ee', border: '1px solid #2a3644', borderRadius: 6, padding: 12, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, docShown),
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
