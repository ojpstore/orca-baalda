// Baalda-style note tree. Double-clicking (or Enter on) a note opens it in a main-area tab (the Baalda editor).
import type { NoteNode, Tree, Vault } from '../src/protocol'
import { folderColor } from './color'
import { narrow, norm } from './filter'

const ICONS = {
  refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/>',
  cloud: '<path d="M17.5 19a4.5 4.5 0 1 0-1.4-8.8A6 6 0 0 0 4 12.5 3.5 3.5 0 0 0 6.5 19z"/>',
  newNote: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M12 12v6M9 15h6"/>',
  newFolder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>',
  folderPath: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M8 13h8M13 10l3 3-3 3"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>',
  rename: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  collapse: '<path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/>',
  expand: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  openApp: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  folderOpen: '<path d="M3 17V7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1"/><path d="M3 17l2.6-6.1A2 2 0 0 1 7.4 10H21l-2.7 7.3A2 2 0 0 1 16.4 19H5a2 2 0 0 1-2-2z"/>',
  page: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M8 13h8M8 17h5"/>'
}
const svg = (name: keyof typeof ICONS) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const els = {
  vault: $<HTMLSelectElement>('vault'),
  tree: $<HTMLUListElement>('tree'),
  status: $('status'),
  error: $('error'),
  errorText: $('error-text'),
  create: $<HTMLFormElement>('create'),
  name: $<HTMLInputElement>('name'),
  path: $('path'),
  filter: $<HTMLInputElement>('filter'),
  lock: $<HTMLInputElement>('lock')
}
for (const [id, icon] of [
  ['refresh', 'refresh'],
  ['sync', 'cloud'],
  ['app', 'openApp'],
  ['new-note', 'newNote'],
  ['new-folder', 'newFolder'],
  ['rename', 'rename'],
  ['delete', 'trash'],
  ['collapse', 'collapse'],
  ['change-path', 'folderPath']
] as const) $(id).innerHTML = svg(icon)
for (const [id, icon] of [['tab-notes', 'file'], ['tab-stars', 'star']] as const) $(id).insertAdjacentHTML('afterbegin', svg(icon))

let vault = ''
let data: Tree | null = null
let selected = ''
let creating: 'note' | 'folder' | 'rename' = 'note'
let renamingPath = ''
let draggingKey = ''
const expanded = new Set<string>()
let query = ''
let tab: 'notes' | 'stars' = 'notes'
/** Bookmarked note keys, by vault path. */
let bookmarks: Record<string, string[]> = {}
const starred = () => bookmarks[vault] ?? []
/** Notes whose text contains `query`, from the worker. */
let contentHits = new Set<string>()
let searchTimer = 0

/** The label with the matched part marked, as safe DOM. */
function label(text: string): DocumentFragment {
  const f = document.createDocumentFragment()
  const i = query ? norm(text).indexOf(query) : -1
  // NFKC can change lengths; only mark when the normalized form lines up with the text.
  if (i < 0 || norm(text).length !== text.length) {
    f.append(text)
    return f
  }
  const mark = document.createElement('mark')
  mark.textContent = text.slice(i, i + query.length)
  f.append(text.slice(0, i), mark, text.slice(i + query.length))
  return f
}

/** Shows a message under the toolbar (empty hides it); it closes itself after 5 seconds. */
let errorTimer = 0
function showError(message: string): void {
  clearTimeout(errorTimer)
  els.errorText.textContent = message
  els.error.hidden = !message
  if (message) errorTimer = window.setTimeout(() => showError(''), 5000)
}
$('error-close').addEventListener('click', () => showError(''))

/** Runs fn, showing what it throws. Answers whether it succeeded. */
async function guard(fn: () => Promise<void>): Promise<boolean> {
  try {
    await fn()
    return true
  } catch (e) {
    showError(e instanceof Error ? e.message : String(e))
    return false
  }
}

function saveState(): void {
  void orca.storage.set('ui', { vault, expanded: [...expanded], selected, tab }).catch(() => {})
}

/** Updates bookmarks, expanded folders, and selection after a rename or move. */
function rewritePaths(oldKey: string, newKey: string): void {
  const isDir = oldKey.endsWith('/')
  const mapKey = (k: string) => (k === oldKey ? newKey : isDir && k.startsWith(oldKey) ? newKey + k.slice(oldKey.length) : k)
  const keys = starred()
  const nextBookmarks = keys.map(mapKey)
  if (nextBookmarks.some((k, i) => k !== keys[i])) {
    bookmarks = { ...bookmarks, [vault]: nextBookmarks }
    void orca.storage.set('bookmarks', bookmarks).catch(() => {})
  }
  const nextExpanded = [...expanded].map(mapKey)
  expanded.clear()
  for (const k of nextExpanded) expanded.add(k)
  selected = mapKey(selected)
}

