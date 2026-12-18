import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { createTestContext, readManifest, runArchive, runCreateThread, runReply, runResolveUrl, runThread, runThreadList } from '@romtenma/siki-site-plugin-sdk/testing'
import plugin, {
  archiveName, archiveThreadUrl, numericReferences, parseArchiveThread, plainText, rawUrl, settingUrl, siteTime, storageUrl, subjectUrl, writeUrl,
} from '../src/index'

// Answers are built here in the form jbbs.shitaraba.net serves them (December 2026)
// rather than copied, so the tests hold no one's posts.

const { manifest, errors } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []
const HOST = 'jbbs.shitaraba.net'
const KEY = '1783244744'
const board = { type: 'board', host: HOST, board: 'internet.20196' } as const
const thread = { type: 'thread', host: HOST, board: 'internet.20196', threadkey: KEY } as const

const rawLine = (num: number, opts: { name?: string, mail?: string, at?: string, body?: string, title?: string, id?: string } = {}) =>
  [num, opts.name ?? '名無しさん', opts.mail ?? '', opts.at ?? '2026/07/05(日) 18:45:44', opts.body ?? `post ${num}`, opts.title ?? '', opts.id ?? '215qoKJ6'].join('<>')

test('the manifest is valid and declares replies, new threads and slips', () => {
  assert.deepEqual(errors, [])
  assert.equal(manifest?.id, 'shitaraba')
  assert.deepEqual(manifest?.domains, ['jbbs.shitaraba.net', 'jbbs.shitaraba.com', 'jbbs.livedoor.jp'])
  assert.deepEqual(manifest?.post, { reply: true, createThread: true })
  assert.deepEqual(manifest?.thread, { slip: true })
})

test('URLs resolve to jbbs.shitaraba.net with the built-in interpreter\'s keys', async () => {
  const ctx = createTestContext()
  const resolve = async (url: string) => (await runResolveUrl(plugin, url, ctx, domains))
  assert.deepEqual((await resolve('https://jbbs.shitaraba.net/internet/20196/')).ref, board)
  assert.deepEqual((await resolve('http://jbbs.livedoor.jp/internet/20196')).ref, board)
  assert.deepEqual((await resolve('https://jbbs.shitaraba.net/bbs/subject.cgi/internet/20196/')).ref, board)
  assert.deepEqual((await resolve('https://jbbs.shitaraba.net/internet/20196/subject.txt')).ref, board)
  assert.deepEqual((await resolve(`https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/${KEY}/`)).ref, thread)
  assert.deepEqual((await resolve(`https://jbbs.shitaraba.com/bbs/read.cgi/internet/20196/${KEY}`)).ref, thread)
  assert.deepEqual((await resolve(`https://jbbs.shitaraba.net/bbs/read_archive.cgi/internet/20196/${KEY}/l50`)).ref, thread)
  assert.deepEqual((await resolve(`https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/${KEY}/557`)).ref, { ...thread, res: 557 })
  assert.deepEqual((await resolve(`https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/${KEY}/100-200`)).ref, { ...thread, res: 100 })
  assert.deepEqual((await resolve(`https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/${KEY}/30-`)).ref, { ...thread, res: 30 })
  for (const url of ['https://jbbs.shitaraba.net/', 'https://jbbs.shitaraba.net/bbs/', 'https://jbbs.shitaraba.net/internet/',
    'https://jbbs.shitaraba.net/bbs/storage.cgi/internet/20196/', 'https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/12345/',
    'https://rentalbbs.shitaraba.com/jbbs/search/ranking?category=internet', 'https://cms.jbbs.shitaraba.net/internet/20196/delete/thread']) {
    assert.equal((await resolve(url)).ref, null, url)
  }
  assert.equal((await resolve(`https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/${KEY}/`)).error, undefined)

  assert.equal(plugin.buildUrl(board), 'https://jbbs.shitaraba.net/internet/20196/')
  assert.equal(plugin.buildUrl(thread), `https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/${KEY}/`)
  assert.equal(plugin.buildUrl({ ...thread, res: 5 }), `https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/${KEY}/5`)
})

