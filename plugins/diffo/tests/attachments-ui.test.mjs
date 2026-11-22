import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../assets/diffo-ui.js', import.meta.url), 'utf8')
const attachmentPath = '/tmp/diffo-attachments/abc123/123-abc-photo.png'
const otherPath = '/tmp/diffo-attachments/abc123/124-abc-notes.txt'
function pure() {
  const context = { document: { readyState: 'loading', addEventListener() {} }, localStorage: { getItem() {} } }
  vm.runInNewContext(source, context)
  return context.__diffoAttachments
}

test('attachment helpers extract only attachment Markdown links and raster previews', () => {
  const { attachmentLinks, attachmentName } = pure()
  const text = `before [写真](${attachmentPath}) and [notes](${otherPath}) after`
  const links = attachmentLinks(text)
  assert.equal(links.length, 2)
  assert.equal(links[0].name, '写真')
  assert.equal(links[0].url, '/api/plugin/attachments/123-abc-photo.png')
  assert.equal(links[0].image, true)
  assert.equal(links[1].image, false)
  assert.equal(text.slice(links[0].start, links[0].end), `[写真](${attachmentPath})`)
  for (const invalid of ['/tmp/a.png', '/tmp/diffo-attachments/hash/../a.png', '/tmp/diffo-attachments/hash/..', '/api/plugin/attachments/a.png', 'https://example.com/diffo-attachments/hash/a.png']) {
    assert.equal(attachmentName(invalid), null)
  }
  assert.equal(attachmentLinks(`![image](${attachmentPath}) [external](https://example.com/a.png)`).length, 0)
  assert.equal(attachmentLinks('[svg](/tmp/diffo-attachments/hash/a.svg)')[0].image, false)
})

test('attachment helpers round-trip escaped names, spaces and parentheses and remove one occurrence', () => {
  const { attachmentLinks, attachmentMarkdown, removeAttachment } = pure()
  const name = '日本語 [a]\\b.png'
  const markdown = attachmentMarkdown({ name, path: '/tmp/space (x)/diffo-attachments/hash/a.png' })
  assert.equal(attachmentLinks(markdown)[0].name, name)
  const text = `a ${markdown} b ${markdown} c`
  const links = attachmentLinks(text)
  assert.equal(removeAttachment(text, links[1]), `a ${markdown} b  c`)
  assert.equal(removeAttachment(text, { ...links[1], start: 0 }), text)
})