function removePaths(oldKey: string): void {
  const isDir = oldKey.endsWith('/')
  const matches = (k: string) => k === oldKey || (isDir && k.startsWith(oldKey))
  const keys = starred()
  const nextBookmarks = keys.filter((k) => !matches(k))
  if (nextBookmarks.length !== keys.length) {
    bookmarks = { ...bookmarks, [vault]: nextBookmarks }
    void orca.storage.set('bookmarks', bookmarks).catch(() => {})
  }
  for (const k of [...expanded]) if (matches(k)) expanded.delete(k)
}

function clearDropTargets(): void {
  els.tree.classList.remove('drop-target')
  els.tree.querySelectorAll('.row.drop-target').forEach((el) => el.classList.remove('drop-target'))
}

function canDropInto(fromKey: string, toFolder: string): boolean {
  if (!fromKey || els.lock.checked) return false
  if (fromKey === toFolder) return false
  if (fromKey.endsWith('/') && toFolder.startsWith(fromKey)) return false
  const norm = fromKey.replace(/\/$/, '')
  const curParent = norm.includes('/') ? norm.slice(0, norm.lastIndexOf('/') + 1) : ''
  return curParent !== toFolder
}

async function moveNode(fromKey: string, toFolder: string): Promise<void> {
  if (!canDropInto(fromKey, toFolder)) return
  await guard(async () => {
    const { path } = await orca.plugin.request('note.move', { vault, from: fromKey, toFolder })
    rewritePaths(fromKey, path)
    if (toFolder) expanded.add(toFolder)
    selected = path
    saveState()
    await refresh()
  })
}

