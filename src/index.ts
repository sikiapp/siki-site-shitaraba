// Siki site plugin for したらば掲示板 (jbbs.shitaraba.net).
//
//   https://jbbs.shitaraba.net/<dir>/<bbs>/                                   → board <dir>.<bbs>
//   https://jbbs.shitaraba.net/bbs/read.cgi/<dir>/<bbs>/<key>/[<n>]           → thread [post n]
//   read_archive.cgi and subject.cgi URLs, and the old hosts jbbs.shitaraba.com and
//   jbbs.livedoor.jp, are read the same way, as the built-in interpreter did.
//
// Every reference uses the host jbbs.shitaraba.net and the board key <dir>.<bbs>, as the
// built-in interpreter did, so its logs (site shitaraba.net) continue.
//
// Reading (EUC-JP): subject.txt (<key>.cgi,<title>(<count>)), bbs/api/setting.cgi, and
// bbs/rawmode.cgi (num<>name<>mail<>date<>body<>title<>id; /<n>- reads from post n on).
// A thread in the past log answers rawmode.cgi with the header "ERROR: STORAGE IN"; it is
// then read from the HTML of read_archive.cgi. Names carry the site's slip, which Siki
// splits (siki.thread.slip).
// Past log: bbs/storage.cgi lists 100 threads a page (UTF-8 HTML).
// Writing: bbs/write.cgi, with every non-ASCII character as a numeric character
// reference, as the built-in interpreter sent it.

import type {
  ArchivePage, BoardInfo, BoardRef, FetchResult, Post, PostContext, PostDraft, PostResult,
  SiteContext, SitePlugin, SiteRef, ThreadDraft, ThreadFetchOptions, ThreadPage, ThreadRef, ThreadRow,
} from '@romtenma/siki-site-plugin-sdk'

export const HOST = 'jbbs.shitaraba.net'
const HOSTS = new Set([HOST, 'jbbs.shitaraba.com', 'jbbs.livedoor.jp'])
const ORIGIN = `https://${HOST}`
const ENCODING = 'euc-jp'
/** The built-in's readonly_num, for boards whose settings give no BBS_THREAD_STOP. */
export const DEFAULT_THREAD_LIMIT = 1001
/** Threads on a page of storage.cgi. */
export const ARCHIVE_PAGE_SIZE = 100

const DIR_RE = /^\w{1,32}$/
const BBS_RE = /^\d{1,10}$/
const KEY_RE = /^\d{9,10}$/

/** The <dir> and <bbs> of a board key <dir>.<bbs>, or undefined. */
export function splitBoard(board: string): [string, string] | undefined {
  const [dir, bbs, ...rest] = board.split('.')
  return !rest.length && DIR_RE.test(dir) && dir.toLowerCase() !== 'bbs' && BBS_RE.test(bbs ?? '') ? [dir, bbs] : undefined
}

const boardOk = (ref: BoardRef | ThreadRef) => ref.host === HOST && !!splitBoard(ref.board)
const threadOk = (ref: ThreadRef) => boardOk(ref) && KEY_RE.test(ref.threadkey)
const path = (board: string) => board.replace('.', '/')

export const boardUrl = (board: string) => `${ORIGIN}/${path(board)}/`
export const threadUrl = (board: string, key: string, res?: number) => `${ORIGIN}/bbs/read.cgi/${path(board)}/${key}/${res ? res : ''}`
export const subjectUrl = (board: string) => `${ORIGIN}/${path(board)}/subject.txt`
export const settingUrl = (board: string) => `${ORIGIN}/bbs/api/setting.cgi/${path(board)}/`
export const rawUrl = (board: string, key: string, from = 1) => `${ORIGIN}/bbs/rawmode.cgi/${path(board)}/${key}${from > 1 ? `/${from}-` : ''}`
export const archiveThreadUrl = (board: string, key: string) => `${ORIGIN}/bbs/read_archive.cgi/${path(board)}/${key}/`
/** page is 0-based, as Siki passes it; the site numbers the pages from 1. */
export const storageUrl = (board: string, page = 0) => `${ORIGIN}/bbs/storage.cgi/${path(board)}/${page > 0 ? page + 1 : ''}`
export const writeUrl = (board: string, key?: string) => `${ORIGIN}/bbs/write.cgi/${path(board)}/${key ? `${key}/` : ''}`