// 必要な DOM とイベントだけを実装する。サーバーもブラウザも起動しない。
function memoryStorage() {
  const values = new Map()
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) }
}
function harness(classes = ['thread-input cbox-input'], options = {}) {
  let mutations = 0
  const documentListeners = {}
  class Element {
    constructor(tag = 'div') {
      this.tag = tag
      this.children = []
      this.attrs = {}
      this.dataset = {}
      this.listeners = {}
      this.className = ''
      this.parentElement = null
      this.text = ''
      this.style = { overflow: '' }
      this.events = []
    }
    get classList() {
      return {
        contains: (name) => this.className.split(' ').includes(name),
        toggle: (name, on) => {
          this.className = this.className.split(' ').filter((x) => x !== name).concat(on ? [name] : []).join(' ')
          mutations++
        },
      }
    }
    get isConnected() { return this === root || Boolean(this.parentElement?.isConnected) }
    get nextElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] }
    get previousElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) - 1] }
    get textContent() { return this.text + this.children.map((x) => x.textContent).join('') }
    set textContent(value) { this.text = value; this.children = []; mutations++ }
    get innerHTML() { return this.html ?? '' }
    set innerHTML(value) { this.html = value; mutations++ }
    setAttribute(key, value) { this.attrs[key] = value; mutations++ }
    getAttribute(key) { return this.attrs[key] ?? null }
    hasAttribute(key) { return key in this.attrs }
    matches(selector) {
      return selector.split(', ').some((part) => {
        let attributesMatch = true
        const simple = part.replace(/\[([\w-]+)(?:="([^"]*)")?\]/g, (_, name, value) => {
          const actual = name.startsWith('data-')
            ? this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
            : this.getAttribute(name)
          if (actual == null || value !== undefined && actual !== value) attributesMatch = false
          return ''
        })
        const [tag, ...classes] = simple.split('.')
        return attributesMatch && (!tag || tag === this.tag) && classes.every((c) => this.classList.contains(c))
      })
    }
    closest(selector) {
      if (selector === '.thread[data-thread-id]') return this.thread ?? this.parentElement?.closest(selector) ?? null
      return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null
    }
    querySelectorAll(selector) {
      return this.children.flatMap((child) => [child, ...child.querySelectorAll('*')])
        .filter((child) => selector === '*' || child.matches(selector))
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
    append(...children) {
      for (const child of children) {
        if (child.parentElement) child.remove()
        child.parentElement = this
        this.children.push(child)
      }
      mutations++
    }
    replaceChildren() { for (const child of this.children) child.parentElement = null; this.children = []; this.text = ''; mutations++ }
    insertAdjacentElement(position, child) {
      assert.ok(['afterend', 'beforebegin'].includes(position))
      if (child.parentElement) child.remove()
      child.parentElement = this.parentElement
      this.parentElement.children.splice(this.parentElement.children.indexOf(this) + (position === 'afterend' ? 1 : 0), 0, child)
      mutations++
    }
    remove() { this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; mutations++ }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn) }
    focus() { context.document.activeElement = this }
    click() { this.dispatchEvent({ type: 'click' }) }
    scrollIntoView(options) { this.scrolled = options }
    dispatchEvent(event) {
      event.target ??= this
      this.events.push(event)
      if (event.bubbles) for (const listener of documentListeners[event.type] ?? []) listener(event)
      for (const listener of this.listeners[event.type] ?? []) listener(event)
      return true
    }
  }
  class Textarea extends Element {
    constructor() { super('textarea'); this.selectionStart = 0; this.selectionEnd = 0; this.setterCalls = 0 }
    get value() { return this.currentValue ?? '' }
    set value(value) { this.currentValue = value; this.setterCalls++ }
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end }
  }
  const root = new Element()
  const makeHeader = () => {
    const header = new Element('header')
    header.className = 'top'
    const search = new Element('button')
    search.className = 'btn btn-ghost btn-icon'
    search.setAttribute('aria-label', 'Jump to a layer, file, thread or action')
    const finish = new Element('button')
    finish.className = 'btn btn-primary'
    finish.textContent = 'Finish review'
    header.append(search, finish)
    root.append(header)
    return header
  }
  const header = options.header ? makeHeader() : null
  const inputs = classes.map((className, index) => {
    const input = new Textarea()
    input.className = className
    if (options.values?.[index]) input.value = options.values[index]
    root.append(input)
    return input
  })
  const body = new Element()
  body.className = 'cmt-body'
  const message = new Element()
  message.className = 'cmt'
  message.append(body)
  const thread = new Element()
  thread.className = 'thread'
  thread.dataset.threadId = 't1'
  thread.thread = thread
  thread.querySelectorAll = (selector) => selector === '.cmt:not(.thread-message-pending)' ? [message] : Element.prototype.querySelectorAll.call(thread, selector)
  thread.append(message)
  body.thread = thread
  root.append(thread)
  if (options.reply) for (const input of inputs) thread.append(input)
  const ready = []
  let mount
  let fail = false
  let uploaded = 0
  let deferred
  const uploads = []
  const requests = []
  const scheduled = []
  let reviewText = `[写真](${attachmentPath})`
  let reviewThreads
  let reviewFailure = false
  let reviewDeferred
  const storage = options.storage ?? memoryStorage()
  const context = {
    document: {
      readyState: 'loading', documentElement: { setAttribute() {} }, body: root,
      createElement: (tag) => new Element(tag),
      addEventListener: (type, fn) => {
        if (type === 'DOMContentLoaded') ready.push(fn)
        else (documentListeners[type] ??= []).push(fn)
      },
      querySelector: (selector) => root.querySelector(selector),
      querySelectorAll: (selector) => {
        if (selector === 'textarea.thread-input' && !options.reply) return []
        return root.querySelectorAll(selector)
      },
    },
    // 返信欄の作り（thread-foot と thread-input-wrap は横並びの flex）を再現する
    getComputedStyle: (element) => (element.className.split(' ').some((name) => name === 'thread-foot' || name === 'thread-input-wrap')
      ? { display: 'flex', flexDirection: 'row' }
      : { display: 'block', flexDirection: 'row' }),
    localStorage: storage, sessionStorage: storage,
    HTMLElement: Element, Element, HTMLButtonElement: Element, HTMLTextAreaElement: Textarea,
    Event: class { constructor(type, options) { this.type = type; this.bubbles = options.bubbles } },
    MutationObserver: class { constructor(fn) { mount = fn } observe() {} },
    location: { href: 'http://localhost:3000/', origin: 'http://localhost:3000' }, URL,
    setTimeout: (fn) => scheduled.push(fn),
    fetch: async (url, options) => {
      requests.push({ url, options })
      if (url === '/api/review') {
        if (reviewDeferred) await reviewDeferred
        return { ok: !reviewFailure, clone: () => ({ json: async () => ({ threads: reviewThreads ?? [{ id: 't1', messages: [{ text: reviewText }] }] }) }) }
      }
      if (url !== '/api/plugin/attachments') return { ok: true }
      assert.equal(url, '/api/plugin/attachments')
      uploads.push(options)
      if (deferred) await deferred
      if (fail) return { ok: false, status: 413 }
      const path = uploaded++ === 0 ? attachmentPath : otherPath
      return { ok: true, json: async () => ({ path }) }
    },
  }
  vm.runInNewContext(source, context)
  ready[0]()
  return { root, inputs, body, message, thread, header, makeHeader, context, storage, requests, mount: () => mount(), mutations: () => mutations, uploads,
    documentEvent: (event) => { for (const listener of documentListeners[event.type] ?? []) listener(event) },
    setFail: () => { fail = true }, defer: (promise) => { deferred = promise },
    setThreads: (threads) => { reviewThreads = threads }, failReview: () => { reviewFailure = true },
    deferReview: (promise) => { reviewDeferred = promise },
    setReview: (text) => { reviewText = text }, flush: () => { while (scheduled.length) scheduled.shift()() } }
}
function transfer(input, type, files, text = '') {
  let prevented = false
  const event = { type, preventDefault: () => { prevented = true } }
  event[type === 'paste' ? 'clipboardData' : 'dataTransfer'] = { files, getData: (format) => format === 'text/plain' ? text : '' }
  input.dispatchEvent(event)
  return prevented
}
const settle = () => new Promise((resolve) => setImmediate(resolve))

test('drop and paste upload from all three composers through the native setter and a bubbling input', async () => {
  for (const className of ['thread-input cbox-input', 'cmt-edit-input', 'thread-input']) {
    const h = harness([className])
    const [input] = h.inputs
    input.value = 'before after'
    input.setSelectionRange(7, 7)
    const events = []
    input.addEventListener('input', (event) => events.push(event))
    const file = { name: '写真.png', type: 'image/png', size: 12 }
    assert.equal(transfer(input, 'drop', [file]), true)
    assert.match(input.nextElementSibling.textContent, /送信中/)
    await settle()
    assert.equal(h.uploads[0].method, 'POST')
    assert.equal(h.uploads[0].body, file)
    assert.equal(h.uploads[0].headers['x-diffo-filename'], encodeURIComponent(file.name))
    assert.equal(input.value, 'before [画像 1] after')
    assert.equal(events[0].bubbles, true)
    assert.equal(input.setterCalls, 2)
    assert.equal(input.nextElementSibling.querySelectorAll('img').length, 1)
    assert.equal(transfer(input, 'paste', [{ name: 'notes.txt', size: 2 }]), true)
    await settle()
    assert.ok(input.value.includes('[ファイル 2]'))
    assert.equal(input.nextElementSibling.querySelectorAll('.diffo-attachment-card').length, 2)
  }
})