test('board settings come from setting.cgi', async () => {
  const ctx = createTestContext({ routes: {
    [settingUrl('internet.20196')]: 'TOP=https://jbbs.shitaraba.net/internet/20196/\nDIR=internet\nBBS=20196\nBBS_THREAD_STOP=10000\nBBS_NONAME_NAME=名前なんか必要ねぇんだよ！\nBBS_TITLE=NaN &amp; じぇい\n',
    [settingUrl('game.1')]: 'BBS_TITLE=ゲーム\n',
  } })
  assert.deepEqual(await plugin.getBoardInfo!(board, ctx), { title: 'NaN & じぇい', noname: '名前なんか必要ねぇんだよ！', threadLimit: 10000 })
  assert.equal(ctx.requests[0].init.encoding, 'euc-jp')
  assert.deepEqual(await plugin.getBoardInfo!({ ...board, board: 'game.1' }, ctx), { title: 'ゲーム', threadLimit: 1001 })
  await assert.rejects(plugin.getBoardInfo!({ ...board, board: 'game.2' }, ctx), (e: any) => e.code === 'not_found')
})

test('the thread list reads subject.txt and lists the repeated first thread once', async () => {
  const ctx = createTestContext({ routes: {
    [subjectUrl('internet.20196')]: [`${KEY}.cgi,ゼンレスゾーンゼロ part4(288)`, '1780205404.cgi,語録 &amp; 会話 (☆20)(1525)', 'bad.cgi,x(1)', `${KEY}.cgi,ゼンレスゾーンゼロ part4(288)`, ''].join('\n'),
  } })
  const { rows, warnings } = await runThreadList(plugin, board, ctx)
  assert.deepEqual(warnings, [])
  assert.deepEqual(rows, [
    { threadkey: KEY, title: 'ゼンレスゾーンゼロ part4', resCount: 288, createdAt: Number(KEY) * 1000 },
    { threadkey: '1780205404', title: '語録 & 会話 (☆20)', resCount: 1525, createdAt: 1780205404000 },
  ])
  assert.equal(ctx.requests[0].init.encoding, 'euc-jp')
  await assert.rejects(plugin.getThreadList({ ...board, board: 'internet.9999999' }, ctx), (e: any) => e.code === 'not_found')
})

test('a thread keeps names with their slips, mail, ID and the site numbers; skipped numbers are deleted posts', async () => {
  const lines = [
    rawLine(1, { title: 'ゼンレスゾーンゼロ part4', body: '本文<br><br>https://example.com/' }),
    rawLine(2, { name: '管理人</b> (ﾜｯﾁｮｲ a7a4-885b)<b>', mail: 'sage', body: '<a href="/bbs/read.cgi/internet/20196/1783244744/1" target="_blank">&gt;&gt;1</a><br>x' }),
    rawLine(5, { name: 'ワルキューレ</b> ◆iYi...i.lI<b>', id: '' }),
  ]
  const ctx = createTestContext({ routes: { [rawUrl('internet.20196', KEY)]: lines.join('\n') + '\n' } })
  const { page, text, warnings } = await runThread(plugin, thread, ctx)
  assert.deepEqual(warnings, [])
  assert.equal(ctx.requests[0].url, `https://jbbs.shitaraba.net/bbs/rawmode.cgi/internet/20196/${KEY}`)
  assert.equal(ctx.requests[0].init.encoding, 'euc-jp')
  assert.equal(page.title, 'ゼンレスゾーンゼロ part4')
  assert.deepEqual(page.posts.map(p => [p.num, !!p.deleted]), [[1, false], [2, false], [3, true], [4, true], [5, false]])
  const [first, second, , , fifth] = page.posts
  assert.equal(first.body, '本文<br><br>https://example.com/')
  assert.equal(first.dateText, '2026/07/05(日) 18:45:44')
  assert.equal(first.postedAt, Date.UTC(2026, 6, 5, 9, 45, 44))
  assert.equal(first.id, '215qoKJ6')
  assert.equal(second.name, '管理人</b> (ﾜｯﾁｮｲ a7a4-885b)<b>', 'the slip goes to Siki as the site wrote it')
  assert.equal(second.mail, 'sage')
  assert.equal(fifth.id, undefined)
  assert.equal(text.split('\n')[1].split('<>')[1], '管理人</b> (ﾜｯﾁｮｲ a7a4-885b)<b>')
})