const decodeEntities = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')

/**
 * Plain text of an HTML fragment, on one line. Only ASCII white space is folded: titles
 * keep their full-width spaces, so that Siki finds a new thread in the list by its title.
 */
export const plainText = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/[ \t\r\n\f\v]+/g, ' ').replace(/^ | $/g, '')

const header = (res: FetchResult, name: string) =>
  Object.entries(res.headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1] ?? ''

/** "2026/12/16(水) 06:56:57" in Japan time, as milliseconds. */
export function siteTime(text: string): number | undefined {
  const m = text.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\([^)]*\))?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/)
  if (!m) return
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]) - 9, Number(m[5]), Number(m[6] ?? 0))
  return Number.isFinite(ms) ? ms : undefined
}

/** The KEY=VALUE lines of setting.cgi. */
export function parseSetting(text: string): Record<string, string> {
  const setting: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=')
    if (i > 0) setting[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return setting
}

export function boardInfo(setting: Record<string, string>): BoardInfo {
  const limit = Number(setting.BBS_THREAD_STOP)
  return {
    ...(setting.BBS_TITLE ? { title: plainText(setting.BBS_TITLE) } : {}),
    ...(setting.BBS_NONAME_NAME ? { noname: setting.BBS_NONAME_NAME } : {}),
    threadLimit: Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_THREAD_LIMIT,
  }
}

/** Lines of subject.txt. The site repeats the first thread at the end; it is listed once. */
export function parseSubject(text: string): ThreadRow[] {
  const rows: ThreadRow[] = []
  const seen = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^(\d{9,10})\.cgi,(.*)\((\d+)\)\s*$/)
    if (!m || seen.has(m[1])) continue
    const title = plainText(m[2])
    if (!title) continue
    seen.add(m[1])
    rows.push({ threadkey: m[1], title, resCount: Number(m[3]), createdAt: Number(m[1]) * 1000 })
  }
  return rows
}

export type ParsedThread = { title?: string, posts: Post[] }

/** Posts by number, with the numbers missing from `from` to the last post as deleted posts. */
function fillGaps(byNum: Map<number, Post>, from: number): Post[] {
  const posts: Post[] = []
  if (!byNum.size) return posts
  const last = Math.max(...byNum.keys())
  for (let n = Math.min(from, ...byNum.keys()); n <= last; n++) {
    posts.push(byNum.get(n) ?? { num: n, name: '', body: '', deleted: true })
  }
  return posts
}

/**
 * Lines of rawmode.cgi/<dir>/<bbs>/<key>[/<from>-]. Numbers the site skipped (deleted
 * posts) from `from` up to the last post become deleted posts.
 */
export function parseRaw(text: string, from = 1): ParsedThread {
  const byNum = new Map<number, Post>()
  let title: string | undefined
  for (const line of text.split(/\r?\n/)) {
    const cols = line.split('<>')
    if (cols.length < 5) continue
    const num = Number(cols[0])
    if (!Number.isInteger(num) || num < 1 || byNum.has(num)) continue
    const dateText = cols[3].trim()
    const post: Post = { num, name: cols[1], mail: cols[2], body: cols[4], dateText }
    const postedAt = siteTime(dateText)
    if (postedAt !== undefined) post.postedAt = postedAt
    const id = cols[6]?.trim()
    if (id) post.id = id
    if (num === 1 && cols[5]?.trim()) title = plainText(cols[5])
    byNum.set(num, post)
  }
  return { ...(title ? { title } : {}), posts: fillGaps(byNum, from) }
}

/**
 * A name from read_archive.cgi as a dat name field: `<b>name</b> ◆trip` becomes
 * `name</b> ◆trip<b>`, as rawmode.cgi gives it, so that Siki reads the trip and slip.
 */
export function archiveName(html: string): string {
  const s = html.replace(/<b>\s*<\/b>/gi, '').replace(/[ \t\r\n\f\v]+/g, ' ').replace(/^ | $/g, '')
  const m = s.match(/^<b>([\s\S]*?)<\/b>\s*([\s\S]*)$/i)
  if (!m) return s
  return m[2] ? `${m[1].trim()}</b> ${m[2]}<b>` : m[1].trim()
}