test('paste with text and files preserves native text paste without uploading; drop still uploads', async () => {
  for (const className of ['thread-input cbox-input', 'cmt-edit-input', 'thread-input']) {
    const h = harness([className])
    const [input] = h.inputs
    input.value = 'before'
    const files = [{ name: 'photo.png', size: 1 }]
    for (const text of ['copied text', ' ']) {
      assert.equal(transfer(input, 'paste', files, text), false)
      await settle()
      assert.equal(h.uploads.length, 0)
      assert.equal(input.value, 'before')
      assert.equal(input.nextElementSibling.querySelectorAll('.diffo-attachment-card').length, 0)
    }
    assert.equal(transfer(input, 'drop', files, 'copied text'), true)
    await settle()
    assert.equal(h.uploads.length, 1)
  }
})

test('in the reply bar the attachment view goes below the flex rows, and stays hidden while empty', async () => {
  const h = harness(['thread-input'])
  const [input] = h.inputs
  // 返信欄の作り: thread（block）> thread-foot（flex の row）> thread-input-wrap（flex の row）> textarea と送信ボタン
  const make = (className) => { const element = h.context.document.createElement('div'); element.className = className; return element }
  const thread = make('thread conv')
  const foot = make('thread-foot')
  const row = make('thread-input-wrap')
  h.root.append(thread)
  thread.append(foot)
  foot.append(row)
  row.append(input, make('btn'))
  h.mount()
  const view = foot.nextElementSibling
  assert.ok(view?.className.includes('diffo-attachment-editor'))
  assert.equal(row.children.length, 2)
  assert.equal(view.hidden, true)
  transfer(input, 'drop', [{ name: 'photo.png', size: 1 }])
  await settle()
  h.mount()
  assert.equal(foot.nextElementSibling, view)
  assert.equal(view.hidden, false)
  assert.equal(view.querySelectorAll('img').length, 1)
  input.remove()
  h.mount()
  assert.equal(view.parentElement, null)
})

test('attachment editor mounts are stable, remove buttons edit text, manual edits clear previews', async () => {
  const h = harness()
  const [input] = h.inputs
  transfer(input, 'paste', [{ name: 'photo.png', size: 1 }])
  await settle()
  h.mount()
  const before = h.mutations()
  h.mount()
  assert.equal(h.mutations(), before)
  assert.equal(input.listeners.drop.length, 1)
  input.nextElementSibling.querySelector('button').dispatchEvent({ type: 'click' })
  assert.equal(input.value.trim(), '')
  assert.equal(input.nextElementSibling.querySelectorAll('img').length, 0)
  input.value = `[photo](${attachmentPath})`
  input.dispatchEvent({ type: 'input' })
  assert.equal(input.nextElementSibling.querySelectorAll('img').length, 1)
  input.value = ''
  input.dispatchEvent({ type: 'input' })
  assert.equal(input.nextElementSibling.querySelectorAll('img').length, 0)
  input.remove()
  h.mount()
  assert.equal(h.root.querySelectorAll('.diffo-attachment-editor').length, 0)
})

test('plain text paste is untouched, failed or oversized uploads show errors without inserting links', async () => {
  const h = harness()
  const [input] = h.inputs
  assert.equal(transfer(input, 'paste', []), false)
  h.setFail()
  transfer(input, 'drop', [{ name: 'x.png', size: 2 }])
  await settle()
  assert.equal(input.value, '')
  assert.match(input.nextElementSibling.textContent, /送信に失敗.*413/)
  transfer(input, 'paste', [{ name: 'large.png', size: 20 * 1024 * 1024 + 1 }])
  await settle()
  assert.equal(h.uploads.length, 1)
  assert.match(input.nextElementSibling.textContent, /20 MiB/)
})

test('typing during upload is preserved at the current cursor', async () => {
  const h = harness()
  const [input] = h.inputs
  let finish
  h.defer(new Promise((resolve) => { finish = resolve }))
  transfer(input, 'drop', [{ name: 'photo.png', size: 1 }])
  await settle()
  input.value = 'typed later'
  input.setSelectionRange(input.value.length, input.value.length)
  finish()
  await settle()
  assert.equal(input.value, 'typed later [画像 1] ')
})

test('posted attachments recover sanitized hrefs from original review text and stay stable across rerenders', async () => {
  const h = harness([])
  const link = new h.context.Element('a')
  link.textContent = '写真'
  h.body.append(link) // sanitize は a を残し、絶対パスの href を消す。
  await h.context.fetch('/api/review')
  h.mount()
  assert.equal(link.getAttribute('href'), '/api/plugin/attachments/123-abc-photo.png')
  assert.equal(h.body.nextElementSibling.querySelector('img').src, '/api/plugin/attachments/123-abc-photo.png')
  assert.equal(h.body.nextElementSibling.querySelector('a').target, undefined)
  const before = h.mutations()
  h.mount()
  assert.equal(h.mutations(), before)
  h.body.replaceChildren()
  const fresh = new h.context.Element('a')
  fresh.textContent = '写真'
  h.body.append(fresh)
  h.mount()
  assert.equal(fresh.getAttribute('href'), '/api/plugin/attachments/123-abc-photo.png')
  assert.equal(h.message.querySelectorAll('.diffo-comment-attachments').length, 1)
  // 同じラベルでパスだけを編集すると sanitize 後の HTML は変わらない。
  h.setReview(`[写真](${otherPath})`)
  await h.context.fetch('/api/review')
  h.flush()
  assert.equal(fresh.getAttribute('href'), '/api/plugin/attachments/124-abc-notes.txt')
  assert.equal(h.body.nextElementSibling.querySelectorAll('img').length, 0)
  h.setReview('添付を削除')
  await h.context.fetch('/api/review')
  h.flush()
  assert.equal(h.message.querySelectorAll('.diffo-comment-attachments').length, 0)
})