test('an update reads only the posts after the stored ones; a missing thread is not found or gone', async () => {
  const notFound = { status: 404, headers: { ERROR: 'THREAD NOT FOUND' }, text: '<!doctype html>' }
  const ctx = createTestContext({ routes: {
    [rawUrl('internet.20196', KEY, 281)]: [rawLine(281), rawLine(283)].join('\n'),
    [rawUrl('internet.20196', KEY, 284)]: '',
    [rawUrl('internet.20196', KEY)]: [rawLine(1, { title: 't' }), rawLine(2)].join('\n'),
    [rawUrl('internet.20196', '1000000000')]: notFound,
  } })
  const update = await runThread(plugin, thread, ctx, { knownCount: 280 })
  assert.deepEqual(ctx.requests.map(r => r.url), [`https://jbbs.shitaraba.net/bbs/rawmode.cgi/internet/20196/${KEY}/281-`])
  assert.deepEqual(update.page.posts.map(p => [p.num, !!p.deleted]), [[281, false], [282, true], [283, false]])
  assert.equal(update.page.title, undefined)
  assert.match(update.text, /^%%IDX_OFFSET=280%%281<>/)

  await assert.rejects(plugin.getThread(thread, { knownCount: 283, retry: false }, ctx), (e: any) => e.code === 'unchanged')
  const retry = await runThread(plugin, thread, ctx, { knownCount: 283, retry: true })
  assert.equal(retry.page.posts.length, 2, 'a retry reads the whole thread')

  const missing = { ...thread, threadkey: '1000000000' }
  await assert.rejects(plugin.getThread(missing, { knownCount: 0, retry: false }, ctx), (e: any) => e.code === 'not_found')
  await assert.rejects(plugin.getThread({ ...missing }, { knownCount: 0, retry: true }, ctx), (e: any) => e.code === 'not_found')
  const gone = createTestContext({ routes: { [rawUrl('internet.20196', '1000000000', 11)]: notFound } })
  await assert.rejects(plugin.getThread(missing, { knownCount: 10, retry: false }, gone), (e: any) => e.code === 'gone')
})

const newArchive = (title: string, posts: { num: number, name: string, mail?: string, tail: string, body: string }[]) => `<!DOCTYPE html>
<head><meta http-equiv="Content-Type" content="text/html; charset=euc-jp"><title>${title} - 板 - したらば掲示板</title></head>
<body style="word-wrap: break-word;">
    <p><a href="https://jbbs.shitaraba.net/internet/20196/">&#x25A0;掲示板に戻る&#x25A0;</a></p>

    <h1>${title}</h1>
    <dl>
${posts.map(p => `
                <dt id="comment_${p.num}">
            ${p.num} ：
            ${p.mail === undefined ? '<font color="#008800">' : `<a href="mailto:${p.mail}">`}
                ${p.name}

            ${p.mail === undefined ? '</font>' : '</a>'}
            ：${p.tail}
        </dt>
        <dd>

             ${p.body} <br>
        </dd>
        <br><br>
<div style="text-align:center"><script type='text/javascript'>document.write("<dt>ad</dt>")</script></div>
`).join('\n')}
    </dl>
</body></html>`