/**
 * The posts of read_archive.cgi. The site serves two layouts: one <dt id="comment_n">
 * and <dd>…</dd> per post, and on older threads `<dt><a name="n">n</a> ：…<dd> body <br><br>`
 * on one line. A post deleted by the board shows ＜削除＞ in place of its date.
 */
export function parseArchiveThread(html: string): ParsedThread {
  // The pages carry adverts whose scripts write markup of their own.
  const page = html.replace(/<script\b[\s\S]*?<\/script>/gi, '')
  const start = page.search(/<dl\b/i)
  const end = start >= 0 ? page.indexOf('</dl>', start) : -1
  const list = start >= 0 ? page.slice(start, end > start ? end : undefined) : ''
  const byNum = new Map<number, Post>()
  for (const block of list.split(/<dt\b/i).slice(1)) {
    const tagEnd = block.indexOf('>')
    const attrs = block.slice(0, tagEnd + 1)
    const rest = block.slice(tagEnd + 1)
    const ddAt = rest.search(/<dd\b[^>]*>/i)
    const dt = (ddAt >= 0 ? rest.slice(0, ddAt) : rest).replace(/<\/dt>\s*$/i, '').trim()
    let dd = ddAt >= 0 ? rest.slice(ddAt).replace(/^<dd\b[^>]*>/i, '') : ''
    const ddEnd = dd.search(/<\/dd>/i)
    if (ddEnd >= 0) dd = dd.slice(0, ddEnd)

    const m = dt.match(/^(?:<a\b[^>]*>)?\s*(\d+)\s*(?:<\/a>)?\s*：([\s\S]*)：([^：]*)$/)
    const num = Number(m?.[1] ?? attrs.match(/comment_(\d+)/)?.[1])
    if (!Number.isInteger(num) || num < 1 || byNum.has(num)) continue
    const date = m?.[3].trim().match(/^(\d{4}\/\d{1,2}\/\d{1,2}(?:\([^)]*\))?\s+\d{1,2}:\d{2}(?::\d{2})?)\s*(?:ID:)?(\S*)/)
    if (!m || !date) {
      byNum.set(num, { num, name: '', body: '', deleted: true })
      continue
    }
    let nameHtml = m[2].trim()
    let mail = ''
    const mailto = nameHtml.match(/^<a\b[^>]*\bhref\s*=\s*["']mailto:([^"']*)["'][^>]*>([\s\S]*?)<\/a>$/i)
    if (mailto) [, mail, nameHtml] = mailto
    // Some posters' names come wrapped in a second <font>.
    for (let font; (font = nameHtml.trim().match(/^<font\b[^>]*>([\s\S]*)<\/font>$/i));) nameHtml = font[1]
    const body = dd
      .replace(/<\/?(?:a|span)\b[^>]*>/gi, '')
      .replace(/\r?\n/g, '')
      .replace(/^\s+/, '')
      .replace(/(?:\s|<br\s*\/?>)+$/i, '')
    const post: Post = { num, name: archiveName(nameHtml), mail, body, dateText: date[1] }
    const postedAt = siteTime(date[1])
    if (postedAt !== undefined) post.postedAt = postedAt
    if (date[2]) post.id = date[2]
    byNum.set(num, post)
  }
  const heading = page.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
    ?? page.match(/<font size=["']?\+1["']? color=["']?#FF0000["']?>([\s\S]*?)<\/font>/i)?.[1]
    ?? page.match(/<title>([\s\S]*?)<\/title>/i)?.[1]
  const title = heading ? plainText(heading) : ''
  return { ...(title ? { title } : {}), posts: fillGaps(byNum, 1) }
}

/** The number of past-log threads storage.cgi reports ("957008個のログがあります"). */
export function archiveTotal(html: string): number | undefined {
  const m = html.match(/([\d,]+)\s*個のログがあります/)
  const n = m ? Number(m[1].replace(/,/g, '')) : NaN
  return Number.isInteger(n) && n >= 0 ? n : undefined
}

/** The last page (0-based) storage.cgi can show: from the total, and the pages it links to. */
export function archiveLastPage(html: string, board: string, page: number): number {
  let last = page
  const total = archiveTotal(html)
  if (total) last = Math.max(last, Math.ceil(total / ARCHIVE_PAGE_SIZE) - 1)
  const re = new RegExp(`/bbs/storage\\.cgi/${path(board)}/(\\d+)`, 'g')
  for (const m of html.matchAll(re)) last = Math.max(last, Number(m[1]) - 1)
  return last
}