test('token sequence is shared across composers and is retained after deletion and reload', async () => {
  const h = harness(['thread-input', 'cmt-edit-input'])
  transfer(h.inputs[0], 'drop', [{ name: 'photo.png', size: 1 }])
  await settle()
  transfer(h.inputs[1], 'drop', [{ name: 'notes.txt', size: 1 }])
  await settle()
  assert.equal(h.inputs[0].value, '[画像 1] ')
  assert.equal(h.inputs[1].value, '[ファイル 2] ')
  h.inputs[0].value = ''
  h.inputs[0].dispatchEvent({ type: 'input' })
  const reloaded = harness(undefined, { storage: h.storage })
  transfer(reloaded.inputs[0], 'drop', [{ name: 'another.png', size: 1 }])
  await settle()
  assert.equal(reloaded.inputs[0].value, '[画像 3] ')
  const separateTab = harness()
  transfer(separateTab.inputs[0], 'drop', [{ name: 'photo.png', size: 1 }])
  await settle()
  assert.equal(separateTab.inputs[0].value, '[画像 1] ')
})

test('token and legacy link previews follow source order and remove the selected occurrence', async () => {
  const h = harness()
  const [input] = h.inputs
  transfer(input, 'drop', [{ name: 'photo.png', size: 1 }])
  await settle()
  const legacy = `[notes](${otherPath})`
  input.value = `[画像 1] ${legacy} [画像 1] [画像 99]`
  input.dispatchEvent({ type: 'input' })
  const cards = () => input.nextElementSibling.querySelectorAll('.diffo-attachment-card')
  assert.equal(cards().length, 3)
  // カードの左上の表示で、本文のどのラベル（ラベルが無ければどのリンク）のサムネイルかが分かる
  assert.deepEqual(cards().map((card) => card.querySelector('.diffo-attachment-label').textContent), ['画像 1', 'notes', '画像 1'])
  cards()[2].querySelector('button').dispatchEvent({ type: 'click' })
  assert.equal(input.value, `[画像 1] ${legacy}  [画像 99]`)
  cards()[1].querySelector('button').dispatchEvent({ type: 'click' })
  assert.equal(input.value, '[画像 1]   [画像 99]')
  input.value = '[画像 99]'
  input.dispatchEvent({ type: 'input' })
  assert.equal(cards().length, 0)
  h.mount()
  const before = h.mutations()
  h.mount()
  assert.equal(h.mutations(), before)
})

test('fetch expands only registered tokens in text for the three comment write APIs', async () => {
  const h = harness()
  transfer(h.inputs[0], 'drop', [{ name: '写真 [a].png', size: 1 }, { name: 'notes.txt', size: 1 }])
  await settle()
  const expected = `[写真 \\[a\\].png](${attachmentPath}) [notes.txt](${otherPath}) [画像 99]`
  for (const [method, url] of [
    ['POST', '/api/review/threads'],
    ['POST', '/api/review/threads/t1/messages'],
    ['PATCH', 'http://localhost:3000/api/review/threads/t1/messages/m1'],
    ['POST', new URL('http://localhost:3000/api/review/threads?from=test')],
    ['PATCH', { url: 'http://localhost:3000/api/review/threads/t1/messages/m1', method: 'PATCH' }],
  ]) {
    const body = { text: '[画像 1] [ファイル 2] [画像 99]', intent: '[画像 1]', deliver: false, anchor: { title: '[画像 1]' } }
    const headers = { 'Content-Type': 'application/json' }
    const init = { method, headers, body: JSON.stringify(body) }
    await h.context.fetch(url, init)
    const sent = h.requests.at(-1)
    assert.equal(sent.url, url)
    assert.equal(sent.options.headers, headers)
    assert.deepEqual(JSON.parse(sent.options.body), { ...body, text: expected })
    assert.equal(JSON.parse(init.body).text, body.text)
  }
})

test('fetch leaves unknown tokens, other APIs, cross-origin requests, GET and non-string bodies untouched', async () => {
  const h = harness()
  transfer(h.inputs[0], 'drop', [{ name: 'photo.png', size: 1 }])
  await settle()
  const json = JSON.stringify({ text: '[画像 1]' })
  const form = new FormData()
  form.append('text', '[画像 1]')
  const cases = [
    ['/api/review/threads', { method: 'POST', body: JSON.stringify({ text: '[画像 99]' }) }],
    ['/api/review/finish', { method: 'POST', body: json }],
    ['/api/review/threads/t1/state', { method: 'POST', body: json }],
    ['/api/review/threads/t1/messages/m1/pr-comment', { method: 'PATCH', body: json }],
    ['https://example.com/api/review/threads', { method: 'POST', body: json }],
    ['/api/review/threads', { method: 'GET', body: json }],
    ['/api/review/threads', { body: json }],
    ['/api/review/threads', { method: 'PATCH', body: json }],
    ['/api/review/threads/t1/messages/m1', { method: 'POST', body: json }],
    ['/api/review/threads', { method: 'POST', body: form }],
    ['/api/review/threads', { method: 'POST', body: { text: '[画像 1]' } }],
    ['/api/review/threads', { method: 'POST', body: '{invalid json' }],
    ['/api/review/threads', { method: 'POST', body: 'null' }],
    ['/api/review/threads', { method: 'POST', body: '["[画像 1]"]' }],
    ['/api/review/threads', { method: 'POST', body: '{"text":3,"title":"[画像 1]"}' }],
    ['/api/review/threads', undefined],
  ]
  for (const [url, init] of cases) {
    await h.context.fetch(url, init)
    assert.equal(h.requests.at(-1).options, init)
  }
})