test('a thread in the past log is read from read_archive.cgi', async () => {
  const archive = newArchive('リュウジの &amp; レシピ', [
    { num: 1, name: '<b>名前なんか必要ねぇんだよ！</b>', tail: '2026/07/19(日) 15:35:10 x/HFtrj6', body: 'ハイどうも<br>\n<br>\n<a href="/bbs/link.cgi?url=https%3A%2F%2Fexample.com%2F" rel="nofollow" target="_blank">https://example.com/</a>' },
    { num: 2, name: '<b>＜削除＞</b>', mail: '＜削除＞', tail: '＜削除＞  ', body: '＜削除＞' },
    { num: 3, name: '<b>OGACHAN</b> (ﾜｯﾁｮｲ 341f-692f)', mail: 'sage', tail: '2025/09/14(日) 01:23:25 sSqPUP9E00', body: '<span class="res"><a href="https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/1784442910/1" rel="nofollow" target="_blank">&gt;&gt;1</a></span><br>\nいいよ' },
    { num: 5, name: '<b>揚州</b> (ﾜｯﾁｮｲ)', tail: '2025/11/06(木) 13:36:34', body: 'x' },
  ])
  const ctx = createTestContext({ routes: {
    [rawUrl('internet.20196', '1784442910')]: { status: 404, headers: { error: 'STORAGE IN' }, text: '<!doctype html>' },
    [archiveThreadUrl('internet.20196', '1784442910')]: archive,
  } })
  const { page, warnings } = await runThread(plugin, { ...thread, threadkey: '1784442910' }, ctx)
  assert.deepEqual(warnings, [])
  assert.deepEqual(ctx.requests.map(r => [r.url, r.init.encoding]), [
    ['https://jbbs.shitaraba.net/bbs/rawmode.cgi/internet/20196/1784442910', 'euc-jp'],
    ['https://jbbs.shitaraba.net/bbs/read_archive.cgi/internet/20196/1784442910/', 'euc-jp'],
  ])
  assert.equal(page.archived, true)
  assert.equal(page.title, 'リュウジの & レシピ')
  assert.deepEqual(page.posts.map(p => [p.num, !!p.deleted]), [[1, false], [2, true], [3, false], [4, true], [5, false]])
  const [first, , third, , fifth] = page.posts
  assert.deepEqual(first, {
    num: 1, name: '名前なんか必要ねぇんだよ！', mail: '', body: 'ハイどうも<br><br>https://example.com/',
    dateText: '2026/07/19(日) 15:35:10', postedAt: Date.UTC(2026, 6, 19, 6, 35, 10), id: 'x/HFtrj6',
  })
  assert.equal(third.name, 'OGACHAN</b> (ﾜｯﾁｮｲ 341f-692f)<b>', 'as rawmode.cgi writes a slip')
  assert.equal(third.mail, 'sage')
  assert.equal(third.body, '&gt;&gt;1<br>いいよ')
  assert.equal(third.id, 'sSqPUP9E00')
  assert.equal(fifth.name, '揚州</b> (ﾜｯﾁｮｲ)<b>')
  assert.equal(fifth.id, undefined)

  const updating = createTestContext({ routes: {
    [rawUrl('internet.20196', '1784442910', 4)]: { status: 404, headers: { error: 'STORAGE IN' } },
    [archiveThreadUrl('internet.20196', '1784442910')]: archive,
  } })
  const update = await runThread(plugin, { ...thread, threadkey: '1784442910' }, updating, { knownCount: 3 })
  assert.equal(update.page.posts.length, 5, 'the past log is read whole')
  const lost = createTestContext({ routes: { [rawUrl('internet.20196', '1784442910', 4)]: { status: 404, headers: { error: 'STORAGE IN' } } } })
  await assert.rejects(plugin.getThread({ ...thread, threadkey: '1784442910' }, { knownCount: 3, retry: false }, lost), (e: any) => e.code === 'gone')
})

test('the older read_archive.cgi layout is read too', () => {
  const html = `<html><head><meta http-equiv="Content-Type" content="text/html; charset=euc-jp"><title>一服スレ　&#9313;</title></head><body bgcolor="#EFEFEF"><p><a href="../">■掲示板に戻る■</a></p>
           <font size=+1 color="#FF0000">一服スレ　&#9313;</font></b><dl><dt><a name="1">1</a> ：<font color="#008800"><b>小吹</b></font>：2008/06/15(日) 00:55:49 ID:cueuM4bA0<dd> ぷかー。<a href="http://example.com/view.php?no=169" target="_blank">http://example.com/view.php?no=169</a>　<br><br>では、どうぞ。 <br><br>
<dt><a name="2">2</a> ：<a href="mailto:duke"><b>万人斬り</b> ◆i4JDdWrCdU<b></b></a>：2008/06/15(日) 02:50:13 ID:mfLSrxxo0<dd> おばん <br><br>
<dt><a name="3">3</a> ：<font color="#008800">  <font color="#008800">\n <b>小吹　伸一</b>\n </font>\n </font>：2008/06/15(日) 03:00:00 ???<dd> x <br><br>
</dl><script>document.write('<dt>ad')</script></body></html>`
  const { title, posts } = parseArchiveThread(html)
  assert.equal(title, '一服スレ　②')
  assert.deepEqual(posts, [
    { num: 1, name: '小吹', mail: '', body: 'ぷかー。http://example.com/view.php?no=169　<br><br>では、どうぞ。', dateText: '2008/06/15(日) 00:55:49', postedAt: Date.UTC(2008, 5, 14, 15, 55, 49), id: 'cueuM4bA0' },
    { num: 2, name: '万人斬り</b> ◆i4JDdWrCdU<b>', mail: 'duke', body: 'おばん', dateText: '2008/06/15(日) 02:50:13', postedAt: Date.UTC(2008, 5, 14, 17, 50, 13), id: 'mfLSrxxo0' },
    { num: 3, name: '小吹　伸一', mail: '', body: 'x', dateText: '2008/06/15(日) 03:00:00', postedAt: Date.UTC(2008, 5, 14, 18, 0, 0), id: '???' },
  ])
  assert.equal(archiveName('<b>名無し</b>'), '名無し')
  assert.equal(archiveName('<b>名無し</b>◆abc'), '名無し</b> ◆abc<b>')
  assert.deepEqual(parseArchiveThread('<html><body>なし</body></html>').posts, [])
  assert.equal(plainText(' a\u3000 b\n&nbsp;'), 'a\u3000 b', 'full-width spaces stay')
})

