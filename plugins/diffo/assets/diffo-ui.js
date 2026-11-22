(() => {
  const storageKey = 'diffo:hide-resolved-threads'
  const draftStorageKey = 'diffo:composer-drafts:v1'
  const hiddenAttribute = 'data-diffo-hide-resolved'
  const toggleClass = 'diffo-resolved-toggle'
  const lgtmButtonClass = 'diffo-lgtm-button'
  const lgtmMessage =
    'LGTM。レビューは完了です。`diffo end` を実行し、polling も終了してください。このメッセージへの返信は不要です。'
  const restoringInputs = new WeakSet()
  const attachmentSelector = 'textarea.thread-input, textarea.cmt-edit-input'
  const attachmentThreads = new Map()
  let attachmentReviewThreads = []
  const attachmentStorageKey = 'diffo:attachment-tokens:v1'
  const attachmentTokens = new Map()
  const tokenPattern = /\[(画像|ファイル) ([1-9]\d*)\]/g
  let attachmentSequence = 0

  // Markdown のリンクだけを対象にする。保存名はサーバーと同じ文字集合に限る。
  const attachmentName = (path) => {
    const match = /^\/(?:[^\r\n]*\/)?diffo-attachments\/[A-Za-z0-9._-]+\/([A-Za-z0-9._-]+)$/.exec(path)
    return match && !['.', '..'].includes(match[1]) ? match[1] : null
  }
  const attachmentLinks = (text) => {
    const links = []
    const pattern = /(?<!!)\[((?:\\.|[^\]\\\n])*)\]\((?:<([^>\r\n]+)>|([^\s()]+))\)/g
    for (const match of text.matchAll(pattern)) {
      const path = match[2] ?? match[3]
      const savedName = attachmentName(path)
      if (!savedName) continue
      links.push({
        name: match[1].replace(/\\([\\\[\]])/g, '$1'), path, savedName,
        url: `/api/plugin/attachments/${savedName}`,
        image: /\.(png|jpe?g|gif|webp)$/i.test(savedName),
        start: match.index, end: match.index + match[0].length,
      })
    }
    return links
  }
  const removeAttachment = (text, link) => {
    const match = editorAttachments(text).find((item) =>
      item.path === link.path && item.start === link.start,
    )
    return match ? text.slice(0, match.start) + text.slice(match.end) : text
  }
  const attachmentMarkdown = ({ name, path }) => {
    const label = name.replace(/[\r\n]/g, ' ').replace(/[\\\[\]]/g, '\\$&')
    return `[${label}](${/[\s()]/.test(path) ? `<${path}>` : path})`
  }
  const isAttachmentImage = (path) => /\.(png|jpe?g|gif|webp)$/i.test(path)
  // 対応表は下書きと同じタブに保存する。storage が使えない場合もメモリ上では使える。
  try {
    const saved = JSON.parse(sessionStorage.getItem(attachmentStorageKey) ?? '{}')
    if (Number.isSafeInteger(saved.sequence) && saved.sequence >= 0) attachmentSequence = saved.sequence
    for (const [token, entry] of Object.entries(saved.entries ?? {})) {
      const match = /^\[(画像|ファイル) ([1-9]\d*)\]$/.exec(token)
      if (!match || !Number.isSafeInteger(Number(match[2]))) continue
      attachmentSequence = Math.max(attachmentSequence, Number(match[2]))
      if (typeof entry?.name === 'string' && typeof entry.path === 'string' && attachmentName(entry.path)) {
        attachmentTokens.set(token, { name: entry.name, path: entry.path })
      }
    }
  } catch {
    // 読み込みに失敗しても、このタブで新しいラベルを使える。
  }
  const registerAttachment = ({ name, path }) => {
    const token = `[${isAttachmentImage(path) ? '画像' : 'ファイル'} ${++attachmentSequence}]`
    attachmentTokens.set(token, { name, path })
    try {
      sessionStorage.setItem(attachmentStorageKey, JSON.stringify({
        sequence: attachmentSequence, entries: Object.fromEntries(attachmentTokens),
      }))
    } catch {
      // 保存できない場合も、送信時にはメモリ上の対応表を使う。
    }
    return token
  }
  // 同じ絶対パスに対応する画像ラベルのうち、最小の番号を使う。
  const postedAttachmentLabel = (link) => {
    let smallest = Infinity
    for (const [token, entry] of attachmentTokens) {
      const match = /^\[画像 ([1-9]\d*)\]$/.exec(token)
      if (entry.path === link.path && match) smallest = Math.min(smallest, Number(match[1]))
    }
    return Number.isFinite(smallest) ? `画像 ${smallest}` : link.name
  }
  const editorAttachments = (text) => {
    const links = attachmentLinks(text)
    const tokens = []
    for (const match of text.matchAll(tokenPattern)) {
      const entry = attachmentTokens.get(match[0])
      if (!entry || links.some((link) => match.index >= link.start && match.index < link.end)) continue
      const savedName = attachmentName(entry.path)
      tokens.push({ ...entry, savedName, url: `/api/plugin/attachments/${savedName}`, token: match[0].slice(1, -1),
        image: isAttachmentImage(entry.path), start: match.index, end: match.index + match[0].length })
    }
    return [...links, ...tokens].sort((a, b) => a.start - b.start)
  }
  const expandAttachmentTokens = (text) => text.replace(tokenPattern, (token) => {
    const entry = attachmentTokens.get(token)
    return entry ? attachmentMarkdown(entry) : token
  })
  const tokenizeAttachmentLinks = (text) => {
    // 後ろから差し替えて、元の本文で得た位置を保つ。番号は本文の順に振る。
    const links = attachmentLinks(text).map((link) => ({ ...link, token: registerAttachment(link) }))
    for (const link of links.reverse()) text = text.slice(0, link.start) + link.token + text.slice(link.end)
    return text
  }
  const attachmentRequestInit = (input, init) => {
    try {
      const url = new URL(typeof input === 'string' ? input : input.url ?? input.href, location.href)
      const method = (init?.method ?? input.method ?? 'GET').toUpperCase()
      const post = method === 'POST' && /^\/api\/review\/threads(?:\/[^/]+\/messages)?$/.test(url.pathname)
      const patch = method === 'PATCH' && /^\/api\/review\/threads\/[^/]+\/messages\/[^/]+$/.test(url.pathname)
      if (url.origin !== location.origin || (!post && !patch) || typeof init?.body !== 'string') return init
      const body = JSON.parse(init.body)
      if (!body || Array.isArray(body) || typeof body.text !== 'string') return init
      const text = expandAttachmentTokens(body.text)
      return text === body.text ? init : { ...init, body: JSON.stringify({ ...body, text }) }
    } catch {
      return init
    }
  }
  globalThis.__diffoAttachments = { attachmentName, attachmentLinks, removeAttachment, attachmentMarkdown }
  const unplacedClass = 'diffo-unplaced-thread'
  const rewrittenClass = 'diffo-rewritten-thread'
  const relocatedBadgeClass = 'diffo-relocated-badge'
  const contextWrapClass = 'diffo-context-wrap'
  const contextTargetClass = 'diffo-ctx-target'
  const badgeLabels = {
    relocated: 'thread relocated',
    guessed: 'thread relocated (guessed)',
    outdated: 'outdated',
  }
  // 行番号（範囲なら「17〜18」）
  const lineRange = (from, to) => (to === undefined || to === from ? `${from}` : `${from}〜${to}`)
  // バッジにフォーカスしたとき（マウス・キーボード・タップ）に diffo の data-tip で出す、移した理由
  const relocationTip = (note) => {
    const from = lineRange(note.from, note.fromEnd)
    if (note.kind === 'outdated') {
      return `コメントした ${from} 行目の行が今の差分に見つからないため、このスレッドをファイル単位の一覧に移した。コメントしたときの行: ${note.original}`
    }
    const to = lineRange(note.to, note.toEnd)
    if (note.kind === 'guessed') {
      return `コメントした ${from} 行目の行は書き換えられている。書き換えた後の行と推定した ${to} 行目の下に、このスレッドを移した。コメントしたときの行: ${note.original}`
    }
    return `ファイルの編集で行番号がずれたため、コメントした ${from} 行目の行を ${to} 行目で見つけ、その下にこのスレッドを移した。`
  }

  // --- スレッドの表示位置を、保存した行番号ではなく snapshot から探し直す ---
  //
  // diffo-patch が diffo のクライアントの配置処理（通常の差分の表示だけ）に接続口を足し、
  // スレッドを hunk と行へ振り分ける直前に placeThreads を呼ぶ。
  // 保存済みのスレッドは変えず、表示用のコピーの anchor だけを差し替える。

  const markers = { add: '+', del: '-', context: ' ' }
  let unplacedThreadIds = new Set()
  let rewrittenThreads = new Map()
  // スレッドを移したことの記録。id → { kind: relocated | guessed | outdated, from, fromEnd, to, toEnd, original }
  let relocationNotes = new Map()
  // the commented change の欄に出す行と、枠を付ける行。id → { rows, start, end, inject }
  let contextTargets = new Map()

  const lineOnSide = (side, kind) => (side === 'old' ? kind !== 'add' : kind !== 'del')
  const rowOnSide = (side, row) => (side === 'old' ? row[0] !== '+' : row[0] !== '-')
  const lineNo = (side, line) => (side === 'old' ? line.oldNo : line.newNo)

  // hunk のうち、コメントした側（old なら context と del、new なら context と add）の行の並び
  const sideSequence = (hunk, side) => {
    const seq = []
    for (const line of hunk.lines ?? []) {
      if (!lineOnSide(side, line.kind)) continue
      const no = lineNo(side, line)
      if (no === null || no === undefined) continue
      seq.push({ text: line.text, no })
    }
    return seq
  }

  // codeContext（hunk 全体）または anchored.text（範囲の先頭 10 diff 行）から、
  // コメントした範囲と前後の行を、コメントした側の行だけで取り出す
  const readSnapshot = (thread) => {
    const { anchor, anchored } = thread
    if (
      !anchored ||
      !Number.isInteger(anchored.start) ||
      !Number.isInteger(anchored.end) ||
      anchored.end < anchored.start
    ) {
      return null
    }
    let rows
    let offset
    if (typeof thread.codeContext === 'string' && thread.codeContext !== '') {
      rows = thread.codeContext.split('\n')
      offset = 0
      if (anchored.end >= rows.length) return null
    } else if (typeof anchored.text === 'string' && anchored.text !== '') {
      rows = anchored.text.split('\n')
      offset = anchored.start
    } else {
      return null
    }

    const side = anchor.side
    const last = offset + rows.length - 1
    const target = []
    for (let i = anchored.start; i <= Math.min(anchored.end, last); i++) {
      if (rowOnSide(side, rows[i - offset])) target.push(rows[i - offset].slice(1))
    }
    const before = []
    for (let i = anchored.start - 1; i >= offset; i--) {
      if (rowOnSide(side, rows[i - offset])) before.push(rows[i - offset].slice(1))
    }
    const after = []
    for (let i = anchored.end + 1; i <= last; i++) {
      if (rowOnSide(side, rows[i - offset])) after.push(rows[i - offset].slice(1))
    }
    return {
      rows,
      // anchored.text は範囲の先頭が hunk の先頭（start が 0）でも hunk 全体ではない
      fullHunk: typeof thread.codeContext === 'string' && thread.codeContext !== '',
      truncated: anchored.end > last,
      target,
      before,
      after,
    }
  }

  const withLines = (anchor, hunkId, line, endLine) => {
    const next = { ...anchor, hunkId, line }
    if (anchor.endLine !== undefined) next.endLine = endLine
    return next
  }

  // (1) 同じ hunkId の hunk が、書いたときと同じ行の並びのまま残っているなら、hunk の中の位置で決める
  const placeInSameHunk = (thread, file, snapshot) => {
    if (!snapshot.fullHunk) return null
    const { anchor, anchored } = thread
    const hunk = file.hunks.find((candidate) => candidate.id === anchor.hunkId)
    if (!hunk || hunk.lines.length !== snapshot.rows.length) return null
    const same = hunk.lines.every(
      (line, index) => markers[line.kind] + line.text === snapshot.rows[index],
    )
    if (!same) return null
    const covered = hunk.lines
      .slice(anchored.start, anchored.end + 1)
      .filter((line) => lineOnSide(anchor.side, line.kind) && lineNo(anchor.side, line) != null)
    if (covered.length === 0) return null
    return withLines(
      anchor,
      hunk.id,
      lineNo(anchor.side, covered[0]),
      lineNo(anchor.side, covered.at(-1)),
    )
  }

  const contextScore = (seq, position, length, snapshot) => {
    let score = 0
    while (
      score < snapshot.before.length &&
      position - 1 - score >= 0 &&
      seq[position - 1 - score].text === snapshot.before[score]
    ) {
      score++
    }
    let after = 0
    while (
      after < snapshot.after.length &&
      position + length + after < seq.length &&
      seq[position + length + after].text === snapshot.after[after]
    ) {
      after++
    }
    return score + after
  }

  // (2) コメントした側の行の並びの中で、範囲のテキスト列が連続して一致する箇所を探す。
  // snapshot に前後の行があれば、候補が 1 つでも前後の行が 1 行以上一致することを求める
  // （コメントした行が書き換わり、同じ文字列の無関係な行だけが残った場合に付けない）。
  // 複数あれば前後の行の一致数で絞り、それでも並べば決めない
  const searchInFile = (thread, file, snapshot) => {
    const { anchor } = thread
    const target = snapshot.target
    // 範囲が 10 diff 行で切れた snapshot は末尾を確かめられないので決めない
    if (target.length === 0 || snapshot.truncated) return null
    const candidates = []
    for (const hunk of file.hunks) {
      const seq = sideSequence(hunk, anchor.side)
      for (let position = 0; position + target.length <= seq.length; position++) {
        if (target.every((text, offset) => seq[position + offset].text === text)) {
          candidates.push({ hunk, seq, position })
        }
      }
    }
    if (candidates.length === 0) return null

    const scored = candidates.map((candidate) => ({
      ...candidate,
      score: contextScore(candidate.seq, candidate.position, target.length, snapshot),
    }))
    const top = Math.max(...scored.map((candidate) => candidate.score))
    const hasContext = snapshot.before.length + snapshot.after.length > 0
    if (hasContext && top === 0) return null
    const winners = scored.filter((candidate) => candidate.score === top)
    if (winners.length !== 1) return null

    const { hunk, seq, position } = winners[0]
    return withLines(
      anchor,
      hunk.id,
      seq[position].no,
      seq[position + target.length - 1].no,
    )
  }

  // --- (3) コメントした行が書き換えられたスレッドを、base 側の行で位置を決める ---
  //
  // base はレビュー中に変わらない。snapshot の old 側の行（hunk の base の範囲）を base のファイルで
  // 一字一句の一致で探し、1 か所に決まれば、コメントした行を含む変更のかたまりが base のどの行を
  // 置き換えていたかが決まる。今の差分の削除行の oldNo は base の行番号なので、その base の行を今
  // 置き換えているかたまりの追加行から、描く行を選ぶ。

  // 文字の類似度: 2 × 最長共通部分列の長さ ÷ 両方の長さの和
  const similarity = (a, b) => {
    if (a === b) return 1
    if (a.length === 0 || b.length === 0) return 0
    const left = [...a]
    const right = [...b]
    let previous = new Uint16Array(right.length + 1)
    let current = new Uint16Array(right.length + 1)
    for (let i = 1; i <= left.length; i++) {
      for (let j = 1; j <= right.length; j++) {
        current[j] =
          left[i - 1] === right[j - 1]
            ? previous[j - 1] + 1
            : Math.max(previous[j], current[j - 1])
      }
      ;[previous, current] = [current, previous]
    }
    return (2 * previous[right.length]) / (left.length + right.length)
  }

  // hunk の行を変更のかたまり（context 行で区切った、連続する削除行と追加行）に分ける
  const changeBlocks = (hunk) => {
    const blocks = []
    let block = null
    let previousOld = null
    for (const line of hunk.lines ?? []) {
      if (line.kind === 'context') {
        if (block) {
          block.nextOldNo = line.oldNo
          blocks.push(block)
          block = null
        }
        previousOld = line.oldNo
        continue
      }
      if (!block) block = { hunk, previousOldNo: previousOld, nextOldNo: null, dels: [], adds: [] }
      if (line.kind === 'del') {
        block.dels.push(line)
        previousOld = line.oldNo
      } else {
        block.adds.push(line)
      }
    }
    if (block) blocks.push(block)
    // hunk の先頭のかたまり（ファイルの先頭への挿入など）は、直前の base の行番号を後ろの行から求める
    for (const each of blocks) {
      if (each.previousOldNo !== null) continue
      const following = each.dels[0]?.oldNo ?? each.nextOldNo
      if (following != null) each.previousOldNo = following - 1
    }
    return blocks
  }

  // base のファイルの行（スレッドの path → 行の配列。取れなかったファイルは null）。
  // 描く処理は同期なので、installBaseFetch が diffo のクライアントの取得に合わせて先に取っておく
  let baseFiles = new Map()
  const normalizeLine = (text) => text.replace(/\r$/, '')
  const toBaseLines = (text) => {
    const lines = text.split('\n')
    if (lines.at(-1) === '') lines.pop()
    return lines.map(normalizeLine)
  }

  // snapshot の old 側の行（hunk の base の範囲）全体を base のファイルで探す。
  // 1 か所に決まれば、snapshot の行の番号 → base の行番号の対応を返す
  const locateSnapshotInBase = (baseLines, rows) => {
    const oldRows = []
    rows.forEach((row, index) => {
      if (row[0] !== '+') oldRows.push({ index, text: normalizeLine(row.slice(1)) })
    })
    if (oldRows.length === 0) return null
    let found = -1
    for (let start = 0; start + oldRows.length <= baseLines.length; start++) {
      if (oldRows.every((row, offset) => baseLines[start + offset] === row.text)) {
        if (found !== -1) return null
        found = start
      }
    }
    if (found === -1) return null
    return new Map(oldRows.map((row, offset) => [row.index, found + offset + 1]))
  }

  // 2 つの行の並びの、一字一句同じ行どうしの対応（最長共通部分列）。[左の番号, 右の番号] の組
  const alignEqual = (left, right) => {
    const table = Array.from({ length: left.length + 1 }, () => new Uint16Array(right.length + 1))
    for (let i = left.length - 1; i >= 0; i--) {
      for (let j = right.length - 1; j >= 0; j--) {
        table[i][j] =
          left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
      }
    }
    const pairs = []
    let i = 0
    let j = 0
    while (i < left.length && j < right.length) {
      if (left[i] === right[j]) {
        pairs.push([i, j])
        i++
        j++
      } else if (table[i + 1][j] >= table[i][j + 1]) {
        i++
      } else {
        j++
      }
    }
    return pairs
  }

  // 類似度で選ぶときの下限。これより似ていなければ、書き換えた行とはみなさない
  const minimumSimilarity = 0.5

  const pickLine = (candidate) => ({
    hunk: candidate.block.hunk,
    newNo: candidate.line.newNo,
    text: candidate.line.text,
  })

  // snapshot の行 rowIndex を、今の差分の追加行（hunk と newNo）に対応づける。決まらなければ null
  const mapRowByBase = (file, rows, baseNoOfRow, rowIndex) => {
    const kind = rows[rowIndex][0]
    const commented = rows[rowIndex].slice(1)
    let start = rowIndex
    let end = rowIndex
    if (kind === '+') {
      while (start > 0 && rows[start - 1][0] !== ' ') start--
      while (end < rows.length - 1 && rows[end + 1][0] !== ' ') end++
    } else if (kind !== ' ') {
      return null
    }
    // context 行が今も同じ base の行の context 行なら、その行（範囲の端が変わっていない場合）
    if (kind === ' ') {
      const baseNo = baseNoOfRow.get(rowIndex)
      for (const hunk of file.hunks) {
        const line = (hunk.lines ?? []).find(
          (candidate) => candidate.kind === 'context' && candidate.oldNo === baseNo,
        )
        if (line) return { hunk, newNo: line.newNo, text: line.text }
      }
    }
    // かたまりが置き換えていた base の行。コメントした行が context 行なら、その 1 行
    const delNos = new Set()
    const snapshotAdds = []
    for (let i = start; i <= end; i++) {
      if (kind === ' ' || rows[i][0] === '-') delNos.add(baseNoOfRow.get(i))
      else snapshotAdds.push(i)
    }
    // 挿入だけのかたまりなら、挿入した位置（直前の base の行の番号）
    let insertedAfter = null
    if (delNos.size === 0) {
      for (let i = start - 1; i >= 0 && insertedAfter === null; i--) {
        if (rows[i][0] !== '+') insertedAfter = baseNoOfRow.get(i)
      }
      for (let i = end + 1; i < rows.length && insertedAfter === null; i++) {
        if (rows[i][0] !== '+') insertedAfter = baseNoOfRow.get(i) - 1
      }
      if (insertedAfter === null) return null
    }

    // 今の差分で、その base の行を置き換えているかたまり。挿入だけなら、同じ位置への追加か、
    // 挿入した位置の直前・直後の base の行も書き換えているかたまり
    const blocks = file.hunks.flatMap(changeBlocks).filter((block) =>
      delNos.size > 0
        ? block.dels.some((line) => delNos.has(line.oldNo))
        : (block.dels.length === 0 && block.previousOldNo === insertedAfter) ||
          block.dels.some(
            (line) => line.oldNo === insertedAfter || line.oldNo === insertedAfter + 1,
          ),
    )
    return chooseFromBlocks(blocks, kind, rows, snapshotAdds, rowIndex, commented, true)
  }

  // 今の差分の変更のかたまり blocks の追加行から、snapshot の行 rowIndex に当たる行を選ぶ。決まらなければ null。
  // sameBase は、blocks が書いたときと同じ base の行を置き換えているか（base 側の段だけ true）
  const chooseFromBlocks = (blocks, kind, rows, snapshotAdds, rowIndex, commented, sameBase) => {
    const current = blocks.flatMap((block) => block.adds.map((line) => ({ block, line })))
    if (current.length === 0) return null

    // 追加行の並びを一字一句同じ行で対応づけ、コメントした行が入るすき間に候補を絞る
    let gap = current
    let gapIndex = -1
    // すき間にある、書いたときの行（コメントした行を含む）と、その中のコメントした行の番号
    let written = [commented]
    let writtenIndex = 0
    if (kind === '+') {
      const k = snapshotAdds.indexOf(rowIndex)
      const pairs = alignEqual(
        snapshotAdds.map((i) => rows[i].slice(1)),
        current.map((candidate) => candidate.line.text),
      )
      const same = pairs.find(([i]) => i === k)
      if (same) return pickLine(current[same[1]])
      const before = pairs.filter(([i]) => i < k).at(-1) ?? [-1, -1]
      const after = pairs.find(([i]) => i > k) ?? [snapshotAdds.length, current.length]
      gap = current.slice(before[1] + 1, after[1])
      written = snapshotAdds.slice(before[0] + 1, after[0]).map((i) => rows[i].slice(1))
      writtenIndex = k - before[0] - 1
      // かたまりが 1 つで、すき間の追加行の数が書いたときと同じなら、すき間の中で同じ番目を先に試す
      if (blocks.length === 1 && gap.length === written.length) gapIndex = writtenIndex
    }
    if (gap.length === 0) return null

    // 互いに最も似ている組だけを採る。コメントした行から見て最も似ている今の行で、その今の行から見ても、
    // すき間の書いたときの行のうち最も似ているのがコメントした行であること
    // （取り消した行や消した行のスレッドを、残った別の行の書き換えと取り違えない）
    const bestOf = (scores) => {
      const best = Math.max(...scores)
      return scores.flatMap((score, index) => (score === best ? [index] : []))
    }
    const forward = gap.map((candidate) => similarity(commented, candidate.line.text))
    const forwardBest = bestOf(forward)
    const backwardBest = (index) => bestOf(written.map((text) => similarity(text, gap[index].line.text)))
    // 同じ番目の行は、互いに最も似ている組に入るときに採る（並んだときは位置で決める）。
    // すき間が書いたときも今も 1 行だけなら、同じ base の位置の 1 対 1 の置き換えなので、類似度の下限を問わない
    // （同じ base の行を置き換えていると分かっている base 側の段だけ）
    if (
      gapIndex >= 0 &&
      forwardBest.includes(gapIndex) &&
      backwardBest(gapIndex).includes(writtenIndex) &&
      (forward[gapIndex] >= minimumSimilarity || (sameBase && gap.length === 1))
    ) {
      return pickLine(gap[gapIndex])
    }
    if (forwardBest.length !== 1 || forward[forwardBest[0]] < minimumSimilarity) return null
    const backward = backwardBest(forwardBest[0])
    if (backward.length !== 1 || backward[0] !== writtenIndex) return null
    return pickLine(gap[forwardBest[0]])
  }

  // snapshot の行 rowIndex（追加行）を含む変更のかたまりの、追加行の番号の並び
  const snapshotBlockAdds = (rows, rowIndex) => {
    let start = rowIndex
    let end = rowIndex
    while (start > 0 && rows[start - 1][0] !== ' ') start--
    while (end < rows.length - 1 && rows[end + 1][0] !== ' ') end++
    const adds = []
    for (let i = start; i <= end; i++) if (rows[i][0] === '+') adds.push(i)
    return adds
  }

  // (4) base 側の段で決まらなかった書き換え（agent の書き直しで、変更のかたまりの切れ目が変わった場合）。
  // コメントした行と同じかたまりの、ほかの追加行と一字一句同じ行が今の差分に残っていれば、
  // その行を含む今のかたまりの中で選ぶ。残っている行が 2 つ以上のかたまりに分かれていれば決めない
  const mapRowByNeighbor = (file, rows, rowIndex) => {
    if (rows[rowIndex][0] !== '+') return null
    const snapshotAdds = snapshotBlockAdds(rows, rowIndex)
    const neighbours = new Set(snapshotAdds.filter((i) => i !== rowIndex).map((i) => rows[i].slice(1)))
    if (neighbours.size === 0) return null
    const blocks = file.hunks
      .flatMap(changeBlocks)
      .filter((block) => block.adds.some((line) => neighbours.has(line.text)))
    if (blocks.length !== 1) return null
    return chooseFromBlocks(blocks, '+', rows, snapshotAdds, rowIndex, rows[rowIndex].slice(1), false)
  }

  // 類似度で選ぶとき、最も似た行が 2 番目に似た行をこれだけ上回っていなければ決めない
  const minimumSimilarityMargin = 0.1

  // (5) (4) でも決まらなければ、ファイルの今の追加行全体から、コメントした行に最も似た行を選ぶ。
  // 下限を超え、2 番目より十分に似ていて、その行から見ても書いたときのかたまりで最も似ているのが
  // コメントした行であるときだけ採る。書いたときのほかの行と一字一句同じ行（残った別の行）は候補にしない
  const mapRowBySimilarity = (file, rows, rowIndex) => {
    if (rows[rowIndex][0] !== '+') return null
    const commented = rows[rowIndex].slice(1)
    const snapshotTexts = new Set(rows.filter((row, i) => i !== rowIndex).map((row) => row.slice(1)))
    const candidates = file.hunks.flatMap((hunk) =>
      (hunk.lines ?? [])
        .filter((line) => line.kind === 'add' && !snapshotTexts.has(line.text))
        .map((line) => ({ hunk, line, score: similarity(commented, line.text) })),
    )
    if (candidates.length === 0) return null
    const sorted = [...candidates].sort((a, b) => b.score - a.score)
    const best = sorted[0]
    if (best.score < minimumSimilarity) return null
    // 差がちょうど 0.1 の境界を浮動小数点の誤差で落とさない
    if (sorted.length > 1 && best.score - sorted[1].score < minimumSimilarityMargin - 1e-9) return null
    const blockTexts = snapshotBlockAdds(rows, rowIndex).map((i) => rows[i].slice(1))
    const scores = blockTexts.map((text) => similarity(text, best.line.text))
    const top = Math.max(...scores)
    if (scores.filter((score) => score === top).length !== 1 || blockTexts[scores.indexOf(top)] !== commented) {
      return null
    }
    return { hunk: best.hunk, newNo: best.line.newNo, text: best.line.text }
  }

  const mapRow = (file, rows, baseNoOfRow, rowIndex) =>
    mapRowByBase(file, rows, baseNoOfRow, rowIndex) ??
    mapRowByNeighbor(file, rows, rowIndex) ??
    mapRowBySimilarity(file, rows, rowIndex)

  const placeByBase = (thread, file, snapshot) => {
    const { anchor, anchored } = thread
    if (anchor.side !== 'new' || !snapshot.fullHunk) return null
    const baseLines = baseFiles.get(anchor.path)
    if (!baseLines) return null
    const rows = snapshot.rows
    const baseNoOfRow = locateSnapshotInBase(baseLines, rows)
    if (!baseNoOfRow) return null
    const newRows = []
    for (let i = anchored.start; i <= anchored.end; i++) {
      if (rows[i][0] !== '-') newRows.push(i)
    }
    if (newRows.length === 0) return null
    const rangeRows = anchor.endLine === undefined ? newRows.slice(0, 1) : newRows
    const first = mapRow(file, rows, baseNoOfRow, rangeRows[0])
    if (!first) return null
    let last = first
    if (rangeRows.length > 1) {
      last = mapRow(file, rows, baseNoOfRow, rangeRows.at(-1))
      if (!last || last.hunk !== first.hunk || last.newNo < first.newNo) return null
    }
    // 範囲のすべての行を比べ、1 行でも違えば書き換えを推定したことにする
    const original = rangeRows.map((i) => rows[i].slice(1)).join('\n')
    const current = first.hunk.lines
      .filter((line) => line.kind !== 'del' && line.newNo >= first.newNo && line.newNo <= last.newNo)
      .map((line) => line.text)
      .join('\n')
    return {
      anchor: withLines(anchor, first.hunk.id, first.newNo, last.newNo),
      rewritten: original !== current,
      original,
    }
  }

  const sameAnchor = (a, b) =>
    a.hunkId === b.hunkId && a.line === b.line && a.endLine === b.endLine

  // スレッド 1 件の表示位置。skip は diffo の既定のまま描く
  const locateThread = (thread, filesByPath) => {
    const anchor = thread?.anchor
    if (!anchor || anchor.kind !== 'hunk' || anchor.commit !== undefined || thread.github) {
      return { kind: 'skip' }
    }
    if (anchor.side !== 'old' && anchor.side !== 'new') return { kind: 'skip' }
    const file = filesByPath.get(anchor.path)
    if (!file || !Array.isArray(file.hunks)) return { kind: 'skip' }
    const snapshot = readSnapshot(thread)
    if (!snapshot) return { kind: 'skip' }
    const placed = placeInSameHunk(thread, file, snapshot) ?? searchInFile(thread, file, snapshot)
    if (placed) return { kind: 'placed', anchor: placed }
    const byBase = placeByBase(thread, file, snapshot)
    if (byBase) {
      return byBase.rewritten
        ? { kind: 'rewritten', anchor: byBase.anchor, original: byBase.original }
        : { kind: 'placed', anchor: byBase.anchor }
    }
    return { kind: 'unplaced', original: snapshot.target.join('\n') }
  }

  // the commented change の欄に出す行と、コメントした範囲（枠を付ける行）。
  // codeContext（hunk 全体）があればそれを、Resolved で無ければ anchored.text（範囲の先頭 10 diff 行）を出す
  const contextOf = (thread) => {
    const { anchored } = thread
    if (typeof thread.codeContext === 'string' && thread.codeContext !== '') {
      const rows = thread.codeContext.split('\n')
      return { rows, start: anchored.start, end: Math.min(anchored.end, rows.length - 1) }
    }
    if (typeof anchored?.text === 'string' && anchored.text !== '') {
      const rows = anchored.text.split('\n')
      return { rows, start: 0, end: rows.length - 1 }
    }
    return null
  }

  const lineSpan = (anchor) => ({ line: anchor.line, end: anchor.endLine })

  const placeThreads = (files, threads, partition) => {
    const fallback = () => {
      unplacedThreadIds = new Set()
      rewrittenThreads = new Map()
      relocationNotes = new Map()
      contextTargets = new Map()
      return partition(files, threads)
    }
    if (typeof partition !== 'function') return null
    if (!Array.isArray(files) || !Array.isArray(threads)) return fallback()
    try {
      const filesByPath = new Map(files.map((file) => [file.path, file]))
      const placedThreads = []
      const unplaced = []
      const rewritten = new Map()
      const notes = new Map()
      const contexts = new Map()
      for (const thread of threads) {
        let located
        try {
          located = locateThread(thread, filesByPath)
        } catch (error) {
          // 1 件の失敗で、ほかのスレッドの位置まで既定に戻さない。このスレッドだけ diffo の既定のまま描く
          console.warn('diffo-ui: スレッドの表示位置を探し直せなかったため、diffo の既定の位置に描く', error)
          located = { kind: 'skip' }
        }
        const from = lineSpan(thread.anchor)
        if (located.kind === 'placed') {
          placedThreads.push(
            sameAnchor(located.anchor, thread.anchor) ? thread : { ...thread, anchor: located.anchor },
          )
          const to = lineSpan(located.anchor)
          // 行番号が変わったときだけ、行番号のずれとして知らせる（hunkId だけの違いは知らせない）
          if (to.line !== from.line || to.end !== from.end) {
            notes.set(thread.id, { kind: 'relocated', from: from.line, fromEnd: from.end, to: to.line, toEnd: to.end })
          }
        } else if (located.kind === 'rewritten') {
          placedThreads.push({ ...thread, anchor: located.anchor })
          rewritten.set(thread.id, located.original)
          const to = lineSpan(located.anchor)
          // 推定したときは、行番号が変わらなくても知らせる
          notes.set(thread.id, {
            kind: 'guessed',
            from: from.line,
            fromEnd: from.end,
            to: to.line,
            toEnd: to.end,
            original: located.original,
          })
          const context = contextOf(thread)
          if (context) contexts.set(thread.id, { ...context, inject: true })
        } else if (located.kind === 'unplaced') {
          // diffo はファイル単位の一覧のスレッドに codeContext を the commented change の欄として出す。
          // hunk 全体を残し、Resolved で codeContext が無いときだけ anchored.text を出す
          const context = contextOf(thread)
          unplaced.push(
            context && thread.codeContext !== context.rows.join('\n')
              ? { ...thread, codeContext: context.rows.join('\n') }
              : thread,
          )
          notes.set(thread.id, { kind: 'outdated', from: from.line, fromEnd: from.end, original: located.original })
          if (context) contexts.set(thread.id, { ...context, inject: false })
        } else {
          placedThreads.push(thread)
        }
      }
      const result = partition(files, placedThreads)
      for (const thread of unplaced) {
        const list = result.byFile.get(thread.anchor.path)
        if (list) list.push(thread)
        else result.byFile.set(thread.anchor.path, [thread])
      }
      unplacedThreadIds = new Set(unplaced.map((thread) => thread.id))
      rewrittenThreads = rewritten
      relocationNotes = notes
      contextTargets = contexts
      return result
    } catch (error) {
      console.warn('diffo-ui: スレッドの表示位置を探し直せなかったため、diffo の既定の位置に描く', error)
      return fallback()
    }
  }

  globalThis.__diffoPlaceThreads = placeThreads
  // 直前の placeThreads で、見つからない（unplaced）と書き換えを推定した（rewritten）スレッド（テストと検証で読む）
  globalThis.__diffoPlacementState = () => ({
    unplaced: [...unplacedThreadIds],
    rewritten: Object.fromEntries(rewrittenThreads),
  })
  // 直前の placeThreads で、スレッドを移したと知らせるもの（バッジの種類と行番号。テストと検証で読む）
  globalThis.__diffoRelocationNotes = () =>
    Object.fromEntries(
      [...relocationNotes].map(([id, note]) => [id, { ...note, label: badgeLabels[note.kind], tip: relocationTip(note) }]),
    )
  // base のファイルを差し替える（テストと検証で使う。path → 本文の文字列か null）
  globalThis.__diffoSetBaseFiles = (entries) => {
    baseFiles = new Map(
      Object.entries(entries).map(([path, text]) => [path, typeof text === 'string' ? toBaseLines(text) : null]),
    )
  }

  // diffo のクライアントの /api/review と /api/changeset の取得に割り込み、応答を渡す前に、
  // 行コメントのあるファイルの base を取っておく。React はその応答を受けてから描くので、
  // placeThreads は取っておいた base を同期的に使える。diffo-ui.js は bundle より先に読み込む（diffo-patch）
  const installBaseFetch = () => {
    const original = globalThis.fetch
    if (typeof original !== 'function' || original.__diffoBaseFetch) return
    let threadPaths = new Set()
    let basePathOf = new Map()
    const fetchBase = async (path) => {
      try {
        const response = await original(
          `/api/file?path=${encodeURIComponent(basePathOf.get(path) ?? path)}&side=base`,
        )
        return response.ok ? toBaseLines(await response.text()) : null
      } catch {
        return null
      }
    }
    // 取得の世代。changeset の更新（base が変わりうる）で進める。取得の途中で世代が進んだら、
    // その取得の結果は古い base かもしれないので保存せず、取り直す
    let generation = 0
    const generationOf = new Map()
    // replace なら取り直す。そうでなければ、無いファイルと取れなかったファイルだけを取る。
    // 保存できたら true、途中で世代が進んで保存しなかったら false
    const fill = async (replace) => {
      const mine = replace ? ++generation : generation
      const paths = [...threadPaths].filter((path) => replace || !baseFiles.get(path))
      const results = await Promise.all(paths.map(async (path) => [path, await fetchBase(path)]))
      if (mine !== generation) return false
      for (const [path, lines] of results) {
        // 取れなかった結果では、同じ世代で取れた base を消さない
        if (lines === null && baseFiles.get(path) && generationOf.get(path) === mine) continue
        generationOf.set(path, mine)
        baseFiles.set(path, lines)
      }
      return true
    }
    const fillUntilCurrent = async (replace) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (await fill(replace && attempt === 0)) return
      }
    }
    const wrapped = async (input, init) => {
      const response = await original(input, attachmentRequestInit(input, init))
      try {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href)
        if (response.ok && url.origin === location.origin && url.search === '') {
          if (url.pathname === '/api/review') {
            const review = await response.clone().json()
            attachmentReviewThreads = review.threads ?? []
            attachmentThreads.clear()
            for (const thread of review.threads ?? []) attachmentThreads.set(thread.id, thread.messages ?? [])
            // リンク先だけの編集では sanitize 後の HTML が同じになるため、DOM の通知に頼らない。
            if (typeof setTimeout === 'function') setTimeout(mountAttachments, 0)
            threadPaths = new Set(
              (review.threads ?? [])
                .filter((thread) => thread.anchor?.kind === 'hunk')
                .map((thread) => thread.anchor.path),
            )
            await fillUntilCurrent(false)
          } else if (url.pathname === '/api/changeset') {
            const changeset = await response.clone().json()
            basePathOf = new Map(
              (changeset.files ?? [])
                .filter((file) => file.status !== 'added')
                .map((file) => [file.path, file.oldPath ?? file.path]),
            )
            await fillUntilCurrent(true)
          }
        }
      } catch {
        // base を取れなくても diffo の応答はそのまま渡す。base の無いファイルでは base 側の段を使わない
      }
      return response
    }
    wrapped.__diffoBaseFetch = true
    globalThis.fetch = wrapped
  }
  if (typeof location !== 'undefined') installBaseFetch()

  // thread-marks に、スレッドを移したことのバッジを付け外しする。note が無ければ外す。
  // 理由の文は diffo の data-tip に入れ、マウス・キーボードのフォーカス・タップで出す
  const setRelocatedBadge = (marks, note) => {
    const badge = marks.querySelector(`.${relocatedBadgeClass}`)
    if (!note) {
      badge?.remove()
      return
    }
    const label = badgeLabels[note.kind]
    const tip = relocationTip(note)
    const target = badge ?? document.createElement('span')
    if (!badge) {
      target.className = `thread-badge ${relocatedBadgeClass}`
      target.tabIndex = 0
      marks.prepend(target)
    }
    if (target.textContent !== label) target.textContent = label
    if (target.dataset.tip !== tip) target.dataset.tip = tip
    if (target.getAttribute('aria-label') !== `${label}: ${tip}`) target.setAttribute('aria-label', `${label}: ${tip}`)
    if (target.dataset.kind !== note.kind) target.dataset.kind = note.kind
  }

  const ownChild = (thread, selector) =>
    [...thread.querySelectorAll(selector)].find((candidate) => candidate.closest('.thread') === thread)

  // the commented change の欄の 1 行。diffo の ctx-line と同じ形にする
  const contextLine = (row, target) => {
    const span = document.createElement('span')
    span.className = `ctx-line${row[0] === '+' ? ' ctx-add' : row[0] === '-' ? ' ctx-del' : ''}${target ? ` ${contextTargetClass}` : ''}`
    span.textContent = row
    return span
  }

  // 開いた欄を、diffo が描き直しても開いたままにする
  const openContexts = new Set()

  // 行の下に表示したスレッド（書き換えたあと）に、diffo と同じ見た目の the commented change の欄を足す
  const injectContext = (thread, id, context) => {
    const head = ownChild(thread, '.thread-head')
    if (!head) return
    const key = `${context.start}:${context.end}:${context.rows.join('\n')}`
    let wrap = ownChild(thread, `.${contextWrapClass}`)
    if (wrap && wrap.dataset.key !== key) {
      wrap.remove()
      wrap = undefined
    }
    if (!wrap) {
      wrap = document.createElement('div')
      wrap.className = `thread-context-wrap ${contextWrapClass}`
      wrap.dataset.key = key
      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.className = 'thread-context-toggle'
      // diffo の欄と同じ印（#i-chev の svg。閉じているときは chevron-shut で横向き）
      const chevron = document.createElement('span')
      chevron.className = 'chevron'
      const svgNs = 'http://www.w3.org/2000/svg'
      const icon = document.createElementNS(svgNs, 'svg')
      icon.setAttribute('class', 'icon')
      icon.setAttribute('width', '13')
      icon.setAttribute('height', '13')
      icon.setAttribute('focusable', 'false')
      icon.setAttribute('aria-hidden', 'true')
      const use = document.createElementNS(svgNs, 'use')
      use.setAttribute('href', '#i-chev')
      icon.append(use)
      chevron.append(icon)
      const count = document.createElement('span')
      count.className = 'thread-context-n'
      count.textContent = `${context.rows.length} ${context.rows.length === 1 ? 'line' : 'lines'}`
      toggle.append(chevron, 'the commented change', count)
      const pre = document.createElement('pre')
      pre.className = 'thread-context'
      context.rows.forEach((row, index) =>
        pre.append(contextLine(row, index >= context.start && index <= context.end)),
      )
      const setOpen = (open) => {
        toggle.setAttribute('aria-expanded', String(open))
        chevron.classList.toggle('chevron-shut', !open)
        pre.hidden = !open
        if (open) openContexts.add(id)
        else openContexts.delete(id)
      }
      toggle.addEventListener('click', () => setOpen(pre.hidden))
      wrap.append(toggle, pre)
      setOpen(openContexts.has(id))
    }
    if (head.nextElementSibling !== wrap) head.insertAdjacentElement('afterend', wrap)
  }

  // diffo が描いた the commented change の欄で、コメントした範囲の行に枠を付ける
  const frameContext = (thread, context) => {
    const pre = ownChild(thread, '.thread-context')
    if (!pre) return
    const lines = pre.querySelectorAll('.ctx-line')
    if (lines.length !== context.rows.length) return
    lines.forEach((line, index) => {
      const target = index >= context.start && index <= context.end
      if (line.classList.contains(contextTargetClass) !== target) line.classList.toggle(contextTargetClass, target)
    })
  }

  const markPlacedThreads = () => {
    for (const thread of document.querySelectorAll('.thread[data-thread-id]')) {
      const id = thread.dataset.threadId
      const unplaced = unplacedThreadIds.has(id)
      const rewritten = rewrittenThreads.has(id)
      if (thread.classList.contains(unplacedClass) !== unplaced) {
        thread.classList.toggle(unplacedClass, unplaced)
      }
      if (thread.classList.contains(rewrittenClass) !== rewritten) {
        thread.classList.toggle(rewrittenClass, rewritten)
      }
      const marks = ownChild(thread, '.thread-marks')
      if (marks) setRelocatedBadge(marks, relocationNotes.get(id))
      const context = contextTargets.get(id)
      // スレッドを畳んでいる間は、diffo が自分の欄を外すのと同じく、足した欄も外す（開いた状態は openContexts に残る）。
      // diffo は畳んでもクラスを変えず、開閉ボタンの aria-expanded を false にして中身を thread-shut-peek に替える
      const shut =
        ownChild(thread, '.thread-head .thread-shut')?.getAttribute('aria-expanded') === 'false' ||
        Boolean(ownChild(thread, '.thread-shut-peek'))
      if (context?.inject && !shut) injectContext(thread, id, context)
      else ownChild(thread, `.${contextWrapClass}`)?.remove()
      if (context && !context.inject) frameContext(thread, context)
    }
  }

  const readDrafts = () => {
    try {
      return JSON.parse(sessionStorage.getItem(draftStorageKey) ?? '{}')
    } catch {
      return {}
    }
  }

  const writeDrafts = (drafts) => {
    try {
      if (Object.keys(drafts).length === 0) sessionStorage.removeItem(draftStorageKey)
      else sessionStorage.setItem(draftStorageKey, JSON.stringify(drafts))
    } catch {
      // Draft preservation is best-effort when storage is unavailable.
    }
  }

  const updateDraft = (key, update) => {
    const drafts = readDrafts()
    if (update === null) delete drafts[key]
    else drafts[key] = { ...drafts[key], ...update }
    writeDrafts(drafts)
  }

  const describeComposer = (textarea) => {
    if (!(textarea instanceof HTMLTextAreaElement)) return null
    if (!textarea.matches('textarea.thread-input')) return null

    const thread = textarea.closest('.thread[data-thread-id]')
    if (thread && !textarea.classList.contains('cbox-input')) {
      return {
        kind: 'reply',
        key: `reply:${thread.dataset.threadId}`,
        scope: thread,
      }
    }

    const composer = textarea.closest('.thread-composer')
    const hunk = textarea.closest('.hunk[data-hunk-id]')
    if (composer && hunk && textarea.classList.contains('cbox-input')) {
      return {
        kind: 'comment',
        key: `comment:${hunk.dataset.hunkId}`,
        scope: hunk,
      }
    }

    return null
  }

  const setTextareaValue = (textarea, value, restoring = true) => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set
    if (setter) setter.call(textarea, value)
    else textarea.value = value
    if (restoring) restoringInputs.add(textarea)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const attachmentEditors = new WeakMap()
  let attachmentLightbox
  const openAttachmentLightbox = (link) => {
    if (!attachmentLightbox) {
      const overlay = document.createElement('div')
      overlay.className = 'diffo-attachment-lightbox'
      overlay.hidden = true
      overlay.setAttribute('role', 'dialog')
      overlay.setAttribute('aria-modal', 'true')
      overlay.setAttribute('aria-label', '添付画像のプレビュー')
      const image = document.createElement('img')
      const close = document.createElement('button')
      close.type = 'button'
      close.className = 'diffo-attachment-lightbox-close'
      close.textContent = '×'
      close.setAttribute('aria-label', '画像のプレビューを閉じる')
      overlay.append(image, close)
      const state = { overlay, image, close, previousFocus: null, overflow: '' }
      const dismiss = () => {
        if (overlay.hidden) return
        overlay.hidden = true
        document.body.style.overflow = state.overflow
        if (state.previousFocus?.isConnected) state.previousFocus.focus()
      }
      close.addEventListener('click', dismiss)
      overlay.addEventListener('click', (event) => { if (event.target === overlay) dismiss() })
      document.addEventListener('keydown', (event) => {
        if (overlay.hidden) return
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          event.diffoAttachmentHandled = true
          dismiss()
        } else if (event.key === 'Tab') {
          event.preventDefault()
          close.focus()
        }
      }, true)
      attachmentLightbox = state
    }
    const state = attachmentLightbox
    // React の管理する root の外へ置き、以後の描き直しから独立させる。
    if (state.overlay.parentElement !== document.body) document.body.append(state.overlay)
    if (state.overlay.hidden) {
      state.previousFocus = document.activeElement
      state.overflow = document.body.style.overflow
    }
    state.image.src = link.url
    state.image.alt = link.name
    state.overlay.hidden = false
    document.body.style.overflow = 'hidden'
    state.close.focus()
  }

  const attachmentListButtonClass = 'diffo-attachment-list-button'
  let attachmentList
  const attachmentLocation = (anchor) => {
    if (anchor?.kind === 'changeset') return 'the whole changeset'
    if (anchor?.kind === 'file') return anchor.path
    if (anchor?.kind === 'hunk') {
      return `${anchor.path}:${lineRange(anchor.line, anchor.endLine)}${anchor.side === 'old' ? ' (old side)' : ''}`
    }
    if (anchor?.kind === 'layer') return `layer “${anchor.title}”`
    if (anchor?.kind === 'commit') return `commit ${anchor.sha?.slice(0, 7)} “${anchor.subject}”`
    return '場所不明'
  }
  const listAttachmentImages = () => {
    const images = new Map()
    for (const thread of attachmentReviewThreads) {
      for (const message of thread.messages ?? []) {
        for (const link of attachmentLinks(message.text ?? '')) {
          if (link.image && !images.has(link.path)) {
            images.set(link.path, { ...link, threadId: thread.id, place: `${postedAttachmentLabel(link)} · ${attachmentLocation(thread.anchor)}` })
          }
        }
      }
    }
    for (const [token, entry] of attachmentTokens) {
      if (!isAttachmentImage(entry.path) || images.has(entry.path)) continue
      images.set(entry.path, { ...entry, url: `/api/plugin/attachments/${attachmentName(entry.path)}`,
        place: `${token.slice(1, -1)} · 送る前` })
    }
    return [...images.values()]
  }
  const ensureAttachmentList = () => {
    if (attachmentList) return attachmentList
    const overlay = document.createElement('div')
    overlay.className = 'diffo-attachment-list'
    overlay.hidden = true
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-modal', 'true')
    overlay.setAttribute('aria-label', '添付の画像の一覧')
    const panel = document.createElement('div')
    panel.className = 'diffo-attachment-list-panel'
    const title = document.createElement('h2')
    title.textContent = '添付の画像の一覧'
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'diffo-attachment-lightbox-close'
    close.textContent = '×'
    close.setAttribute('aria-label', '添付の画像の一覧を閉じる')
    const status = document.createElement('p')
    status.setAttribute('role', 'status')
    const gallery = document.createElement('div')
    gallery.className = 'diffo-attachment-list-grid'
    panel.append(title, close, status, gallery)
    overlay.append(panel)
    const state = { overlay, close, status, gallery, opener: null, overflow: '', request: 0, navigation: 0 }
    state.dismiss = () => {
      if (overlay.hidden) return
      overlay.hidden = true
      state.navigation++
      document.body.style.overflow = state.overflow
      const opener = state.opener?.isConnected ? state.opener : document.querySelector(`.${attachmentListButtonClass}`)
      opener?.focus()
    }
    close.addEventListener('click', state.dismiss)
    overlay.addEventListener('click', (event) => { if (event.target === overlay) state.dismiss() })
    document.addEventListener('keydown', (event) => {
      if (overlay.hidden || (attachmentLightbox && !attachmentLightbox.overlay.hidden) || event.diffoAttachmentHandled) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        state.dismiss()
      } else if (event.key === 'Tab') {
        const controls = [close, ...gallery.querySelectorAll('button')]
        const index = controls.indexOf(document.activeElement)
        event.preventDefault()
        controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length].focus()
      }
    }, true)
    document.body.append(overlay)
    attachmentList = state
    return state
  }
  const jumpToAttachmentThread = (state, threadId) => {
    const findThread = () => [...document.querySelectorAll('.thread[data-thread-id]')]
      .find((thread) => thread.dataset.threadId === threadId)
    const finish = (thread) => {
      state.dismiss()
      thread.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
    const thread = findThread()
    if (thread) return finish(thread)
    // Diffo 0.30.0 の Threads / Jump to は React 内の callback でファイルを開く。
    // 公開された hash やストアは無い。既存の Threads 行があれば、その移動ボタンだけを押す。
    const row = [...document.querySelectorAll('.crow[data-thread]')]
      .find((candidate) => candidate.dataset.thread === threadId)
    const pick = row?.querySelector('button.crow-pick')
    const failed = () => { state.status.textContent = 'スレッドへ移れませんでした。Threads または Jump to から対象のスレッドを開いてください。' }
    if (!pick || pick.disabled) return failed()
    const navigation = ++state.navigation
    pick.click()
    const retry = (remaining) => {
      if (state.overlay.hidden || navigation !== state.navigation) return
      const target = findThread()
      if (target) finish(target)
      else if (remaining > 0) setTimeout(() => retry(remaining - 1), 50)
      else failed()
    }
    retry(30)
  }
  const paintAttachmentList = (state) => {
    const images = listAttachmentImages()
    state.status.textContent = images.length ? '' : '添付の画像はまだありません'
    const key = JSON.stringify(images)
    if (state.gallery.dataset.key === key) return
    state.gallery.dataset.key = key
    state.gallery.replaceChildren()
    for (const link of images) {
      const card = document.createElement('div')
      card.className = 'diffo-attachment-list-card'
      const preview = document.createElement('button')
      preview.type = 'button'
      preview.className = 'diffo-attachment-list-preview'
      preview.title = link.name
      preview.setAttribute('aria-label', `画像「${link.name}」を大きく表示`)
      const image = document.createElement('img')
      image.src = link.url
      image.alt = link.name
      image.loading = 'lazy'
      preview.append(image)
      preview.addEventListener('click', () => openAttachmentLightbox(link))
      const place = document.createElement('p')
      place.textContent = link.place
      card.append(preview, place)
      if (link.threadId !== undefined) {
        const jump = document.createElement('button')
        jump.type = 'button'
        jump.className = 'btn btn-ghost'
        jump.textContent = 'スレッドへ移る'
        jump.addEventListener('click', () => jumpToAttachmentThread(state, link.threadId))
        card.append(jump)
      }
      state.gallery.append(card)
    }
  }
  const openAttachmentList = async (opener) => {
    const state = ensureAttachmentList()
    if (state.overlay.hidden) state.overflow = document.body.style.overflow
    state.opener = opener
    state.overlay.hidden = false
    document.body.style.overflow = 'hidden'
    paintAttachmentList(state)
    state.close.focus()
    // 開くたびに読み直す。fetch wrapper が元本文と anchor の両方を保持する。
    const request = ++state.request
    try {
      const response = await fetch('/api/review')
      if (!response.ok) throw new Error('review unavailable')
      if (!state.overlay.hidden && request === state.request) paintAttachmentList(state)
    } catch {
      if (!state.overlay.hidden && request === state.request) {
        state.status.textContent = 'コメントの最新情報を取得できませんでした。'
      }
    }
  }
  const mountAttachmentListButton = () => {
    const header = document.querySelector('header.top')
    if (!header) return
    const finish = [...header.querySelectorAll('button.btn-primary')]
      .find((button) => button.textContent.trim() === 'Finish review')
    if (!finish) return
    const buttons = [...header.querySelectorAll(`.${attachmentListButtonClass}`)]
    let button = buttons.shift()
    for (const duplicate of buttons) duplicate.remove()
    if (!button) {
      button = document.createElement('button')
      button.type = 'button'
      button.className = `btn btn-ghost btn-icon ${attachmentListButtonClass}`
      button.setAttribute('aria-label', '添付の画像の一覧')
      button.title = '添付の画像の一覧'
      button.innerHTML = '<svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/></svg>'
      button.addEventListener('click', () => openAttachmentList(button))
    }
    if (finish.previousElementSibling !== button) finish.insertAdjacentElement('beforebegin', button)
  }
  const paintAttachments = (gallery, links, remove) => {
    const key = JSON.stringify(links)
    if (gallery.dataset.key === key) return
    gallery.dataset.key = key
    gallery.replaceChildren()
    for (const link of links) {
      const card = document.createElement('div')
      card.className = 'diffo-attachment-card'
      const preview = document.createElement('a')
      preview.href = link.url
      preview.rel = 'noopener noreferrer'
      preview.title = link.name
      if (link.image) {
        preview.addEventListener('click', (event) => {
          event.preventDefault()
          openAttachmentLightbox(link)
        })
        const image = document.createElement('img')
        image.src = link.url
        image.alt = link.name
        image.loading = 'lazy'
        preview.append(image)
      } else {
        preview.target = '_blank'
        preview.textContent = link.name
      }
      // 添付のラベルをカードの左上に出す。ラベルが無ければファイル名を出す。
      const label = document.createElement('span')
      label.className = 'diffo-attachment-label'
      label.textContent = link.token ?? link.name
      label.title = link.name
      card.append(preview, label)
      if (remove) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'diffo-attachment-remove'
        button.textContent = '×'
        button.setAttribute('aria-label', `添付「${link.name}」を本文から削除`)
        button.addEventListener('click', () => remove(link))
        card.append(button)
      }
      gallery.append(card)
    }
  }

  // 添付の表示を置く位置。入力欄の親が横並び（flex の row）なら、入力欄の隣に置くと横幅を取り合って
  // 入力欄が潰れる（返信欄は入力欄とボタンを横に並べる）。横並びでない親に出るまでたどり、その直下に置く
  const isFlexRow = (element) => {
    const style = getComputedStyle(element)
    return (style.display === 'flex' || style.display === 'inline-flex') && !style.flexDirection.startsWith('column')
  }
  const attachmentAnchor = (textarea) => {
    let anchor = textarea
    while (anchor.parentElement && anchor.parentElement !== document.body && isFlexRow(anchor.parentElement)) {
      anchor = anchor.parentElement
    }
    return anchor
  }

  const mountAttachmentEditor = (textarea) => {
    let state = attachmentEditors.get(textarea)
    const firstMount = !state
    if (!state) {
      const wrap = document.createElement('div')
      wrap.className = 'diffo-attachment-editor'
      wrap.diffoTextarea = textarea
      const status = document.createElement('div')
      status.className = 'diffo-attachment-status'
      status.setAttribute('role', 'status')
      const gallery = document.createElement('div')
      gallery.className = 'diffo-attachment-gallery'
      wrap.append(status, gallery)
      state = { wrap, status, gallery, pending: 0, errors: [], queue: Promise.resolve() }
      attachmentEditors.set(textarea, state)
      const refresh = () => paintAttachments(gallery, editorAttachments(textarea.value), (link) => {
        setTextareaValue(textarea, removeAttachment(textarea.value, link), false)
      })
      textarea.addEventListener('input', refresh)
      const showStatus = () => {
        const text = [state.pending ? `ファイルを送信中（${state.pending} 件）` : '', ...state.errors].filter(Boolean).join(' / ')
        if (status.textContent !== text) status.textContent = text
      }
      const upload = (event) => {
        const transfer = event.type === 'paste' ? event.clipboardData : event.dataTransfer
        if (event.type === 'paste' && transfer?.getData('text/plain')) return
        const files = [...(transfer?.files ?? [])]
        if (files.length === 0) return
        event.preventDefault()
        const selection = { value: textarea.value, start: textarea.selectionStart, end: textarea.selectionEnd }
        state.pending += files.length
        state.errors = []
        showStatus()
        state.queue = state.queue.then(async () => {
          for (const file of files) {
            try {
              if (file.size > 20 * 1024 * 1024) throw new Error('ファイルが 20 MiB を超えています')
              const response = await fetch('/api/plugin/attachments', {
                method: 'POST',
                headers: { 'x-diffo-filename': encodeURIComponent(file.name), 'content-type': file.type || 'application/octet-stream' },
                body: file,
              })
              if (!response.ok) throw new Error(`HTTP ${response.status}。添付 API の適用後は diffo を起動し直してください`)
              const saved = await response.json()
              if (!attachmentName(saved.path)) throw new Error('サーバーが返した添付パスを読み取れません')
              // 待機中に利用者が編集した場合は、現在のカーソル位置を使う。
              const unchanged = textarea.value === selection.value
              const start = unchanged ? selection.start : textarea.selectionStart
              const end = unchanged ? selection.end : textarea.selectionEnd
              const token = registerAttachment({ name: file.name, path: saved.path })
              const insertion = `${start > 0 && !/\s/.test(textarea.value[start - 1]) ? ' ' : ''}${token} `
              setTextareaValue(textarea, textarea.value.slice(0, start) + insertion + textarea.value.slice(end), false)
              const cursor = start + insertion.length
              textarea.setSelectionRange(cursor, cursor)
              Object.assign(selection, { value: textarea.value, start: cursor, end: cursor })
            } catch (error) {
              state.errors.push(`「${file.name}」の送信に失敗しました: ${error.message}`)
            } finally {
              state.pending--
              showStatus()
            }
          }
        })
      }
      textarea.addEventListener('drop', upload)
      textarea.addEventListener('paste', upload)
      textarea.addEventListener('dragover', (event) => {
        if ([...(event.dataTransfer?.types ?? [])].includes('Files')) event.preventDefault()
      })
    }
    // 編集を開いたときだけ、保存済みの絶対パスを短いラベルへ戻す。
    if (firstMount && textarea.classList.contains('cmt-edit-input')) {
      const text = tokenizeAttachmentLinks(textarea.value)
      if (text !== textarea.value) setTextareaValue(textarea, text, false)
    }
    const anchor = attachmentAnchor(textarea)
    if (anchor.nextElementSibling !== state.wrap) anchor.insertAdjacentElement('afterend', state.wrap)
    paintAttachments(state.gallery, editorAttachments(textarea.value), (link) => {
      setTextareaValue(textarea, removeAttachment(textarea.value, link), false)
    })
    // 添付も送信中の表示も無いときは隠す（空の要素で入力欄の周りの余白を変えない）
    const empty = state.gallery.children.length === 0 && state.status.textContent === ''
    if (state.wrap.hidden !== empty) state.wrap.hidden = empty
  }

  const mountCommentAttachments = (body) => {
    const thread = body.closest('.thread[data-thread-id]')
    const message = body.closest('.cmt')
    const messages = thread ? [...thread.querySelectorAll('.cmt:not(.thread-message-pending)')]
      .filter((item) => item.closest('.thread') === thread) : []
    const raw = attachmentThreads.get(thread?.dataset.threadId)?.[messages.indexOf(message)]?.text
    // Diffo 0.28.0 は a 要素を残すが、絶対パスの href を sanitize で消す。
    // /api/review の元本文と、同じ順序のコメントの a 要素を照合する。
    const links = typeof raw === 'string' ? attachmentLinks(raw) : attachmentLinks(body.textContent ?? '')
    const anchors = [...body.querySelectorAll('a')]
    const remaining = [...links]
    for (const anchor of anchors) {
      const href = anchor.getAttribute('href') ?? ''
      const savedName = attachmentName(href)
      const index = remaining.findIndex((item) => savedName === item.savedName ||
        ((!href || href.startsWith('/api/plugin/attachments/')) && anchor.textContent === item.name))
      if (index < 0) continue
      const [link] = remaining.splice(index, 1)
      if (anchor.getAttribute('href') !== link.url) anchor.setAttribute('href', link.url)
      if (anchor.getAttribute('target') !== '_blank') anchor.setAttribute('target', '_blank')
      if (anchor.getAttribute('rel') !== 'noopener noreferrer') anchor.setAttribute('rel', 'noopener noreferrer')
    }
    let gallery = body.nextElementSibling
    if (!gallery?.classList.contains('diffo-comment-attachments')) gallery = null
    if (links.length === 0) {
      gallery?.remove()
      return
    }
    if (!gallery) {
      gallery = document.createElement('div')
      gallery.className = 'diffo-attachment-gallery diffo-comment-attachments'
      body.insertAdjacentElement('afterend', gallery)
    }
    paintAttachments(gallery, links.map((link) => ({ ...link, token: postedAttachmentLabel(link) })))
  }

  const mountAttachments = () => {
    // React が入力欄だけを外したときに、隣へ足した表示も外す。
    for (const wrap of document.querySelectorAll('.diffo-attachment-editor')) {
      if (!wrap.diffoTextarea?.isConnected) wrap.remove()
    }
    for (const gallery of document.querySelectorAll('.diffo-comment-attachments')) {
      if (!gallery.previousElementSibling?.matches('.cmt-body')) gallery.remove()
    }
    document.querySelectorAll(attachmentSelector).forEach(mountAttachmentEditor)
    document.querySelectorAll('.cmt-body').forEach(mountCommentAttachments)
  }

  const appendLgtmMessage = (note) => {
    const trimmed = note.trim()
    if (trimmed.includes(lgtmMessage)) return trimmed
    return trimmed === '' ? lgtmMessage : `${trimmed}\n\n${lgtmMessage}`
  }

  const buttonLabel = (button) =>
    [...button.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent)
      .join('')
      .trim()

  const rememberDraft = (event) => {
    if (restoringInputs.delete(event.target)) return
    const composer = describeComposer(event.target)
    if (!composer) return
    const text = event.target.value
    updateDraft(
      composer.key,
      text === '' ? null : { kind: composer.kind, text, submitted: false },
    )
  }

  const markDraftSubmitted = (textarea) => {
    const composer = describeComposer(textarea)
    if (!composer || textarea.value.trim() === '') return
    updateDraft(composer.key, {
      kind: composer.kind,
      text: textarea.value,
      submitted: true,
      messageCount: reviewerMessageCount(composer.scope),
    })
  }

  const handleComposerClick = (event) => {
    if (!(event.target instanceof Element)) return
    const button = event.target.closest('button')
    if (!(button instanceof HTMLButtonElement)) return
    const textarea = button.closest('.thread-composer, .thread')?.querySelector('textarea.thread-input')
    if (!(textarea instanceof HTMLTextAreaElement)) return

    const label = buttonLabel(button)
    if (
      button.getAttribute('aria-label') === 'Close' ||
      (button.closest('.thread-composer') && label === 'Close')
    ) {
      const composer = describeComposer(textarea)
      if (composer) updateDraft(composer.key, null)
      return
    }

    if (['Add comment', 'Send to agent', 'Reply', 'Reply & send'].includes(label)) {
      markDraftSubmitted(textarea)
    }
  }

  const handleComposerKeydown = (event) => {
    if (!(event.target instanceof HTMLTextAreaElement)) return
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      markDraftSubmitted(event.target)
    }
  }

  const reviewerMessageCount = (scope) =>
    scope.querySelectorAll('.thread-message-reviewer').length

  const clearSubmittedDrafts = () => {
    const drafts = readDrafts()
    let changed = false

    for (const [key, draft] of Object.entries(drafts)) {
      if (!draft.submitted) continue
      if (draft.kind === 'reply') {
        const threadId = key.slice('reply:'.length)
        const thread = [...document.querySelectorAll('.thread[data-thread-id]')].find(
          (candidate) => candidate.dataset.threadId === threadId,
        )
        if (
          thread &&
          reviewerMessageCount(thread) > (draft.messageCount ?? 0)
        ) {
          delete drafts[key]
          changed = true
        }
      } else if (draft.kind === 'comment') {
        const hunkId = key.slice('comment:'.length)
        const hunk = [...document.querySelectorAll('.hunk[data-hunk-id]')].find(
          (candidate) => candidate.dataset.hunkId === hunkId,
        )
        if (hunk && reviewerMessageCount(hunk) > (draft.messageCount ?? 0)) {
          delete drafts[key]
          changed = true
        }
      }
    }

    if (changed) writeDrafts(drafts)
  }

  const restoreDrafts = () => {
    const drafts = readDrafts()
    const composers = [...document.querySelectorAll('textarea.thread-input')]
      .map((textarea) => ({ textarea, composer: describeComposer(textarea) }))
      .filter(({ textarea, composer }) => composer && textarea.value === '')
    const restored = new Set()

    for (const { textarea, composer } of composers) {
      const draft = drafts[composer.key]
      if (!draft?.text) continue
      setTextareaValue(textarea, draft.text)
      restored.add(composer.key)
    }

    const unmatchedComposers = composers.filter(
      ({ composer }) => composer.kind === 'comment' && !drafts[composer.key],
    )
    const unmatchedDrafts = Object.entries(drafts).filter(
      ([key, draft]) => draft.kind === 'comment' && !restored.has(key),
    )
    if (unmatchedComposers.length === 1 && unmatchedDrafts.length === 1) {
      const [{ textarea, composer }] = unmatchedComposers
      const [[oldKey, draft]] = unmatchedDrafts
      delete drafts[oldKey]
      drafts[composer.key] = draft
      writeDrafts(drafts)
      setTextareaValue(textarea, draft.text)
    }
  }

  const readHidden = () => {
    try {
      return localStorage.getItem(storageKey) !== 'false'
    } catch {
      return true
    }
  }

  let hidden = readHidden()

  const icon = (isHidden) =>
    isHidden
      ? '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 10.7a2 2 0 0 0 2.7 2.7M9.9 4.2A10.9 10.9 0 0 1 12 4c5.5 0 9 5 9 5a15.2 15.2 0 0 1-2.1 2.5M6.6 6.6C4.3 8.1 3 10 3 10s3.5 5 9 5a10.8 10.8 0 0 0 3-.4"/></svg>'
      : '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3.5-5 9-5 9 5 9 5-3.5 5-9 5-9-5-9-5Z"/><circle cx="12" cy="12" r="2.5"/></svg>'

  const updateButton = (button) => {
    const label = hidden ? 'Show resolved threads' : 'Hide resolved threads'
    button.setAttribute('aria-label', label)
    button.setAttribute('aria-pressed', String(hidden))
    button.dataset.tip = label
    button.innerHTML = icon(hidden)
  }

  const setHidden = (next) => {
    hidden = next
    if (hidden) {
      markResolvedOnlyRows()
      clearHiddenResolvedHover()
    }
    document.documentElement.setAttribute(hiddenAttribute, String(hidden))
    try {
      localStorage.setItem(storageKey, String(hidden))
    } catch {
      // The toggle still works for this page when storage is unavailable.
    }
    const button = document.querySelector(`.${toggleClass}`)
    if (button instanceof HTMLButtonElement) updateButton(button)
  }

  const markSettledSections = () => {
    for (const row of document.querySelectorAll('.sec-row')) {
      const heading = row.querySelector('.sec-head')
      if (heading?.textContent?.trim().startsWith('Settled')) {
        const section = row.parentElement
        // Rewriting an unchanged class still notifies the observer below.
        if (section && !section.classList.contains('diffo-settled-section')) {
          section.classList.add('diffo-settled-section')
        }
      }
    }
  }

  const markResolvedOnlyRows = () => {
    for (const row of document.querySelectorAll('.thread-row')) {
      const threads = [...row.querySelectorAll('.thread')]
      const resolvedOnly =
        threads.length > 0 &&
        !row.querySelector('.thread-composer') &&
        threads.every((thread) => thread.classList.contains('thread-resolved'))
      if (row.classList.contains('diffo-resolved-only-row') !== resolvedOnly) {
        row.classList.toggle('diffo-resolved-only-row', resolvedOnly)
      }
    }
  }

  const clearHiddenResolvedHover = () => {
    // Clear Diffo's row-hover highlight when its resolved threads become hidden.
    for (const scope of document.querySelectorAll(
      '.thread-row-lit.diffo-resolved-only-row .thread-anchor-scope',
    )) {
      scope.dispatchEvent(
        new MouseEvent('mouseout', {
          bubbles: true,
          relatedTarget: document.body,
        }),
      )
    }
  }

  const mountLgtmButton = () => {
    const modal = document.querySelector('.modal[aria-label="Finish review"]')
    if (!(modal instanceof HTMLElement)) return
    const footer = modal.querySelector('.modal-foot')
    const note = modal.querySelector('textarea.fin-note')
    const finishButton = [...(footer?.querySelectorAll('button') ?? [])].find(
      (button) => buttonLabel(button) === 'Finish & send',
    )
    if (
      !(footer instanceof HTMLElement) ||
      !(note instanceof HTMLTextAreaElement) ||
      !(finishButton instanceof HTMLButtonElement) ||
      footer.querySelector(`.${lgtmButtonClass}`)
    ) {
      return
    }

    const button = document.createElement('button')
    button.type = 'button'
    button.className = `btn ${lgtmButtonClass}`
    button.textContent = 'LGTM'
    button.title = 'send the closing comment, end Diffo, and stop polling'
    button.disabled = finishButton.disabled
    button.addEventListener('click', () => {
      button.disabled = true
      setTextareaValue(note, appendLgtmMessage(note.value))
      setTimeout(() => {
        const currentModal = document.querySelector('.modal[aria-label="Finish review"]')
        const currentFinish = [...(currentModal?.querySelectorAll('.modal-foot button') ?? [])].find(
          (candidate) => buttonLabel(candidate) === 'Finish & send',
        )
        if (currentFinish instanceof HTMLButtonElement && !currentFinish.disabled) {
          currentFinish.click()
        } else {
          button.disabled = false
        }
      }, 0)
    })
    finishButton.insertAdjacentElement('beforebegin', button)
  }

  const mount = () => {
    clearSubmittedDrafts()
    restoreDrafts()
    mountAttachments()
    mountAttachmentListButton()
    markSettledSections()
    markResolvedOnlyRows()
    markPlacedThreads()
    mountLgtmButton()
    if (hidden) clearHiddenResolvedHover()
    document.documentElement.setAttribute(hiddenAttribute, String(hidden))

    const collapse = document.querySelector(
      '.pane-bar button[aria-label="Collapse all files"], .pane-bar button[aria-label="Expand all files"]',
    )
    if (!(collapse instanceof HTMLButtonElement)) return
    if (collapse.parentElement?.querySelector(`.${toggleClass}`)) return

    const button = document.createElement('button')
    button.type = 'button'
    button.className = `pane-icon ${toggleClass}`
    button.addEventListener('click', () => setHidden(!hidden))
    updateButton(button)
    collapse.insertAdjacentElement('afterend', button)
  }

  const start = () => {
    document.addEventListener('input', rememberDraft, true)
    document.addEventListener('click', handleComposerClick, true)
    document.addEventListener('keydown', handleComposerKeydown, true)
    mount()
    new MutationObserver(mount).observe(document.body, {
      attributes: true,
      attributeFilter: ['class'],
      childList: true,
      subtree: true,
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true })
  } else {
    start()
  }
})()
