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
    setAttribute(key, value) { this.attrs[key] = value; mutations++ }
    getAttribute(key) { return this.attrs[key] ?? null }
    hasAttribute(key) { return key in this.attrs }
    matches(selector) {
      return selector.split(', ').some((part) => {
        const [tag, ...classes] = part.split('.')
        return (!tag || tag === this.tag) && classes.every((c) => this.classList.contains(c))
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
      assert.equal(position, 'afterend')
      if (child.parentElement) child.remove()
      child.parentElement = this.parentElement
      this.parentElement.children.splice(this.parentElement.children.indexOf(this) + 1, 0, child)
      mutations++
    }
    remove() { this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; mutations++ }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn) }
    focus() { context.document.activeElement = this }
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
  const storage = options.storage ?? memoryStorage()
  const context = {
    document: {
      readyState: 'loading', documentElement: { setAttribute() {} }, body: root,
      createElement: (tag) => new Element(tag),
      addEventListener: (type, fn) => {
        if (type === 'DOMContentLoaded') ready.push(fn)
        else (documentListeners[type] ??= []).push(fn)
      },
      querySelector: () => null,
      querySelectorAll: (selector) => {
        if (selector === 'textarea.thread-input' && !options.reply || selector === '.thread[data-thread-id]') return []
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
      if (url === '/api/review') return { ok: true, clone: () => ({ json: async () => ({ threads: [{ id: 't1', messages: [{ text: reviewText }] }] }) }) }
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
  return { root, inputs, body, message, context, storage, requests, mount: () => mount(), mutations: () => mutations, uploads,
    documentEvent: (event) => { for (const listener of documentListeners[event.type] ?? []) listener(event) },
    setFail: () => { fail = true }, defer: (promise) => { deferred = promise },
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
  // カードの左上の表示で、本文のどの札（札が無ければどのリンク）のサムネイルかが分かる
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