test('draft restoration retains token metadata and expands restored tokens when sending', async () => {
  const h = harness(['thread-input'], { reply: true })
  transfer(h.inputs[0], 'drop', [{ name: 'draft.png', size: 1 }])
  await settle()
  const drafts = JSON.parse(h.storage.getItem('diffo:composer-drafts:v1'))
  assert.equal(drafts['reply:t1'].text, '[画像 1] ')
  const saved = JSON.parse(h.storage.getItem('diffo:attachment-tokens:v1'))
  assert.deepEqual(saved.entries['[画像 1]'], { name: 'draft.png', path: attachmentPath })
  assert.equal(saved.sequence, 1)
  const reloaded = harness(['thread-input'], { reply: true, storage: h.storage })
  assert.equal(reloaded.inputs[0].value, '[画像 1] ')
  assert.equal(reloaded.root.querySelectorAll('img').length, 1)
  await reloaded.context.fetch('/api/review/threads/t1/messages', { method: 'POST', body: JSON.stringify({ text: reloaded.inputs[0].value }) })
  assert.equal(JSON.parse(reloaded.requests.at(-1).options.body).text, `[draft.png](${attachmentPath}) `)
  const before = reloaded.mutations()
  const setterCalls = reloaded.inputs[0].setterCalls
  reloaded.mount()
  assert.equal(reloaded.mutations(), before)
  assert.equal(reloaded.inputs[0].setterCalls, setterCalls)
})

test('unavailable and malformed sessionStorage do not prevent token insertion or sending', async () => {
  for (const storage of [
    { getItem() { throw Error('blocked') }, setItem() { throw Error('blocked') }, removeItem() { throw Error('blocked') } },
    { getItem() { return '{invalid json' }, setItem() {}, removeItem() {} },
  ]) {
    const h = harness(undefined, { storage })
    transfer(h.inputs[0], 'drop', [{ name: 'photo.png', size: 1 }])
    await settle()
    assert.equal(h.inputs[0].value, '[画像 1] ')
    await h.context.fetch('/api/review/threads', { method: 'POST', body: JSON.stringify({ text: h.inputs[0].value }) })
    assert.equal(JSON.parse(h.requests.at(-1).options.body).text, `[photo.png](${attachmentPath}) `)
  }
})

test('edit composer replaces attachment links once via the native setter and saves them as links', async () => {
  const original = `before [写真](${attachmentPath}) [notes](${otherPath}) [web](https://example.com/) after`
  const h = harness(['cmt-edit-input'], { values: [original] })
  const [input] = h.inputs
  assert.equal(input.value, 'before [画像 1] [ファイル 2] [web](https://example.com/) after')
  assert.equal(input.setterCalls, 2)
  assert.equal(input.events.filter((event) => event.type === 'input' && event.bubbles).length, 1)
  assert.equal(input.nextElementSibling.querySelectorAll('.diffo-attachment-card').length, 2)
  const before = h.mutations()
  h.mount()
  assert.equal(h.mutations(), before)
  assert.equal(input.setterCalls, 2)
  await h.context.fetch('/api/review/threads/t1/messages/m1', { method: 'PATCH', body: JSON.stringify({ text: input.value }) })
  assert.equal(JSON.parse(h.requests.at(-1).options.body).text, original)
  // 同じ DOM で本文が変わっても、mount は変換を繰り返さない。
  input.value = original
  h.mount()
  h.mount()
  assert.equal(input.value, original)
  assert.equal(input.setterCalls, 3)
})

test('image lightbox is shared by editor and posted previews and closes by Escape, backdrop and close button', async () => {
  const h = harness()
  transfer(h.inputs[0], 'drop', [{ name: 'photo.png', size: 1 }])
  await settle()
  await h.context.fetch('/api/review')
  h.mount()
  h.root.style.overflow = 'auto'
  const preview = h.inputs[0].nextElementSibling.querySelector('a')
  preview.focus()
  let prevented = false
  preview.dispatchEvent({ type: 'click', preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  const overlay = h.root.querySelector('.diffo-attachment-lightbox')
  const close = overlay.querySelector('button')
  assert.equal(overlay.parentElement, h.context.document.body)
  assert.equal(overlay.hidden, false)
  assert.equal(overlay.getAttribute('role'), 'dialog')
  assert.equal(overlay.getAttribute('aria-modal'), 'true')
  assert.equal(overlay.querySelector('img').src, '/api/plugin/attachments/123-abc-photo.png')
  assert.equal(h.context.document.activeElement, close)
  assert.equal(h.root.style.overflow, 'hidden')
  h.documentEvent({ type: 'keydown', key: 'Tab', shiftKey: true, preventDefault() {} })
  assert.equal(h.context.document.activeElement, close)
  overlay.dispatchEvent({ type: 'click', target: overlay.querySelector('img') })
  assert.equal(overlay.hidden, false)
  h.documentEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} })
  assert.equal(overlay.hidden, true)
  assert.equal(h.root.style.overflow, 'auto')
  assert.equal(h.context.document.activeElement, preview)
  const posted = h.body.nextElementSibling.querySelector('a')
  posted.dispatchEvent({ type: 'click', preventDefault() {} })
  assert.equal(h.root.querySelectorAll('.diffo-attachment-lightbox').length, 1)
  assert.equal(overlay.hidden, false)
  h.mount()
  const before = h.mutations()
  h.mount()
  assert.equal(h.mutations(), before)
  overlay.dispatchEvent({ type: 'click' })
  assert.equal(overlay.hidden, true)
  preview.dispatchEvent({ type: 'click', preventDefault() {} })
  close.dispatchEvent({ type: 'click' })
  assert.equal(overlay.hidden, true)
  assert.equal(h.root.style.overflow, 'auto')
})

