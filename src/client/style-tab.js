/**
 * 「风格」页面 — 在对话助手入口页里给四类产物分别选风格。
 *
 * 数据来自 GET /assist-suite/style：15 种风格按 5 类分组，4 个场景各带默认值。
 * 保存走 POST：写进 profile 配置的 style.selections，宿主随即换掉系统提示段，
 * 下一次回复就带着新风格。
 */
window.__ModuleLoader__.load({
  id: '@local/assist-style-tab',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'assistStyle'
    const PAGE_ID = 'assist-style'
    const STYLE_PATH = '/assist-suite/style'

    const STRINGS = {
      zh: {
        tabTitle: '风格',
        title: '表达风格预设',
        subtitle: '给四类产物各选一种说话方式；保存后从这里开始生效。',
        loading: '正在读取风格设置…',
        loadFailed: '读取失败',
        retry: '重试',
        scenario: '场景',
        style: '风格',
        save: '保存并生效',
        saving: '保存中…',
        saved: '已保存，下一次回复生效',
        saveFailed: '保存失败',
        unchanged: '没有改动',
        preview: '查看注入的系统提示',
        previewEmpty: '风格已关闭，不会注入任何提示。',
        words: '禁用词',
        checkLine: '检查：已看 {checked} 条回复，命中 {hits} 次，注释废话 {comments} 处',
        checkOff: '检查已关闭',
        persistedNo: '配置未能写入，本次运行有效',
        reset: '恢复默认',
      },
      en: {
        tabTitle: 'Style',
        title: 'Style presets',
        subtitle: 'Pick one voice per artifact. Saving applies it from the next reply on.',
        loading: 'Loading style settings…',
        loadFailed: 'Failed to load',
        retry: 'Retry',
        scenario: 'Scenario',
        style: 'Style',
        save: 'Save and apply',
        saving: 'Saving…',
        saved: 'Saved — active from the next reply',
        saveFailed: 'Save failed',
        unchanged: 'No changes',
        preview: 'Preview the injected system section',
        previewEmpty: 'Styles are off; nothing is injected.',
        words: 'Banned words',
        checkLine: 'Checked {checked} replies, {hits} with banned words, {comments} noisy comments',
        checkOff: 'Check is off',
        persistedNo: 'Not written to config; active for this run only',
        reset: 'Reset to defaults',
      },
    }

    const rowStyle = {
      display: 'grid',
      gridTemplateColumns: 'minmax(160px, 220px) minmax(220px, 1fr)',
      gap: 12,
      alignItems: 'center',
      padding: '12px 0',
      borderBottom: '0.5px solid var(--dsw-alias-border-l1)',
    }
    const labelStyle = { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }
    const nameStyle = { fontSize: 13, color: 'var(--dsw-alias-label-primary)' }
    const hintStyle = { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' }
    const selectStyle = {
      width: '100%',
      minHeight: 30,
      padding: '0 8px',
      borderRadius: 8,
      border: '1px solid var(--dsw-alias-border-l2)',
      background: 'var(--dsw-alias-bg-base)',
      color: 'var(--dsw-alias-label-primary)',
      font: 'inherit',
      fontSize: 12.5,
    }
    const buttonStyle = {
      minHeight: 30,
      padding: '0 14px',
      borderRadius: 8,
      border: '1px solid transparent',
      background: 'var(--dsw-alias-brand-primary)',
      color: 'var(--dsw-alias-bg-base)',
      fontSize: 12.5,
      cursor: 'pointer',
    }
    const ghostStyle = { ...buttonStyle, background: 'transparent', color: 'var(--dsw-alias-label-secondary)', border: '0.5px solid var(--dsw-alias-border-l2)' }

    function useStyleState(t) {
      const [state, setState] = React.useState({ phase: 'loading', data: null, error: '' })
      const load = React.useCallback(async function () {
        setState({ phase: 'loading', data: null, error: '' })
        try {
          const response = await fetch(STYLE_PATH, { credentials: 'same-origin', cache: 'no-store' })
          const payload = await response.json()
          if (!response.ok || payload.ok !== true) throw new Error(payload?.error?.message || 'HTTP ' + response.status)
          setState({ phase: 'ready', data: payload.data, error: '' })
        } catch (error) {
          setState({ phase: 'error', data: null, error: error instanceof Error ? error.message : String(error) })
        }
      }, [])
      React.useEffect(function () { load() }, [load])
      return { state, load }
    }

    function StylePage(props) {
      const t = typeof props?.t === 'function' ? props.t : function (key) { return key }
      const { state, load } = useStyleState(t)
      const [draft, setDraft] = React.useState(null)
      const [phase, setPhase] = React.useState('idle')
      const [note, setNote] = React.useState('')

      React.useEffect(function () {
        if (state.phase === 'ready' && state.data !== null) setDraft({ ...state.data.selections })
      }, [state.phase, state.data])

      if (state.phase === 'loading') {
        return h('section', { style: { padding: '20px 0', color: 'var(--dsw-alias-label-secondary)', fontSize: 13 } }, t('loading'))
      }
      if (state.phase === 'error') {
        return h('section', { style: { display: 'flex', flexDirection: 'column', gap: 10, padding: '20px 0' } },
          h('span', { style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 13 } }, t('loadFailed') + '：' + state.error),
          h('button', { type: 'button', style: ghostStyle, onClick: load }, t('retry')))
      }

      const data = state.data
      const scenarios = data.catalog.scenarios
      const groups = data.catalog.groups
      const changed = draft !== null && scenarios.some(scenario => draft[scenario.id] !== data.selections[scenario.id])

      const save = async function () {
        if (phase === 'saving' || draft === null) return
        setPhase('saving')
        setNote('')
        try {
          const response = await fetch(STYLE_PATH, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ selections: draft }),
          })
          const payload = await response.json()
          if (!response.ok || payload.ok !== true) throw new Error(payload?.error?.message || 'HTTP ' + response.status)
          setPhase('idle')
          setNote(payload.data.persisted === false ? t('persistedNo') : t('saved'))
          load()
        } catch (error) {
          setPhase('idle')
          setNote(t('saveFailed') + '：' + (error instanceof Error ? error.message : String(error)))
        }
      }

      const rows = scenarios.map(function (scenario) {
        return h('div', { key: scenario.id, style: rowStyle },
          h('div', { style: labelStyle },
            h('span', { style: nameStyle }, scenario.name),
            h('span', { style: hintStyle }, scenario.description + ' · ' + scenario.trigger)),
          h('select', {
            style: selectStyle,
            value: (draft ?? data.selections)[scenario.id] ?? scenario.defaultStyle,
            'aria-label': scenario.name + ' ' + t('style'),
            onChange: function (event) {
              const next = { ...(draft ?? data.selections) }
              next[scenario.id] = event.target.value
              setDraft(next)
              setNote('')
            },
          }, groups.map(function (group) {
            return h('optgroup', { key: group.id, label: group.name },
              group.styles.map(function (style) {
                return h('option', { key: style.id, value: style.id, title: style.anchor }, group.name + ' · ' + style.name)
              }))
          })))
      })

      const preview = data.section.text === '' ? t('previewEmpty') : data.section.text
      const words = data.bannedWords.length > 0 ? data.bannedWords.join('、') : '—'

      return h('section', { style: { display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4 } },
        h('header', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
          h('h2', { style: { margin: 0, fontSize: 15, color: 'var(--dsw-alias-label-primary)' } }, t('title')),
          h('p', { style: { margin: 0, fontSize: 12.5, color: 'var(--dsw-alias-label-secondary)' } }, t('subtitle'))),
        h('div', { style: { marginTop: 8 } }, rows),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, paddingTop: 14 } },
          h('button', {
            type: 'button',
            style: { ...buttonStyle, opacity: phase === 'saving' || !changed ? 0.55 : 1, cursor: changed ? 'pointer' : 'default' },
            disabled: phase === 'saving' || !changed,
            onClick: save,
          }, phase === 'saving' ? t('saving') : t('save')),
          h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, note || (changed ? '' : t('unchanged')))),
        h('p', { style: { margin: '10px 0 0', fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' } }, t('words') + '：' + words),
        h('p', { style: { margin: '4px 0 0', fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' } },
          data.check.enabled === false
            ? t('checkOff')
            : t('checkLine').replace('{checked}', String(data.check.checked)).replace('{hits}', String(data.check.hits)).replace('{comments}', String(data.check.commentHits ?? 0))),
        h('details', { style: { marginTop: 12 } },
          h('summary', { style: { cursor: 'pointer', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' } }, t('preview')),
          h('pre', {
            style: {
              margin: '8px 0 0',
              padding: 12,
              borderRadius: 8,
              background: 'var(--dsw-alias-bg-layer-2)',
              color: 'var(--dsw-alias-label-primary)',
              fontSize: 11.5,
              lineHeight: 1.6,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              maxHeight: 320,
              overflow: 'auto',
            },
          }, preview)))
    }

    const pages = []

    return {
      inject: ['locale'],
      pages,
      apply(ctx) {
        if (ctx !== null && typeof ctx === 'object' && ctx.locale !== undefined && typeof ctx.locale.register === 'function') {
          ctx.locale.register(NS, STRINGS)
        }
        pages.push({
          id: PAGE_ID,
          labelKey: 'tabTitle',
          locale: NS,
          component: StylePage,
          props: function () { return {} },
        })
      },
    }
  },
})