function node(n: NoteNode, depth: number): HTMLLIElement {
  const li = document.createElement('li')
  const row = document.createElement('div')
  row.className = 'row' + (n.key === selected ? ' selected' : '')
  row.style.setProperty('--depth', String(depth))
  row.tabIndex = 0
  row.setAttribute('role', 'treeitem')
  row.dataset.key = n.key
  // Dragging a row out of the panel puts its absolute path in the agent's input. text/plain serves
  // editors that take text drops; Orca's terminals take only drags with its in-app token, so dragend does it.
  row.draggable = true
  const p = (vault + '/' + n.key.replace(/\/$/, '')).replace(/\//g, '\\')
  row.addEventListener('dragstart', (e) => {
    draggingKey = n.key
    e.dataTransfer?.setData('application/x-baalda-node', n.key)
    e.dataTransfer?.setData('text/plain', p)
  })
  row.addEventListener('dragend', (e) => {
    draggingKey = ''
    clearDropTargets()
    // Dropped outside the panel and nothing took it: type the path into the agent terminal.
    // Quoted for the space in "Baalda Vaults". ponytail: an Esc-cancelled drag outside lands here too.
    const out = e.clientX < 0 || e.clientY < 0 || e.clientX > innerWidth || e.clientY > innerHeight
    if (out && e.dataTransfer?.dropEffect === 'none') {
      void insertPath((p.includes(' ') ? `"${p}"` : p) + ' ', undefined, e.shiftKey)
    }
  })
  if (n.kind === 'folder') {
    row.addEventListener('dragover', (e) => {
      if (!canDropInto(draggingKey, n.key)) return
      e.preventDefault()
      e.stopPropagation()
      clearDropTargets()
      row.classList.add('drop-target')
    })
    row.addEventListener('dragleave', () => row.classList.remove('drop-target'))
    row.addEventListener('drop', (e) => {
      const fromKey = draggingKey || e.dataTransfer?.getData('application/x-baalda-node') || ''
      if (!canDropInto(fromKey, n.key)) return
      e.preventDefault()
      e.stopPropagation()
      clearDropTargets()
      draggingKey = ''
      void moveNode(fromKey, n.key)
    })
  }
  const open = expanded.has(n.key) || (query !== '' && n.kind === 'folder') // filtering shows every hit
  const icon =
    n.kind === 'folder'
      ? `<span class="icon folder" style="--c:${folderColor(n.key)}">${svg(open ? 'folderOpen' : 'folder')}</span>`
      : `<span class="icon file">${svg(n.kind === 'page' ? 'page' : 'file')}</span>`
  row.innerHTML =
    `<span class="chev">${n.kind === 'folder' ? svg('chevron') : ''}</span>${icon}<span class="label"></span>` +
    (n.kind === 'folder' ? '' : starred().includes(n.key) ? `<span class="star on" title="즐겨찾기 해제">${svg('star')}</span>` : `<span class="star" title="즐겨찾기 추가">${svg('star')}</span>`) +
    (n.sync === 'local' ? '' : `<span class="dot ${n.sync}" title="${n.sync === 'synced' ? '동기화됨' : '동기화 대기'}"></span>`)
  ;(row.querySelector('.label') as HTMLElement).append(label(n.label))
  li.append(row)
  if (n.kind === 'folder') {
    row.setAttribute('aria-expanded', String(open))
    if (open) li.classList.add('open')
    const ul = document.createElement('ul')
    ul.setAttribute('role', 'group')
    for (const c of n.children ?? []) ul.append(node(c, depth + 1))
    li.append(ul)
  }
  return li
}

function find(items: NoteNode[], key: string): NoteNode | undefined {
  for (const n of items) {
    if (n.key === key) return n
    const hit = n.children && find(n.children, key)
    if (hit) return hit
  }
}

function render(): void {
  // Rebuilding drops the focused row: give focus back to the selection so the arrow keys keep working.
  const focused = els.tree.contains(document.activeElement)
  build()
  if (focused) els.tree.querySelector<HTMLElement>('.row.selected')?.focus()
}

function build(): void {
  els.tree.replaceChildren()
  if (!data) return
  const all = data.items
  // The bookmarks tab: a flat list of the bookmarked notes that still exist, in bookmark order.
  const base = tab === 'stars' ? starred().map((k) => find(all, k)).filter((n): n is NoteNode => !!n) : all
  const items = query ? base.map((n) => narrow(n, query, contentHits)).filter((n): n is NoteNode => n !== null) : base
  if (items.length === 0) {
    els.tree.innerHTML = `<li class="empty">${query ? '일치하는 노트가 없습니다' : tab === 'stars' ? '즐겨찾기한 노트가 없습니다' : '노트가 없습니다'}</li>`
  } else for (const n of items) els.tree.append(node(n, 0))
  toolbar()
  els.status.textContent = !data.remote ? '로컬' : data.pending.length ? `대기 ${data.pending.length}` : ''
}

/** Buttons that act on the selected note or folder. */
function toolbar(): void {
  const hasSel = !!selected && !!data && !!find(data.items, selected)
  // A locked vault takes no new notes, folders, renames or deletes.
  const locked = els.lock.checked
  $<HTMLButtonElement>('rename').disabled = !hasSel || locked
  $<HTMLButtonElement>('delete').disabled = !hasSel || locked
  $<HTMLButtonElement>('new-note').disabled = locked
  $<HTMLButtonElement>('new-folder').disabled = locked
  if (locked) els.create.hidden = true
  const fold = $<HTMLButtonElement>('collapse')
  const any = expanded.size > 0
  fold.innerHTML = svg(any ? 'collapse' : 'expand')
  fold.title = any ? '모두 접기' : '모두 펼치기'
  fold.setAttribute('aria-label', fold.title)
}

function toggleBookmark(): void {
  if (!selected || selected.endsWith('/')) return
  const keys = starred()
  bookmarks = { ...bookmarks, [vault]: keys.includes(selected) ? keys.filter((k) => k !== selected) : [...keys, selected] }
  void orca.storage.set('bookmarks', bookmarks).catch(() => {})
  render()
}

function showTab(t: typeof tab): void {
  tab = t
  $('tab-notes').setAttribute('aria-selected', String(t === 'notes'))
  $('tab-stars').setAttribute('aria-selected', String(t === 'stars'))
  $('tools').hidden = t !== 'notes'
  saveState()
  render()
}
$('tab-notes').addEventListener('click', () => showTab('notes'))
$('tab-stars').addEventListener('click', () => showTab('stars'))

function showPath(): void {
  // ‎ keeps a leading drive letter on the left of the rtl-truncated line.
  els.path.textContent = vault ? '‎' + vault : '볼트 없음'
  els.path.title = vault
}

const refresh = () =>
  guard(async () => {
    showPath()
    if (!vault) return
    const t = await orca.plugin.request('notes.tree', { vault })
    els.lock.checked = t.locked
    data = t
    render()
    if (query) searchContent()
  })

async function activate(key: string): Promise<void> {
  const n = data && find(data.items, key)
  if (!n) return
  selected = key
  if (n.kind === 'folder') {
    if (expanded.has(key)) expanded.delete(key)
    else expanded.add(key)
    render()
  } else {
    render()
    await guard(async () => {
      await orca.plugin.request('note.open', { vault, path: key })
    })
  }
  saveState()
}

// Selects without re-rendering, so the row survives for a following dblclick.
function selectRow(row: HTMLElement): void {
  els.tree.querySelector('.row.selected')?.classList.remove('selected')
  row.classList.add('selected')
  row.focus()
  selected = row.dataset.key!
  toolbar()
  saveState()
}

// Single click toggles a folder but only selects a note; double click or Enter opens it.
els.tree.addEventListener('click', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('.row')
  if (!row?.dataset.key) return
  if ((e.target as HTMLElement).closest('.star')) {
    selected = row.dataset.key
    toggleBookmark()
  } else if (row.getAttribute('aria-expanded') !== null) void activate(row.dataset.key)
  else selectRow(row)
})
els.tree.addEventListener('dblclick', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('.row')
  if (row?.dataset.key && row.getAttribute('aria-expanded') === null) void activate(row.dataset.key)
})
// On the document, not the tree: with nothing focused (the panel just opened, a dialog closed)
// the arrows start from the selected row.
document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement
  const free = t === document.body || t === document.documentElement
  const row = t.closest<HTMLElement>('.row') ?? (free ? els.tree.querySelector<HTMLElement>('.row.selected') : null)
  if ((row || free) && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault()
    // Rows inside a collapsed folder are display:none: skip them.
    const rows = Array.from(els.tree.querySelectorAll<HTMLElement>('.row')).filter((r) => r.offsetParent !== null)
    const next = row ? rows[rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)] : rows[0]
    if (!next?.dataset.key) return
    selectRow(next)
    next.scrollIntoView({ block: 'nearest' })
  }
  if (row?.dataset.key && (e.key === 'b' || e.key === 'B')) {
    selected = row.dataset.key
    toggleBookmark()
  }
  if (row?.dataset.key && e.key === 'F2') {
    e.preventDefault()
    selected = row.dataset.key
    startRename()
  }
  if (row?.dataset.key && e.key === 'Delete') {
    selected = row.dataset.key
    render()
    startDelete()
  }
  if (row?.dataset.key && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault()
    void activate(row.dataset.key)
  }
})

