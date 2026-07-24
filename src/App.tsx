import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, BookOpen, Check, ChevronDown, Clock3, FolderPlus, Library, Maximize2, Minus,
  MoonStar, RefreshCw, Search, Settings, SlidersHorizontal, Sparkles, Sun, Trash2, X,
} from 'lucide-react'
import type { AiConfig, IndexProgress, LibraryBookView, LibraryView } from './types'
import { languageGroup } from './libraryPresentation'
import Reader from './components/Reader'
import { readingLabel, readReadingState, readStoredValue, writeReadingState, writeStoredValue } from './readingState'

type View = 'library' | 'maintenance' | 'settings'
type SortMode = 'recent' | 'modified' | 'title' | 'author' | 'year' | 'size' | 'format'

const emptySnapshot: LibraryView = { schemaVersion: 5, books: [], issues: [], indexedAt: '', roots: [], stats: { total: 0, readable: 0, analyzed: 0, unanalyzed: 0, candidate: 0, reference: 0, deferred: 0, missing: 0, reacquire: 0 } }

const BOOKSTORE_CATEGORIES = ['全部图书', '文学小说', '心理与成长', '哲学与思想', '历史与社会', '商业与管理', '科学与技术', '计算机与人工智能', '艺术与设计', '生活与健康', '教育与学习', '其他']