const storageHtml = (total: number | undefined, next: number | undefined, threads: [string, string][], dir = 'internet/20196') => `<!DOCTYPE html><html><body>
    <header><nav>
        <a rel="nofollow" href="https://jbbs.shitaraba.net/internet/20196/">掲示板に戻る</a>
        ${next ? `<a rel="nofollow" href="https://jbbs.shitaraba.net/bbs/storage.cgi/${dir}/${next}">次100</a>` : ''}
    </nav></header>
    <h1>ログ倉庫</h1>
    ${total === undefined ? '' : `<p>${total}個のログがあります</p>`}
    <ul class="thread-list">
${threads.map(([key, title]) => `      <li>
        <a href="https://jbbs.shitaraba.net/bbs/read_archive.cgi/internet/20196/${key}/l50">
          ${title}
        </a>
      </li>`).join('\n')}
      <li><a href="https://jbbs.shitaraba.net/bbs/read_archive.cgi/game/1/1700000009/l50">other board(3)</a></li>
    </ul>
</body></html>`

test('the past-log warehouse lists every page of storage.cgi and the threads of the chosen one', async () => {
  const ctx = createTestContext({ routes: {
    [storageUrl('internet.20196')]: storageHtml(250, 2, [['1780222583', '栗山監督 &amp; ピッチャー(18)'], ['1784221389', 'くじ(26)'], ['1784221389', 'dup(1)']]),
    [storageUrl('internet.20196', 2)]: storageHtml(250, undefined, [['1700000001', '古いスレ(1000)']]),
    [storageUrl('game.2')]: storageHtml(undefined, 2, [], 'game/2'),
  } })
  const first = await runArchive(plugin, board, ctx, 0)
  assert.deepEqual(first.warnings, [])
  assert.equal(ctx.requests[0].url, 'https://jbbs.shitaraba.net/bbs/storage.cgi/internet/20196/')
  assert.equal(ctx.requests[0].init.encoding, 'utf8')
  assert.equal(first.page, 0)
  assert.deepEqual(first.ranges, [{ page: 0, label: 'ページ 1' }, { page: 1, label: 'ページ 2' }, { page: 2, label: 'ページ 3' }])
  assert.deepEqual(first.threads, [
    { threadkey: '1780222583', title: '栗山監督 & ピッチャー', resCount: 18 },
    { threadkey: '1784221389', title: 'くじ', resCount: 26 },
  ])
  const last = await runArchive(plugin, board, ctx, 2)
  assert.equal(ctx.requests[1].url, 'https://jbbs.shitaraba.net/bbs/storage.cgi/internet/20196/3')
  assert.equal(last.page, 2)
  assert.deepEqual(last.threads.map(t => t.threadkey), ['1700000001'])
  const linked = await runArchive(plugin, { ...board, board: 'game.2' }, ctx, 0)
  assert.deepEqual(linked.ranges, [{ page: 0, label: 'ページ 1' }, { page: 1, label: 'ページ 2' }], 'without a total, the pages linked to')
  await assert.rejects(runArchive(plugin, { ...board, board: 'game.3' }, ctx, 0), (e: any) => e.code === 'not_found')
})