els.vault.addEventListener('change', () => {
  vault = els.vault.value
  // Sync state belongs to the vault it ran for: a new vault starts with the button ready.
  $<HTMLButtonElement>('sync').disabled = false
  $('sync').title = '동기화 (Baalda를 창 없이 실행, 업로드가 끝나면 종료)'
  els.status.textContent = ''
  showError('')
  selected = ''
  expanded.clear()
  saveState()
  void refresh()
})
els.lock.addEventListener('change', () =>
  guard(async () => {
    await orca.plugin.request('vault.lock', { vault, locked: els.lock.checked })
  }).then((ok) => {
    if (!ok) els.lock.checked = !els.lock.checked // not saved: show the real state
    toolbar()
  })
)
$('refresh').addEventListener('click', () => void refresh())
/** Searches note text for the current query after typing pauses; names filter at once. */
function searchContent(): void {
  clearTimeout(searchTimer)
  if (!query || !vault) return
  const q = query
  searchTimer = window.setTimeout(
    () =>
      void guard(async () => {
        const { keys } = await orca.plugin.request('notes.search', { vault, q })
        if (q !== query) return // typed on meanwhile
        contentHits = new Set(keys)
        render()
      }),
    250
  )
}
els.filter.addEventListener('input', () => {
  query = norm(els.filter.value.trim())
  contentHits = new Set()
  searchContent()
  render()
})
els.filter.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    els.filter.value = ''
    query = ''
    contentHits = new Set()
    searchContent()
    render()
  }
})
$('sync').addEventListener('click', () =>
  guard(async () => {
    const btn = $<HTMLButtonElement>('sync')
    btn.disabled = true
    let started = false
    showError('')
    try {
      const r = await orca.plugin.request('sync.run', { vault }).catch((e: unknown) => {
        // Stopped before Baalda started (the server is unreachable): keep the reason up.
        showError(e instanceof Error ? e.message : String(e))
        return null
      })
      if (!r) return
      started = r.started
      if (!r.started) btn.title = r.running ? 'Baalda 앱이 실행 중이라 이미 동기화되고 있습니다' : '동기화'
      await refresh()
    } finally {
      // A started run re-enables the button through sync.status when it ends.
      if (!started) btn.disabled = false
    }
  })
)
$('app').addEventListener('click', () => guard(async () => void (await orca.plugin.request('app.show'))))
// Toggle: anything open collapses all, nothing open expands every folder.
$('collapse').addEventListener('click', () => {
  if (expanded.size) expanded.clear()
  else {
    const add = (ns: NoteNode[]): void => {
      for (const n of ns) if (n.kind === 'folder') {
        expanded.add(n.key)
        add(n.children ?? [])
      }
    }
    add(data?.items ?? [])
  }
  saveState()
  render()
})