function normal(value: unknown) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase().replace(/[\s\-_—–·:：,，.。'"“”‘’()[\]【】]/g, '')
}

function errorMessage(reason: unknown) {
  return (reason instanceof Error ? reason.message : String(reason || '发生了未知错误')).replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
}

function bookstoreCategory(book: LibraryBookView) {
  const text = normal([book.title, book.altTitle, book.category, ...book.tags].join(' '))
  const rules: Array<[string, RegExp]> = [
    ['计算机与人工智能', /人工智能|计算机|编程|程序|软件|算法|数据|机器学习|深度学习|ai|computer|software|programming|algorithm|machinelearning|cyber|security/],
    ['心理与成长', /心理|情绪|认知|人格|创伤|关系|沟通|成长|自我|儿童发展|孩子|习惯|专注|深度工作|关键对话|掌控谈话|adhd|psycholog|emotion|cognitive|therapy|trauma|relationship|habit|meditation/],
    ['哲学与思想', /哲学|伦理|思想|逻辑|宗教|意义|禅|美学|思考|沉思|存在主义|苏菲的世界|philosoph|ethic|logic|religion|theology|spiritual/],
    ['历史与社会', /历史|社会|政治|法律|文化|人类学|传播|战争|政策|法治|刑法|犯罪|贫穷|公共|history|sociolog|politic|law|culture|anthropolog|war|governance|roman|labour|industry|strike/],
    ['商业与管理', /商业|管理|经济|金融|投资|营销|组织|领导|创业|会计|品牌|谈判|精益|产品开发|okr|business|management|econom|finance|invest|marketing|leadership|accounting|emprendedor|administracion|product/],
    ['科学与技术', /科学|物理|化学|生物|数学|医学|工程|宇宙|土壤|园艺|星空|太阳能|science|physics|chemistry|biology|mathemat|engineering|medicine|soil|solar|statistics/],
    ['艺术与设计', /艺术|设计|建筑|摄影|电影|音乐|绘画|写作|创意|用户体验|视觉思维|art|design|architect|photo|cinema|music|writing|rigging/],
    ['生活与健康', /生活|健康|饮食|运动|旅行|家庭|育儿|烹饪|武术|太极|形意|咏春|八卦掌|健身|营养|料理|咖啡|跑步|拳术|health|food|fitness|travel|parenting|cooking|nutrition|garden/],
    ['教育与学习', /教育|学习|教学|课程|考试|语言|教材|辞海|百科|education|learning|teaching|language|pedagog|textbook|manual|guide/],
    ['文学小说', /文学|小说|诗歌|散文|传记|故事|诗经|唐诗|宋词|词话|人间词话|纳兰|鲁迅|徐霞客|作家|fiction|novel|poetry|literature|biograph|story|classic/],
  ]
  return rules.find(([, rule]) => rule.test(text))?.[0] || '其他'
}

function titleRank(title: string) {
  const first = title.normalize('NFKC').replace(/^[\s《〈“‘「『【\[\(#¡¿]+/, '').charAt(0)
  if (/\p{Script=Han}/u.test(first)) return 0
  if (/\p{L}/u.test(first)) return 1
  return 2
}

function WindowBar() {
  return <div className="window-bar"><div className="drag-zone"><span className="window-mark">栖</span><b>栖读</b><em>MY READING ROOM</em></div><div className="window-actions"><button aria-label="最小化" onClick={() => window.quietShelf.windowAction('minimize')}><Minus/></button><button aria-label="最大化" onClick={() => window.quietShelf.windowAction('maximize')}><Maximize2/></button><button aria-label="关闭" className="close" onClick={() => window.quietShelf.windowAction('close')}><X/></button></div></div>
}

function HoverCard({ book }: { book: LibraryBookView }) {
  return <div className="hover-card"><strong>{book.title}</strong><span>{book.author || '作者未登记'}</span><span>{[book.publisher, book.year].filter(Boolean).join(' · ') || '出版信息未登记'}</span><span>{bookstoreCategory(book)} · {book.format}</span><span>{book.fileSize ? `${(book.fileSize / 1024 / 1024).toFixed(1)} MB` : '本地文件'}</span></div>
}

function LibraryPage({ snapshot, openBook, addRoot }: { snapshot: LibraryView; openBook: (book: LibraryBookView) => void; addRoot: () => void }) {
  const [query, setQuery] = useState('')
  const deferred = useDeferredValue(query)
  const [category, setCategory] = useState('全部图书')
  const [format, setFormat] = useState('全部格式')
  const [language, setLanguage] = useState('全部语言')
  const [sort, setSort] = useState<SortMode>('title')
  const [filtersOpen, setFiltersOpen] = useState(() => readStoredValue('qread:filters-open', 'true') !== 'false')
  const [visible, setVisible] = useState(240)
  const readable = useMemo(() => snapshot.books.filter(book => book.readable), [snapshot.books])
  const readingStates = useMemo(() => new Map(readable.map(book => [book.id, readReadingState(book.id)])), [readable])
  const recentlyRead = useMemo(() => readable
    .map(book => ({ book, state: readingStates.get(book.id) }))
    .filter((item): item is { book: LibraryBookView; state: NonNullable<ReturnType<typeof readReadingState>> } => Boolean(item.state?.updatedAt))
    .sort((a, b) => b.state.updatedAt - a.state.updatedAt), [readable, readingStates])
  const categoryCounts = useMemo(() => readable.reduce<Record<string, number>>((counts, book) => {
    const item = bookstoreCategory(book); counts[item] = (counts[item] || 0) + 1; return counts
  }, {}), [readable])
  const languages = ['全部语言', '中文', '英语', '其他语言']
  const books = useMemo(() => {
    const needle = normal(deferred)
    const list = readable.filter(book => {
      const haystack = normal([book.title, book.altTitle, book.author, book.publisher, book.isbn, book.year, book.category, book.language, ...book.tags].join(' '))
      return (!needle || haystack.includes(needle))
        && (category === '全部图书' || bookstoreCategory(book) === category)
        && (format === '全部格式' || book.format === format)
        && (language === '全部语言' || languageGroup(book) === language)
    })
    return list.sort((a, b) => {
      if (sort === 'recent') return (readingStates.get(b.id)?.updatedAt || 0) - (readingStates.get(a.id)?.updatedAt || 0) || a.title.localeCompare(b.title, 'zh-CN')
      if (sort === 'modified') return (b.fileModified || 0) - (a.fileModified || 0) || a.title.localeCompare(b.title, 'zh-CN')
      if (sort === 'author') return (a.author || '未知').localeCompare(b.author || '未知', 'zh-CN') || a.title.localeCompare(b.title, 'zh-CN')
      if (sort === 'year') return (b.year || '').localeCompare(a.year || '') || a.title.localeCompare(b.title, 'zh-CN')
      if (sort === 'size') return (b.fileSize || 0) - (a.fileSize || 0) || a.title.localeCompare(b.title, 'zh-CN')
      if (sort === 'format') return a.format.localeCompare(b.format) || a.title.localeCompare(b.title, 'zh-CN')
      return titleRank(a.title) - titleRank(b.title) || a.title.localeCompare(b.title, 'zh-CN', { numeric: true })
    })
  }, [readable, deferred, category, format, language, sort, readingStates])

  useEffect(() => setVisible(240), [deferred, category, format, language, sort])
  useEffect(() => { writeStoredValue('qread:filters-open', String(filtersOpen)) }, [filtersOpen])

  return <div className="library-page">
    <header className="library-heading"><div><span className="eyebrow">MY READING ROOM</span><h1>我的书房</h1><p>按常见书店分类整理，只展示现在能够打开阅读的书。</p></div><button className="add-library" onClick={addRoot}><FolderPlus/>选择书库目录</button></header>
    {recentlyRead.length > 0 && <section className="continue-reading"><div className="continue-heading"><span><Clock3/>继续阅读</span><em>会自动记住上次打开的书和阅读位置</em></div><div className="continue-list">{recentlyRead.slice(0, 4).map(({ book, state }) => <button key={book.id} onClick={() => openBook(book)}><strong>{book.title}</strong><span>{readingLabel(state)}</span><em>{new Date(state.updatedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</em></button>)}</div></section>}
    <div className="library-tools">
      <div className="search-box"><Search/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索书名、作者、出版社或 ISBN"/><kbd>Ctrl K</kbd></div>
      <button className={filtersOpen ? 'tool-button active' : 'tool-button'} onClick={() => setFiltersOpen(value => !value)}><SlidersHorizontal/>筛选</button>
      <label className="sort-control"><span>排序</span><select value={sort} onChange={event => setSort(event.target.value as SortMode)}><option value="recent">最近阅读</option><option value="modified">文件更新时间</option><option value="title">书名（字母 / 拼音）</option><option value="author">作者</option><option value="year">出版年份</option><option value="size">文件大小</option><option value="format">文件格式</option></select><ChevronDown/></label>
    </div>
    {filtersOpen && <div className="filter-drawer"><label><span>格式</span><select value={format} onChange={event => setFormat(event.target.value)}>{['全部格式','PDF','TXT','MARKDOWN','HTML'].map(value => <option key={value}>{value}</option>)}</select></label><label><span>语言</span><select value={language} onChange={event => setLanguage(event.target.value)}>{languages.map(value => <option key={value}>{value}</option>)}</select></label><button onClick={() => { setFormat('全部格式'); setLanguage('全部语言'); setCategory('全部图书') }}>清除筛选</button></div>}
    <div className="library-body">
      <aside className="category-rail"><div className="category-title">分类浏览</div>{BOOKSTORE_CATEGORIES.map(item => <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}><span>{item}</span><em>{item === '全部图书' ? readable.length : (categoryCounts[item] || 0)}</em></button>)}</aside>
      <section className="book-results">
        <div className="results-heading"><div><strong>{category}</strong><span>{books.length} 本</span></div><p>{query ? `正在搜索“${query}”` : '书名按当前排序清楚排列'}</p></div>
        <div className="book-grid">{books.slice(0, visible).map(book => <button key={book.id} className="book-tile" onClick={() => openBook(book)}><span>{book.title}</span><HoverCard book={book}/></button>)}</div>
        {!books.length && <div className="empty-library"><BookOpen/><strong>这里暂时没有书</strong><span>可以清除筛选，或添加一个新的本地书库。</span></div>}
        {books.length > visible && <button className="load-more" onClick={() => setVisible(value => value + 240)}>再显示 {Math.min(240, books.length - visible)} 本</button>}
      </section>
    </div>
  </div>
}

function Maintenance({ snapshot, refresh, cancelRefresh, refreshing, progress, addRoot, error }: { snapshot: LibraryView; refresh: () => void; cancelRefresh: () => void; refreshing: boolean; progress: IndexProgress | null; addRoot: () => void; error: string }) {
  const unavailable = snapshot.stats.total - snapshot.stats.readable
  const progressText = progress?.phase === 'structured-catalog'
    ? `正在读取结构化资料库${progress.rootName ? ` · ${progress.rootName}` : ''}`
    : progress?.phase === 'files'
      ? `已检查 ${progress.inspected.toLocaleString()} 项，发现 ${progress.scanned.toLocaleString()} 个文件${progress.rootName ? ` · ${progress.rootName}` : ''}`
      : '正在汇总书库索引'
  return <div className="plain-page"><header className="plain-heading"><div><span className="eyebrow">LIBRARY CARE</span><h1>书库整理</h1><p>先选择你希望读取的书库目录；栖读只扫描已选目录，不会自行扩展到其他磁盘位置。</p></div><div className="header-actions"><button className="text-button" onClick={addRoot}><FolderPlus/>选择目录</button>{refreshing ? <button className="minor-button" onClick={cancelRefresh}><X/>停止扫描</button> : <button className="primary-button" onClick={refresh}><RefreshCw/>重新扫描书库</button>}</div></header>
    {error && <div className="maintenance-error" role="alert"><AlertTriangle/>{error}</div>}
    {refreshing && <div className="index-progress" role="status"><RefreshCw className="spin"/><div><strong>书库正在后台整理</strong><span>{progressText}</span></div></div>}
    <div className="maintenance-summary"><div><strong>{snapshot.stats.readable}</strong><span>可以直接阅读</span></div><div><strong>{unavailable}</strong><span>只有书目信息、没有正文</span></div><div><strong>{snapshot.issues.filter(issue => issue.level !== 'info').length}</strong><span>需要留意的问题</span></div></div>
    <section className="maintenance-section"><h2>正在读取的目录</h2><p>栖读只建立索引，不修改这些文件。</p><div className="root-list">{snapshot.roots.map(root => <div key={root.id}><Check/><span>{root.name}</span><em>{root.kind === 'structured' ? '结构化 · 只读' : '只读'}</em></div>)}</div></section>
    <section className="maintenance-section"><h2>扫描记录</h2><p>无法打开、路径失效或格式未接入的情况会明确留在这里。</p><div className="issue-list">{snapshot.issues.map((issue, index) => <div key={`${issue.title}-${index}`} data-level={issue.level}><AlertTriangle/><div><strong>{issue.title}</strong><p>{issue.detail}</p>{issue.path && <code>{issue.path}</code>}</div></div>)}</div></section>
  </div>
}

const AI_PRESETS: Array<{ id: string; label: string; provider: AiConfig['provider']; endpoint: string; model: string }> = [
  { id: 'openai', label: 'OpenAI', provider: 'openai', endpoint: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4.1-mini' },
  { id: 'deepseek', label: 'DeepSeek', provider: 'openai', endpoint: 'https://api.deepseek.com/chat/completions', model: 'deepseek-chat' },
  { id: 'qwen', label: '通义千问', provider: 'openai', endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-plus' },
  { id: 'zhipu', label: '智谱 GLM', provider: 'openai', endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-flash' },
  { id: 'moonshot', label: 'Kimi', provider: 'openai', endpoint: 'https://api.moonshot.cn/v1/chat/completions', model: 'moonshot-v1-8k' },
  { id: 'anthropic', label: 'Claude', provider: 'anthropic', endpoint: 'https://api.anthropic.com/v1/messages', model: 'claude-sonnet-4-5' },
  { id: 'gemini', label: 'Gemini', provider: 'gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', model: 'gemini-2.5-flash' },
  { id: 'local', label: '本机模型', provider: 'openai', endpoint: 'http://127.0.0.1:1234/v1/chat/completions', model: 'local-model' },
]

function SettingsPage({ theme, setTheme, snapshot, onLibrary }: { theme: string; setTheme: (value: string) => void; snapshot: LibraryView; onLibrary: (value: LibraryView) => void }) {
  const [config, setConfig] = useState<AiConfig>({ enabled: false, provider: 'openai', endpoint: '', model: '', hasKey: false, endpointApproved: false })
  const [key, setKey] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const saveRevision = useRef(0)
  const skipInitialSave = useRef(true)
  const save = useCallback(async (options: { apiKey?: string; clearApiKey?: boolean } = {}) => {
    const revision = ++saveRevision.current
    setSaving(true)
    setSaveError('')
    try {
      const saved = await window.quietShelf.saveAiConfig({ enabled: config.enabled, provider: config.provider, endpoint: config.endpoint, model: config.model, apiKey: options.apiKey || undefined, clearApiKey: options.clearApiKey })
      if (revision === saveRevision.current) { setConfig(saved); if (options.apiKey) setKey('') }
    }
    catch (reason) { if (revision === saveRevision.current) setSaveError(`设置没有保存：${errorMessage(reason)}`) }
    finally { if (revision === saveRevision.current) setSaving(false) }
  }, [config.enabled, config.provider, config.endpoint, config.model])
  useEffect(() => {
    let active = true
    window.quietShelf.getAiConfig().then(value => { if (active) { setConfig(value); setLoaded(true) } }).catch(reason => { if (active) setSaveError(`无法读取现有设置：${errorMessage(reason)}`) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!loaded) return
    if (skipInitialSave.current) { skipInitialSave.current = false; return }
    const timer = window.setTimeout(() => { void save() }, 350)
    return () => window.clearTimeout(timer)
  }, [config.enabled, config.provider, config.endpoint, config.model, loaded, save])
  const addRoot = async () => {
    try { const result = await window.quietShelf.chooseRoot(); if (result) onLibrary(result) }
    catch (reason) { setSaveError(`无法添加书库：${errorMessage(reason)}`) }
  }
  const removeRoot = async (id: string, kind: 'structured' | 'custom') => {
    try { onLibrary(await (kind === 'structured' ? window.quietShelf.removeStructuredCatalog() : window.quietShelf.removeRoot(id))) }
    catch (reason) { setSaveError(`无法移除书库：${errorMessage(reason)}`) }
  }
  const chooseStructuredCatalog = async () => {
    try { const result = await window.quietShelf.chooseStructuredCatalog(); if (result) onLibrary(result) }
    catch (reason) { setSaveError(`无法连接结构化资料库：${errorMessage(reason)}`) }
  }
  const choosePreset = (id: string) => {
    const preset = AI_PRESETS.find(item => item.id === id)
    if (preset) setConfig(value => ({ ...value, provider: preset.provider, endpoint: preset.endpoint, model: preset.model, hasKey: false, endpointApproved: false, keyOrigin: undefined }))
  }
  const approveEndpoint = async () => {
    setSaving(true)
    setSaveError('')
    try { setConfig(await window.quietShelf.approveAiEndpoint({ enabled: config.enabled, provider: config.provider, endpoint: config.endpoint, model: config.model })) }
    catch (reason) { setSaveError(`接口没有确认：${errorMessage(reason)}`) }
    finally { setSaving(false) }
  }
  return <div className="plain-page settings-page"><header className="plain-heading"><div><span className="eyebrow">PREFERENCES</span><h1>阅读与连接</h1><p>外观、书库和 AI 都由你决定；离线阅读永远是默认状态。</p></div><span className={saveError ? 'auto-save-state error' : 'auto-save-state'}>{saveError || (saving ? '正在保存…' : '设置会自动保存')}</span></header>
    <section className="setting-section"><div><Sun/><h2>界面主题</h2><p>四套主题都保持足够的文字对比。护眼主题使用更厚字重和低刺激纸色。</p></div><div className="theme-options">{[['light','瓷白','清晰明亮'],['paper','纸张','温暖克制'],['eye','护眼','低亮茶纸'],['dark','夜读','低亮深色']].map(([id, label, note]) => <button key={id} data-skin={id} className={theme === id ? 'active' : ''} onClick={() => setTheme(id)}><i/><strong>{label}</strong><span>{note}</span></button>)}</div></section>
    <section className="setting-section"><div><FolderPlus/><h2>本地书库</h2><p>添加任意包含 PDF、TXT、Markdown 或 HTML 的文件夹；兼容资料库必须由你显式选择，原文件始终只读。</p></div><div className="library-root-settings"><div>{snapshot.roots.map(root => <div key={root.id}><span>{root.name}</span><em>{root.kind === 'structured' ? '结构化资料库' : '我的书库'}</em><button aria-label={`移除 ${root.name}`} onClick={() => removeRoot(root.id, root.kind)}><Trash2/></button></div>)}</div><div className="library-root-actions"><button className="text-button" onClick={addRoot}><FolderPlus/>添加本地书库</button>{!snapshot.roots.some(root => root.kind === 'structured') && <button className="text-button" onClick={chooseStructuredCatalog}><Library/>连接结构化资料库</button>}</div></div></section>
    <section className="setting-section"><div><Sparkles/><h2>AI 助读</h2><p>支持主流云模型和本机模型。只有你主动发送的选段和问题会离开本机。</p></div><div className="ai-config-form">
      <label className="toggle-line"><input type="checkbox" checked={config.enabled} onChange={event => setConfig(value => ({ ...value, enabled: event.target.checked }))}/><i/><span>启用 AI 助读</span></label>
      <div className="provider-grid">{AI_PRESETS.map(item => <button key={item.id} onClick={() => choosePreset(item.id)} className={config.endpoint === item.endpoint ? 'active' : ''}>{item.label}</button>)}</div>
      <label>接口地址<input value={config.endpoint} onChange={event => setConfig(value => ({ ...value, endpoint: event.target.value, hasKey: false, endpointApproved: false, keyOrigin: undefined }))} placeholder="HTTPS 地址或本机 localhost"/></label>
      {!config.endpointApproved && config.endpoint && <div className="endpoint-consent"><span>此接收方尚未确认，旧密钥已失效。</span><button type="button" className="minor-button" onClick={approveEndpoint}>核对并确认接收方</button></div>}
      <label>模型名称<input value={config.model} onChange={event => setConfig(value => ({ ...value, model: event.target.value }))} placeholder="填写服务商提供的模型名称"/></label>
      <label>API 密钥<input type="password" value={key} disabled={!config.endpointApproved} onChange={event => setKey(event.target.value)} onBlur={() => { if (key) void save({ apiKey: key }) }} placeholder={config.hasKey ? `已绑定 ${config.keyOrigin || '当前接口'}；留空表示不更换` : config.endpointApproved ? '输入后离开此项即加密保存' : '请先确认接口接收方'}/></label>
      {config.hasKey && <button type="button" className="text-button clear-key" onClick={() => void save({ clearApiKey: true })}><Trash2/>删除已保存的密钥</button>}
      <div className="config-note">密钥只绑定当前服务商与接口 Origin；服务商或域名变化会立即失效。AI 请求不跟随重定向。</div>
    </div></section>
  </div>
}

export default function App() {
  const [snapshot, setSnapshot] = useState<LibraryView>(emptySnapshot)
  const [view, setView] = useState<View>('library')
  const [reader, setReader] = useState<LibraryBookView | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [indexProgress, setIndexProgress] = useState<IndexProgress | null>(null)
  const [libraryError, setLibraryError] = useState('')
  const [theme, setThemeState] = useState(readStoredValue('qread:theme', 'paper'))
  const setTheme = (value: string) => { setThemeState(value); writeStoredValue('qread:theme', value) }
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  const loadLibrary = useCallback(async () => {
    setLoading(true)
    setLibraryError('')
    try { setSnapshot(await window.quietShelf.getLibrary()) }
    catch (reason) { setLibraryError(`书库没有成功打开：${errorMessage(reason)}`) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void loadLibrary() }, [loadLibrary])
  useEffect(() => window.quietShelf.onLibraryIndexProgress(setIndexProgress), [])
  useEffect(() => { const handler = (event: KeyboardEvent) => { if (event.ctrlKey && event.key.toLowerCase() === 'k') { event.preventDefault(); setView('library'); setTimeout(() => document.querySelector<HTMLInputElement>('.search-box input')?.focus()) } }; window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler) }, [])
  const refresh = async () => {
    setRefreshing(true)
    setIndexProgress(null)
    setLibraryError('')
    try { setSnapshot(await window.quietShelf.refreshLibrary()) }
    catch (reason) { const message = errorMessage(reason); if (!/取消|新的书库扫描/.test(message)) setLibraryError(`书库没有完成刷新：${message}`) }
    finally { setRefreshing(false); setIndexProgress(null) }
  }
  const cancelRefresh = async () => { await window.quietShelf.cancelLibraryRefresh() }
  const addRoot = async () => {
    setRefreshing(true)
    setIndexProgress(null)
    try { const result = await window.quietShelf.chooseRoot(); if (result) setSnapshot(result) }
    catch (reason) { setLibraryError(`无法添加书库：${errorMessage(reason)}`) }
    finally { setRefreshing(false); setIndexProgress(null) }
  }
  const openBook = (book: LibraryBookView) => { writeReadingState(book); setReader(book) }

  if (reader) return <><WindowBar/><div className="app-underbar"><Reader key={reader.id} book={reader} onBack={() => setReader(null)} theme={theme} setTheme={setTheme}/></div></>
  return <div className="app-shell"><WindowBar/><div className="workspace">
    <aside className="app-nav"><div className="brand-block"><div>栖</div><span><strong>栖读</strong><em>我的阅读空间</em></span></div><nav>{([
      ['library', BookOpen, '我的书房'], ['maintenance', Library, '书库整理'], ['settings', Settings, '设置']
    ] as const).map(([id, Icon, label]) => <button aria-label={label} key={id} className={view === id ? 'active' : ''} onClick={() => setView(id)}><Icon/><span>{label}</span></button>)}</nav><div className="nav-foot"><button aria-label="切换阅读主题" onClick={() => setTheme(theme === 'dark' ? 'paper' : 'dark')}>{theme === 'dark' ? <Sun/> : <MoonStar/>}<span>{theme === 'dark' ? '纸张主题' : '夜读主题'}</span></button><p><i className={loading ? 'busy' : ''}/>{loading ? '正在整理书库' : `${snapshot.stats.readable} 本可读`}</p></div></aside>
    <main className="app-main">{loading ? <div className="startup"><div className="startup-mark">栖</div><strong>正在整理本地书库</strong><span>第一次会稍慢，原始文件不会被修改。</span></div> : libraryError && !snapshot.indexedAt ? <div className="startup"><AlertTriangle/><strong>书库暂时没有打开</strong><span>{libraryError}</span><button className="primary-button" onClick={() => void loadLibrary()}>重新尝试</button></div> : <>{view === 'library' && <LibraryPage snapshot={snapshot} openBook={openBook} addRoot={addRoot}/>} {view === 'maintenance' && <Maintenance snapshot={snapshot} refresh={refresh} cancelRefresh={cancelRefresh} refreshing={refreshing} progress={indexProgress} addRoot={addRoot} error={libraryError}/>} {view === 'settings' && <SettingsPage theme={theme} setTheme={setTheme} snapshot={snapshot} onLibrary={setSnapshot}/>}</>}</main>
  </div></div>
}