test('non-image previews remain download links in both composers and posted comments', async () => {
  const h = harness()
  transfer(h.inputs[0], 'drop', [{ name: 'photo.png', size: 1 }, { name: 'notes.txt', size: 1 }])
  await settle()
  const links = h.inputs[0].nextElementSibling.querySelectorAll('a')
  assert.equal(links[1].target, '_blank')
  assert.equal(links[1].href, '/api/plugin/attachments/124-abc-notes.txt')
  assert.equal(links[1].listeners.click, undefined)
  h.setReview(`[notes](${otherPath})`)
  await h.context.fetch('/api/review')
  h.mount()
  const posted = h.body.nextElementSibling.querySelector('a')
  assert.equal(posted.target, '_blank')
  assert.equal(posted.href, links[1].href)
  assert.equal(posted.listeners.click, undefined)
  assert.equal(h.root.querySelectorAll('.diffo-attachment-lightbox').length, 0)
})

async function openList(h) {
  h.root.querySelector('.diffo-attachment-list-button').click()
  await settle()
  return h.root.querySelector('.diffo-attachment-list')
}
const listCards = (overlay) => overlay.querySelectorAll('.diffo-attachment-list-card')
const escape = (h) => h.documentEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} })

test('header image list button mounts before Finish review once and survives React header replacement', () => {
  const h = harness([], { header: true })
  const button = h.header.querySelector('.diffo-attachment-list-button')
  assert.equal(button.className, 'btn btn-ghost btn-icon diffo-attachment-list-button')
  assert.equal(button.getAttribute('aria-label'), '添付の画像の一覧')
  assert.equal(button.title, '添付の画像の一覧')
  assert.match(button.innerHTML, /^<svg.*aria-hidden="true"/)
  assert.equal(button.nextElementSibling.textContent, 'Finish review')
  const before = h.mutations()
  h.mount()
  assert.equal(h.mutations(), before)
  const finish = button.nextElementSibling
  button.remove()
  finish.insertAdjacentElement('afterend', button)
  h.mount()
  assert.equal(button.nextElementSibling, finish)
  const duplicate = h.context.document.createElement('button')
  duplicate.className = 'diffo-attachment-list-button'
  h.header.append(duplicate)
  h.mount()
  assert.equal(h.header.querySelectorAll('.diffo-attachment-list-button').length, 1)
  h.header.remove()
  const replacement = h.makeHeader()
  h.mount()
  assert.equal(h.root.querySelectorAll('.diffo-attachment-list-button').length, 1)
  assert.equal(replacement.querySelector('.diffo-attachment-list-button').nextElementSibling.textContent, 'Finish review')
  const after = h.mutations()
  h.mount()
  assert.equal(h.mutations(), after)
})

test('image list combines original messages and stored tokens, labels anchors, deduplicates paths and excludes other files', async () => {
  const storage = memoryStorage()
  const draftPath = '/tmp/diffo-attachments/abc123/draft.WebP'
  storage.setItem('diffo:attachment-tokens:v1', JSON.stringify({ sequence: 6, entries: {
    '[画像 1]': { name: 'stored photo', path: attachmentPath },
    '[ファイル 2]': { name: 'notes', path: otherPath },
    '[画像 3]': { name: 'draft', path: draftPath },
    '[画像 4]': { name: 'duplicate draft', path: draftPath },
    '[ファイル 5]': { name: 'vector', path: '/tmp/diffo-attachments/abc123/a.svg' },
    '[ファイル 6]': { name: 'pdf', path: '/tmp/diffo-attachments/abc123/a.pdf' },
  } }))
  const h = harness([], { header: true, storage })
  h.setThreads([
    { id: 't1', anchor: { kind: 'hunk', path: 'src/a.js', line: 12, endLine: 14, side: 'old' }, messages: [
      { text: `[posted photo](${attachmentPath}) [notes](${otherPath})` },
      { text: `[again](${attachmentPath}) [gif](/tmp/diffo-attachments/abc123/a.GIF)` },
    ] },
    { id: 't2', anchor: { kind: 'changeset' }, messages: [{ text: '[jpg](/tmp/diffo-attachments/abc123/a.JPEG)' }] },
    { id: 't3', anchor: { kind: 'file', path: 'README.md' }, messages: [{ text: '[webp](/tmp/diffo-attachments/abc123/a.webp)' }] },
    { id: 't4', anchor: { kind: 'hunk', path: 'b.js', line: 9, side: 'new' }, messages: [
      { text: `[same basename, different absolute path](/private/tmp/diffo-attachments/abc123/123-abc-photo.png) [svg](/tmp/diffo-attachments/abc123/a.svg)` },
    ] },
  ])
  const overlay = await openList(h)
  const cards = listCards(overlay)
  assert.equal(cards.length, 6)
  assert.deepEqual(cards.map((card) => card.querySelector('p').textContent), [
    '画像 1 · src/a.js:12〜14 (old side)', 'gif · src/a.js:12〜14 (old side)', 'jpg · the whole changeset', 'webp · README.md', 'same basename, different absolute path · b.js:9', '画像 3 · 送る前',
  ])
  assert.deepEqual(cards.map((card) => card.querySelector('img').alt), ['posted photo', 'gif', 'jpg', 'webp', 'same basename, different absolute path', 'draft'])
  assert.ok(cards.every((card) => card.querySelector('img').loading === 'lazy'))
  assert.equal(cards[0].querySelectorAll('button').length, 2)
  assert.equal(cards.at(-1).querySelectorAll('button').length, 1)
  assert.equal(h.requests.filter((r) => r.url === '/api/review').length, 1)
})