test('a reply goes to write.cgi with every non-ASCII character as a reference, as the built-in sent it', async () => {
  const url = writeUrl('internet.20196', KEY)
  const ctx = createTestContext({ domains, routes: { [`POST ${url}`]: '<html><head><title>書きこみました</title></head><body>書きこみが終りました。<br><br>画面を切り替えるまでしばらくお待ち下さい。</body></html>' } })
  const result = await runReply(plugin, thread, ctx, { name: '名無し#trip', mail: 'sage', message: '1行目\n〜と～と①と😀 & <b>' }, domains)
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.result, { status: 'posted' })
  const [send] = ctx.sends
  assert.equal(send.url, `https://jbbs.shitaraba.net/bbs/write.cgi/internet/20196/${KEY}/`)
  assert.equal(send.init.method, 'POST')
  assert.equal(send.init.encoding, 'euc-jp')
  assert.equal(send.init.headers?.referer, `https://jbbs.shitaraba.net/bbs/read.cgi/internet/20196/${KEY}/`)
  assert.deepEqual(send.init.body, {
    DIR: 'internet', BBS: '20196', KEY, NAME: '&#21517;&#28961;&#12375;#trip', MAIL: 'sage',
    MESSAGE: '1&#34892;&#30446;\n&#12316;&#12392;&#12316;&#12392;&#9312;&#12392;&#128512; & <b>',
  })
  assert.equal(numericReferences('～'), '&#65374;', 'only the message turns ～ into 〜')
})

test('a new thread goes to the board\'s write.cgi with its subject', async () => {
  const url = writeUrl('internet.20196')
  const ctx = createTestContext({ domains, routes: { [`POST ${url}`]: '<html><body>書きこみが終りました。<br><br></body></html>' } })
  const result = await runCreateThread(plugin, board, ctx, { subject: '新スレ～', name: '', mail: '', message: '本文' }, domains)
  assert.deepEqual(result.result, { status: 'posted' }, 'Siki finds the new thread in the list by its title')
  const [send] = ctx.sends
  assert.equal(send.url, 'https://jbbs.shitaraba.net/bbs/write.cgi/internet/20196/')
  assert.equal(send.init.headers?.referer, 'https://jbbs.shitaraba.net/internet/20196/')
  assert.deepEqual(send.init.body, { DIR: 'internet', BBS: '20196', SUBJECT: '&#26032;&#12473;&#12524;&#65374;', NAME: '', MAIL: '', MESSAGE: '&#26412;&#25991;' })
})

test('write.cgi answers become posted, the site error, or an unconfirmed error that is logged', async () => {
  const url = writeUrl('internet.20196', KEY)
  const reply = async (answer: { status?: number, text?: string }) => {
    const ctx = createTestContext({ domains, routes: { [`POST ${url}`]: answer } })
    return { ...(await runReply(plugin, thread, ctx, { message: 'x' }, domains)), logs: ctx.logs }
  }
  const error = await reply({ text: '<html><body><!-- 2ch_X:error -->\n<font size=+1 color=#FF0000><b>ERROR!!<br>\n本文がありません！</b></font></body></html>' })
  assert.deepEqual(error.result, { status: 'error', message: '本文がありません！' })
  const other = await reply({ status: 503, text: '<html><head><title>混雑</title></head></html>' })
  assert.deepEqual(other.result, { status: 'error', message: '書き込めたか確かめられませんでした（HTTP 503）' })
  assert.equal(other.logs.length, 1)
  assert.match(String(other.logs[0].args[0]), /write\.cgi answered HTTP 503 .*\(混雑\)/)
})

test('siteTime reads the site\'s Japan time', () => {
  assert.equal(siteTime('2026/12/16(水) 06:56:57'), Date.UTC(2026, 11, 15, 21, 56, 57))
  assert.equal(siteTime('2008/06/15 00:55'), Date.UTC(2008, 5, 14, 15, 55, 0))
  assert.equal(siteTime('＜削除＞'), undefined)
})