/** The board's threads a storage.cgi page links to, in page order. */
export function parseArchiveThreads(html: string, board: string): ThreadRow[] {
  const rows: ThreadRow[] = []
  const seen = new Set<string>()
  const re = /<a\b[^>]*\bhref\s*=\s*["']([^"']*\/bbs\/(?:read|read_archive)\.cgi\/(\w+)\/(\d+)\/(\d{9,10})[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi
  for (const m of html.matchAll(re)) {
    const [, , dir, bbs, threadkey, inner] = m
    if (`${dir}.${bbs}` !== board || seen.has(threadkey)) continue
    const text = plainText(inner)
    const count = text.match(/^(.*?)\s*\((\d+)\)$/)
    const title = count ? count[1] : text
    if (!title) continue
    seen.add(threadkey)
    rows.push({ threadkey, title, resCount: count ? Number(count[2]) : 0, createdAt: Number(threadkey) * 1000 })
  }
  return rows
}

/** Every non-ASCII character as a numeric character reference, as the built-in sent them. */
export const numericReferences = (text: string) => text.replace(/\P{ASCII}/gu, c => `&#${c.codePointAt(0)};`)
/** The built-in sent 〜 and ～ in the message as &#12316; (its make_escaped_query). */
const messageText = (text: string) => numericReferences(text.replace(/[〜～]/g, '&#12316;'))

/** The form write.cgi receives for a reply, in the built-in interpreter's order. */
export function replyForm(ref: ThreadRef, draft: PostDraft): Record<string, string> {
  const [dir, bbs] = splitBoard(ref.board) ?? ['', '']
  return {
    DIR: dir,
    BBS: bbs,
    KEY: ref.threadkey,
    NAME: numericReferences(draft.name),
    MAIL: numericReferences(draft.mail),
    MESSAGE: messageText(draft.message),
  }
}

/** The form write.cgi receives for a new thread. */
export function threadForm(ref: BoardRef, draft: ThreadDraft): Record<string, string> {
  const [dir, bbs] = splitBoard(ref.board) ?? ['', '']
  return {
    DIR: dir,
    BBS: bbs,
    SUBJECT: numericReferences(draft.subject),
    NAME: numericReferences(draft.name),
    MAIL: numericReferences(draft.mail),
    MESSAGE: messageText(draft.message),
  }
}

/** write.cgi's answer as a post result, read as the built-in interpreter read it. */
export function writeResult(res: FetchResult): PostResult & { unknown?: boolean } {
  const html = res.text ?? ''
  if (/<body[^>]*>[\s\S]*?書きこみが終りました。/.test(html)) return { status: 'posted' }
  const error = html.match(/<!--\s*2ch_X:error\s*-->[\s\S]*?<b>[\s\S]*?ERROR!!([\s\S]*?)<\/b>/)
  if (error) return { status: 'error', message: plainText(error[1].replace(/<br\s*\/?>/gi, ' ')) || '書き込めませんでした' }
  return { status: 'error', message: `書き込めたか確かめられませんでした（HTTP ${res.status}）`, unknown: true }
}

async function fetchText(ctx: SiteContext, url: string, encoding = ENCODING): Promise<FetchResult> {
  return ctx.fetch(url, { encoding })
}

async function send(ctx: PostContext, url: string, referer: string, body: Record<string, string>): Promise<PostResult> {
  const res = await ctx.send(url, { method: 'POST', headers: { referer }, body, encoding: ENCODING })
  const { unknown, ...result } = writeResult(res)
  if (unknown) {
    const title = res.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1]
    ctx.log.warn(`write.cgi answered HTTP ${res.status} at ${res.url} (${plainText(title ?? '')})`)
  }
  return result
}

async function getArchivedThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
  const res = await fetchText(ctx, archiveThreadUrl(ref.board, ref.threadkey))
  if (res.status === 404) throw opts.knownCount > 0 ? ctx.errors.gone() : ctx.errors.notFound()
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
  const thread = parseArchiveThread(res.text)
  if (!thread.posts.length) throw opts.knownCount > 0 ? ctx.errors.gone() : ctx.errors.notFound()
  return { ...thread, archived: true }
}