test('image list also includes in-memory tokens when sessionStorage is unavailable', async () => {
  const storage = { getItem() { throw Error('blocked') }, setItem() { throw Error('blocked') } }
  const h = harness(undefined, { header: true, storage })
  h.setThreads([])
  transfer(h.inputs[0], 'drop', [{ name: 'photo.png', size: 1 }])
  await settle()
  const overlay = await openList(h)
  assert.equal(listCards(overlay).length, 1)
  assert.equal(listCards(overlay)[0].querySelector('p').textContent, '画像 1 · 送る前')
})

test('empty image list reuses one body overlay, restores focus and closes by Escape, backdrop and close button', async () => {
  const h = harness([], { header: true })
  h.setThreads([])
  h.root.style.overflow = 'auto'
  const opener = h.header.querySelector('.diffo-attachment-list-button')
  const overlay = await openList(h)
  const close = overlay.querySelector('button')
  assert.equal(overlay.parentElement, h.context.document.body)
  assert.equal(overlay.getAttribute('role'), 'dialog')
  assert.equal(overlay.getAttribute('aria-modal'), 'true')
  assert.match(overlay.textContent, /添付の画像はまだありません/)
  assert.equal(h.context.document.activeElement, close)
  assert.equal(h.root.style.overflow, 'hidden')
  overlay.dispatchEvent({ type: 'click', target: overlay.querySelector('.diffo-attachment-list-panel') })
  assert.equal(overlay.hidden, false)
  escape(h)
  assert.equal(overlay.hidden, true)
  assert.equal(h.context.document.activeElement, opener)
  assert.equal(h.root.style.overflow, 'auto')
  assert.equal(await openList(h), overlay)
  overlay.click()
  assert.equal(overlay.hidden, true)
  assert.equal(h.context.document.activeElement, opener)
  await openList(h)
  close.click()
  assert.equal(overlay.hidden, true)
  assert.equal(h.root.querySelectorAll('.diffo-attachment-list').length, 1)
  await openList(h)
  h.header.remove()
  const replacement = h.makeHeader()
  h.mount()
  close.click()
  assert.equal(h.context.document.activeElement, replacement.querySelector('.diffo-attachment-list-button'))
})

test('image list reads latest review on every open and retains cached images on fetch failure', async () => {
  const h = harness([], { header: true })
  const overlay = await openList(h)
  assert.equal(listCards(overlay).length, 1)
  escape(h)
  h.setThreads([])
  await openList(h)
  assert.equal(listCards(overlay).length, 0)
  assert.match(overlay.textContent, /添付の画像はまだありません/)
  escape(h)
  h.setThreads([{ id: 't1', anchor: { kind: 'file', path: 'a.js' }, messages: [{ text: `[photo](${attachmentPath})` }] }])
  await h.context.fetch('/api/review')
  h.failReview()
  await openList(h)
  assert.equal(listCards(overlay).length, 1)
  assert.match(overlay.textContent, /最新情報を取得できませんでした/)
})

test('jump from image list closes overlay and scrolls the exact thread ID without selector interpolation', async () => {
  const h = harness([], { header: true })
  h.thread.dataset.threadId = 't"quoted'
  h.setThreads([{ id: 't"quoted', anchor: { kind: 'changeset' }, messages: [{ text: `[photo](${attachmentPath})` }] }])
  const overlay = await openList(h)
  listCards(overlay)[0].querySelectorAll('button')[1].click()
  assert.equal(overlay.hidden, true)
  assert.equal(h.thread.scrolled.block, 'center')
  assert.equal(h.root.style.overflow, '')
})

test('missing thread reports failure in popup and uses existing Threads pick button when available', async () => {
  const h = harness([], { header: true })
  h.thread.remove()
  const overlay = await openList(h)
  const jump = listCards(overlay)[0].querySelectorAll('button')[1]
  jump.click()
  assert.equal(overlay.hidden, false)
  assert.match(overlay.textContent, /スレッドへ移れませんでした/)
  const row = h.context.document.createElement('div')
  row.className = 'crow'
  row.dataset.thread = 't1'
  const pick = h.context.document.createElement('button')
  pick.className = 'crow-pick'
  let clicks = 0
  pick.addEventListener('click', () => {
    clicks++
    h.context.setTimeout(() => h.root.append(h.thread), 0)
  })
  row.append(pick)
  h.root.append(row)
  jump.click()
  h.flush()
  assert.equal(clicks, 1)
  assert.equal(overlay.hidden, true)
  assert.equal(h.thread.scrolled.block, 'center')
})

test('Threads navigation timeout keeps failure inside popup and closing cancels pending navigation', async () => {
  const h = harness([], { header: true })
  h.thread.remove()
  const overlay = await openList(h)
  const row = h.context.document.createElement('div')
  row.className = 'crow'
  row.dataset.thread = 't1'
  const pick = h.context.document.createElement('button')
  pick.className = 'crow-pick'
  row.append(pick)
  h.root.append(row)
  listCards(overlay)[0].querySelectorAll('button')[1].click()
  h.flush()
  assert.equal(overlay.hidden, false)
  assert.match(overlay.textContent, /スレッドへ移れませんでした/)
  listCards(overlay)[0].querySelectorAll('button')[1].click()
  escape(h)
  h.root.append(h.thread)
  h.flush()
  assert.equal(h.thread.scrolled, undefined)
})