function startCreate(kind: 'note' | 'folder'): void {
  creating = kind
  renamingPath = ''
  els.create.hidden = false
  els.name.value = ''
  els.name.placeholder = kind === 'note' ? '새 노트 이름' : '새 폴더 이름'
  els.name.focus()
}
function startRename(): void {
  const n = data && find(data.items, selected)
  if (!n || els.lock.checked) return
  creating = 'rename'
  renamingPath = n.key
  els.create.hidden = false
  els.name.value = n.label
  els.name.placeholder = '새 이름'
  els.name.focus()
  els.name.select()
}
$('new-note').addEventListener('click', () => startCreate('note'))
$('new-folder').addEventListener('click', () => startCreate('folder'))
$('rename').addEventListener('click', startRename)
els.name.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') els.create.hidden = true
})
els.create.addEventListener('submit', (e) => {
  e.preventDefault()
  const name = els.name.value.trim()
  if (!name) return
  if (creating === 'rename') {
    const oldPath = renamingPath
    void guard(async () => {
      const { path } = await orca.plugin.request('note.rename', { vault, path: oldPath, name })
      els.create.hidden = true
      rewritePaths(oldPath, path)
      selected = path
      saveState()
      await refresh()
    })
    return
  }
  // Into the selected folder, or the selected note's folder.
  const folder = selected.endsWith('/') ? selected : selected.slice(0, selected.lastIndexOf('/') + 1)
  const kind = creating // narrowed past 'rename' here; the callback below would see the wider type
  void guard(async () => {
    const { path } = await orca.plugin.request('note.create', { vault, folder, name, kind })
    els.create.hidden = true
    if (folder) expanded.add(folder)
    await refresh()
    await activate(path)
  })
})

// Allow dropping onto the tree background to move an item to the vault root.
els.tree.addEventListener('dragover', (e) => {
  if (!canDropInto(draggingKey, '')) return
  e.preventDefault()
  clearDropTargets()
  els.tree.classList.add('drop-target')
})
els.tree.addEventListener('dragleave', (e) => {
  if (e.target === els.tree) els.tree.classList.remove('drop-target')
})
els.tree.addEventListener('drop', (e) => {
  const fromKey = draggingKey || e.dataTransfer?.getData('application/x-baalda-node') || ''
  if (!canDropInto(fromKey, '')) return
  e.preventDefault()
  clearDropTargets()
  draggingKey = ''
  void moveNode(fromKey, '')
})

// A dropped path goes to the one agent terminal; with several, to the one picked last while it is
// still open, else (or with Shift held at drop) a <dialog> asks which and remembers the answer.
let lastTerm = ''
function insertPath(text: string, terminalId?: string, repick = false): Promise<boolean> {
  return guard(async () => {
    // No `terminalId: undefined`: Orca rejects input that is not plain JSON.
    const { sent, choices } = await orca.plugin.request('terminal.insert', terminalId ? { text, terminalId } : { text })
    if (sent) return
    if (!choices?.length) throw new Error(terminalId ? '터미널이 경로를 받지 않았습니다.' : '경로를 넣을 터미널이 없습니다.')
    if (!repick && choices.some((c) => c.id === lastTerm)) {
      void insertPath(text, lastTerm)
      return
    }
    const dlg = $<HTMLDialogElement>('pick-term')
    $('pick-term-list').replaceChildren(
      ...choices.map((c) => Object.assign(document.createElement('button'), { value: c.id, textContent: c.label })),
    )
    dlg.returnValue = ''
    dlg.onclose = () => {
      if (!dlg.returnValue || dlg.returnValue === 'no') return
      lastTerm = dlg.returnValue
      void orca.storage.set('term', lastTerm).catch(() => {})
      void insertPath(text, lastTerm)
    }
    dlg.showModal()
  })
}