const plugin: SitePlugin = {
  resolveUrl(url: URL): SiteRef | null {
    if (!HOSTS.has(url.hostname.toLowerCase())) return null
    const t = url.pathname.match(/^\/bbs\/(?:read|read_archive)\.cgi\/(\w+)\/(\d+)\/(\d{9,10})(?:\/([^/]*))?/)
    if (t) {
      const [, dir, bbs, threadkey, cmd] = t
      const board = `${dir}.${bbs}`
      if (!splitBoard(board)) return null
      // As the built-in read it: n, n- and n-m point at post n; l50 and the like at none.
      const n = Number(cmd?.match(/^(\d+)(?:-\d*)?$/)?.[1] ?? 0)
      return { type: 'thread', host: HOST, board, threadkey, ...(n >= 1 ? { res: n } : {}) }
    }
    const b = url.pathname.match(/^\/(?:bbs\/subject\.cgi\/)?(\w+)\/(\d+)(?:\/|$)/)
    if (b && splitBoard(`${b[1]}.${b[2]}`)) return { type: 'board', host: HOST, board: `${b[1]}.${b[2]}` }
    return null
  },

  buildUrl(ref: SiteRef): string {
    return ref.type === 'board' ? boardUrl(ref.board) : threadUrl(ref.board, ref.threadkey, ref.res)
  },

  async getBoardInfo(ref: BoardRef, ctx: SiteContext): Promise<BoardInfo> {
    if (!boardOk(ref)) throw ctx.errors.notFound()
    const res = await fetchText(ctx, settingUrl(ref.board))
    if (res.status === 404) throw ctx.errors.notFound()
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    return boardInfo(parseSetting(res.text))
  },

  async getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]> {
    if (!boardOk(ref)) throw ctx.errors.notFound()
    const res = await fetchText(ctx, subjectUrl(ref.board))
    if (res.status === 404) throw ctx.errors.notFound()
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    return parseSubject(res.text)
  },

  async getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
    if (!threadOk(ref)) throw ctx.errors.notFound()
    const from = !opts.retry && opts.knownCount > 0 ? opts.knownCount + 1 : 1
    const res = await fetchText(ctx, rawUrl(ref.board, ref.threadkey, from))
    const error = header(res, 'error')
    if (/STORAGE IN/i.test(error)) return getArchivedThread(ref, opts, ctx)
    if (res.status === 404 || error) throw opts.knownCount > 0 ? ctx.errors.gone(error || undefined) : ctx.errors.notFound(error || undefined)
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    const thread = parseRaw(res.text, from)
    if (!thread.posts.length) {
      if (from > 1) throw ctx.errors.unchanged()
      throw ctx.errors.notFound()
    }
    return thread
  },

  async getArchive(ref: BoardRef, page: number, ctx: SiteContext): Promise<ArchivePage> {
    if (!boardOk(ref)) throw ctx.errors.notFound()
    const p = Number.isInteger(page) && page > 0 ? page : 0
    const res = await fetchText(ctx, storageUrl(ref.board, p), 'utf8')
    if (res.status === 404) throw ctx.errors.notFound()
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
    const last = archiveLastPage(res.text, ref.board, p)
    return {
      page: p,
      ranges: Array.from({ length: last + 1 }, (_, i) => ({ page: i, label: `ページ ${i + 1}` })),
      threads: parseArchiveThreads(res.text, ref.board),
    }
  },

  post: {
    async reply(ref: ThreadRef, draft: PostDraft, ctx: PostContext): Promise<PostResult> {
      if (!threadOk(ref)) return { status: 'error', message: 'スレッドの URL が正しくありません' }
      return send(ctx, writeUrl(ref.board, ref.threadkey), threadUrl(ref.board, ref.threadkey), replyForm(ref, draft))
    },
    // The site does not say which thread it made; Siki finds it in the list by its title.
    async createThread(ref: BoardRef, draft: ThreadDraft, ctx: PostContext): Promise<PostResult> {
      if (!boardOk(ref)) return { status: 'error', message: '板の URL が正しくありません' }
      return send(ctx, writeUrl(ref.board), boardUrl(ref.board), threadForm(ref, draft))
    },
  },
}

export default plugin