test('image list opens shared lightbox and Escape dismisses only the top dialog in both creation orders', async () => {
  for (const lightboxFirst of [false, true]) {
    const h = harness(undefined, { header: true })
    if (lightboxFirst) {
      transfer(h.inputs[0], 'drop', [{ name: 'photo.png', size: 1 }])
      await settle()
      h.inputs[0].nextElementSibling.querySelector('a').dispatchEvent({ type: 'click', preventDefault() {} })
      escape(h)
    }
    const overlay = await openList(h)
    const preview = listCards(overlay)[0].querySelector('button')
    preview.focus()
    preview.click()
    const lightbox = h.root.querySelector('.diffo-attachment-lightbox')
    assert.equal(lightbox.hidden, false)
    assert.equal(lightbox.querySelector('img').src, listCards(overlay)[0].querySelector('img').src)
    assert.equal(h.root.querySelectorAll('.diffo-attachment-lightbox').length, 1)
    escape(h)
    assert.equal(lightbox.hidden, true)
    assert.equal(overlay.hidden, false)
    assert.equal(h.context.document.activeElement, preview)
    assert.equal(h.root.style.overflow, 'hidden')
    const close = overlay.querySelector('button')
    close.focus()
    h.documentEvent({ type: 'keydown', key: 'Tab', shiftKey: true, preventDefault() {} })
    assert.equal(h.context.document.activeElement, listCards(overlay)[0].querySelectorAll('button')[1])
    h.documentEvent({ type: 'keydown', key: 'Tab', shiftKey: false, preventDefault() {} })
    assert.equal(h.context.document.activeElement, close)
    escape(h)
    assert.equal(overlay.hidden, true)
    assert.equal(h.root.style.overflow, '')
  }
})

test('closing image list while review fetch is pending does not reopen it', async () => {
  const h = harness([], { header: true })
  let finish
  h.deferReview(new Promise((resolve) => { finish = resolve }))
  h.header.querySelector('.diffo-attachment-list-button').click()
  const overlay = h.root.querySelector('.diffo-attachment-list')
  escape(h)
  finish()
  await settle()
  assert.equal(overlay.hidden, true)
  assert.equal(h.context.document.activeElement, h.header.querySelector('.diffo-attachment-list-button'))
})

function storedImageLabels() {
  const storage = memoryStorage()
  storage.setItem('diffo:attachment-tokens:v1', JSON.stringify({ sequence: 10, entries: {
    '[画像 10]': { name: 'later', path: attachmentPath },
    '[画像 2]': { name: 'earlier', path: attachmentPath },
    '[画像 1]': { name: 'same basename', path: attachmentPath.replace('/tmp/', '/private/tmp/') },
  } }))
  return storage
}
const postedLabel = (h) => h.body.nextElementSibling.querySelector('.diffo-attachment-label').textContent

test('posted thumbnail displays the image label restored from sessionStorage', async () => {
  const storage = memoryStorage()
  storage.setItem('diffo:attachment-tokens:v1', JSON.stringify({ sequence: 3, entries: {
    '[画像 3]': { name: 'photo.png', path: attachmentPath },
  } }))
  const h = harness([], { storage })
  await h.context.fetch('/api/review')
  h.mount()
  assert.equal(postedLabel(h), '画像 3')
})

test('posted thumbnail falls back to the filename without a matching image label', async () => {
  const h = harness([])
  await h.context.fetch('/api/review')
  h.mount()
  assert.equal(postedLabel(h), '写真')
})

test('posted thumbnail selects the smallest numeric image label for the exact absolute path', async () => {
  const h = harness([], { storage: storedImageLabels() })
  await h.context.fetch('/api/review')
  h.mount()
  assert.equal(postedLabel(h), '画像 2')
})

test('posted thumbnail with an image label does not mutate DOM on the second mount', async () => {
  const h = harness([], { storage: storedImageLabels() })
  await h.context.fetch('/api/review')
  h.mount()
  const gallery = h.body.nextElementSibling
  const card = gallery.children[0]
  const before = h.mutations()
  h.mount()
  assert.equal(h.mutations(), before)
  assert.equal(h.body.nextElementSibling, gallery)
  assert.equal(gallery.children[0], card)
})

test('posted thumbnail refreshes when this tab registers a matching label later', async () => {
  const h = harness()
  await h.context.fetch('/api/review')
  h.mount()
  assert.equal(postedLabel(h), '写真')
  transfer(h.inputs[0], 'drop', [{ name: 'photo.png', size: 1 }])
  await settle()
  h.mount()
  assert.equal(postedLabel(h), '画像 1')
  const card = h.body.nextElementSibling.children[0]
  const before = h.mutations()
  transfer(h.inputs[0], 'drop', [{ name: 'notes.txt', size: 1 }])
  await settle()
  h.mount()
  assert.equal(postedLabel(h), '画像 1')
  assert.equal(h.body.nextElementSibling.children[0], card)
  assert.ok(h.mutations() > before) // 入力欄には新しい添付が増える。
  const after = h.mutations()
  h.mount()
  assert.equal(h.mutations(), after)
})

test('image list displays the smallest posted image label beside its location', async () => {
  const h = harness([], { header: true, storage: storedImageLabels() })
  h.setThreads([{ id: 't1', anchor: { kind: 'file', path: 'a.js' }, messages: [
    { text: `[photo](${attachmentPath}) [unmapped](/tmp/diffo-attachments/abc123/unmapped.png)` },
  ] }])
  const overlay = await openList(h)
  assert.deepEqual(listCards(overlay).slice(0, 2).map((card) => card.querySelector('p').textContent), [
    '画像 2 · a.js', 'unmapped · a.js',
  ])
})