// Delete asks first in a <dialog>: the panel's sandbox may not allow confirm().
function startDelete(): void {
  const n = data && find(data.items, selected)
  if (!n || els.lock.checked) return
  $('confirm-text').textContent =
    n.kind === 'folder'
      ? `'${n.label}' 폴더와 안의 노트를 모두 삭제할까요? (휴지통으로 이동)`
      : `'${n.label}' 노트를 삭제할까요? (휴지통으로 이동)`
  const dlg = $<HTMLDialogElement>('confirm')
  dlg.returnValue = ''
  dlg.showModal()
  $('confirm-no').focus()
}
$('delete').addEventListener('click', startDelete)
$('confirm').addEventListener('close', () => {
  if ($<HTMLDialogElement>('confirm').returnValue !== 'yes') return
  const path = selected
  void guard(async () => {
    await orca.plugin.request('note.delete', { vault, path })
    removePaths(path)
    selected = ''
    saveState()
    await refresh()
  })
})

// The Baalda tab moved to another note (a followed link): select it and open its folders.
orca.plugin.on('note.shown', (p) => {
  if (p.vault !== vault || p.path === selected) return
  selected = p.path
  const parts = p.path.split('/')
  for (let i = 1; i < parts.length; i++) expanded.add(parts.slice(0, i).join('/') + '/')
  saveState()
  render()
})

// Vault path: shown above the picker; "change" takes any Baalda vault folder by path.
$('change-path').addEventListener('click', () =>
  guard(async () => {
    const btn = $<HTMLButtonElement>('change-path')
    btn.disabled = true
    try {
      // The person may take a while in the dialog: allow the longest request Orca permits.
      const { vault: v } = await orca.plugin.request('vault.pick', { initial: vault }, { timeoutMs: 120000 })
      if (!v) return
      if (!Array.from(els.vault.options).some((o) => o.value === v.path))
        els.vault.append(Object.assign(document.createElement('option'), { value: v.path, textContent: v.name }))
      els.vault.value = v.path
      els.vault.dispatchEvent(new Event('change'))
    } finally {
      btn.disabled = false
    }
  })
)

// The sync button's run: Baalda hidden while it uploads, closed when done.
orca.plugin.on('sync.status', (p) => {
  if (p.vault !== vault) return
  const btn = $<HTMLButtonElement>('sync')
  btn.disabled = p.state === 'syncing'
  btn.title = p.message
  els.status.textContent = p.state === 'syncing' ? `[${p.server.replace(/^https?:\/\//, '')}] 동기화 중` : ''
  if (p.state === 'timeout' || p.state === 'failed') showError(p.message)
  if (p.state !== 'syncing') void refresh()
})

orca.plugin.on('notes.changed', (p) => {
  if (p.vault === vault) void refresh()
})

void guard(async () => {
  const saved = ((await orca.storage.get('ui').catch(() => null)) ?? {}) as {
    vault?: string
    expanded?: string[]
    selected?: string
    tab?: typeof tab
  }
  const b = await orca.storage.get('bookmarks').catch(() => null)
  if (b && typeof b === 'object') bookmarks = b as typeof bookmarks
  const t = await orca.storage.get('term').catch(() => null)
  if (typeof t === 'string') lastTerm = t
  const { vaults, last } = await orca.plugin.request('vaults.list')
  els.vault.replaceChildren(
    ...vaults.map((v: Vault) => Object.assign(document.createElement('option'), { value: v.path, textContent: v.name }))
  )
  if (vaults.length === 0) {
    els.tree.innerHTML = '<li class="empty">Baalda 볼트가 없습니다.<br />Baalda 앱에서 볼트를 먼저 여세요.</li>'
    return
  }
  const has = (p?: string | null) => !!p && vaults.some((v: Vault) => v.path === p)
  vault = has(saved.vault) ? saved.vault! : has(last) ? last! : vaults[0].path
  if (vault === saved.vault) {
    for (const k of saved.expanded ?? []) expanded.add(k)
    selected = saved.selected ?? ''
  }
  if (saved.tab === 'stars') showTab('stars') // after vault: it saves the state
  els.vault.value = vault
  await refresh()
})
