'use strict'
// node electron/imhentai.test.cjs — exits 1 on failure (plain-node style).
//
// imhentai has no JSON API: the parser is the only contract with the site, and
// until now it lived inside main.cjs with no test. These fixtures pin the three
// shapes that matter: the search page (ids + covers), the gallery page (the
// data-src base + the $.parseJSON ext map), and the gallery's own tags.
const assert = require('assert')
const { createImhentaiSource } = require('./imhentai.cjs')

const imh = createImhentaiSource({
  net: null,
  httpGet: async () => '',
  ua: 'test',
  htmlTimeoutMs: 1000,
  galleryCap: 6,
  galleryLanes: 3,
  floorPx: 400,
  redgifsWords: (q) => q,
  normRedgifsTag: (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, '_'),
  hasBadTag: () => false,
  mapLimit: async (items, n, fn) => Promise.all(items.map(fn)),
  roundRobinPosts: (lists, limit) => lists.flat().slice(0, limit),
})

const { parseImhentaiSearch, parseImhentaiSearchResults, parseImhentaiGalleryTags, parseImhentaiGalleryPages, parseImhentaiThumbPages, parseImhentaiFullImage } =
  imh._parsers

// --- search page: thumb blocks carry the id and the cover -------------------
{
  const html = `
    <div class="thumb">
      <a href="/gallery/12345/"><img data-src="https://imhentai.xxx/images/thumb/a.jpg"></a>
    </div>
    <div class="thumb">
      <a href="/gallery/999"><img data-src="https://imhentai.xxx/images/thumb/b.jpg"></a>
    </div>`
  assert.deepStrictEqual(parseImhentaiSearch(html, 6), ['12345', '999'])
  assert.deepStrictEqual(parseImhentaiSearchResults(html, 6), [
    { id: '12345', coverUrl: 'https://imhentai.xxx/images/thumb/a.jpg' },
    { id: '999', coverUrl: 'https://imhentai.xxx/images/thumb/b.jpg' },
  ])
  // The limit holds.
  assert.strictEqual(parseImhentaiSearch(html, 1).length, 1)
}

// --- gallery page: the ext map carries every page --------------------------
{
  const html = `
    <img data-src="https://imhentai.xxx/images/galleries/abcd/1.jpg">
    <script>$.parseJSON('{"1":"j,1200,900","2":"p,800,600","3":"w,1000,1500"}')</script>`
  const pages = parseImhentaiGalleryPages(html, 10)
  assert.deepStrictEqual(pages, [
    { url: 'https://imhentai.xxx/images/galleries/abcd/1.jpg', width: 1200, height: 900 },
    { url: 'https://imhentai.xxx/images/galleries/abcd/2.png', width: 800, height: 600 },
    { url: 'https://imhentai.xxx/images/galleries/abcd/3.webp', width: 1000, height: 1500 },
  ])
  // Thumb-first markup: the cover thumb (…/t/1.jpg) must not root the page
  // URLs — pages 2+ built under /t/ 404 and only the cover survives.
  const thumbFirst = `
    <img data-src="https://imhentai.xxx/images/galleries/abcd/t/1.jpg">
    <img data-src="https://imhentai.xxx/images/galleries/abcd/1.jpg">
    <script>$.parseJSON('{"1":"j,1200,900","2":"p,800,600"}')</script>`
  assert.deepStrictEqual(parseImhentaiGalleryPages(thumbFirst, 10), [
    { url: 'https://imhentai.xxx/images/galleries/abcd/1.jpg', width: 1200, height: 900 },
    { url: 'https://imhentai.xxx/images/galleries/abcd/2.png', width: 800, height: 600 },
  ])
  // Without the map, the data-src itself is the page (dims unknown).
  const bare = parseImhentaiGalleryPages('<img data-src="https://imhentai.xxx/images/galleries/x/1.jpg">', 10)
  assert.deepStrictEqual(bare, [{ url: 'https://imhentai.xxx/images/galleries/x/1.jpg', width: 0, height: 0 }])
  // The per-round cap holds.
  assert.strictEqual(parseImhentaiGalleryPages(html, 2).length, 2)
}

// --- new markup: `<n>t.jpg` thumbs and the /view/ page's full image ----------
{
  const gallery = `
    <a href="/view/1796212/1/"><img data-src="https://m11.imhentai.xxx/033/abc/cover.jpg" /></a>
    <a href="/view/1796212/1/"><img data-src="https://m11.imhentai.xxx/033/abc/1t.jpg" /></a>
    <a href="/view/1796212/2/"><img data-src="https://m11.imhentai.xxx/033/abc/2t.jpg" /></a>
    <a href="/view/1796212/3/"><img data-src="https://m11.imhentai.xxx/033/abc/3t.jpg" /></a>`
  assert.deepStrictEqual(parseImhentaiThumbPages(gallery), [1, 2, 3])
  const view = '<img id="gimg" class="preloader" src="https://m11.imhentai.xxx/033/abc/1.webp" alt="page 1" />'
  assert.strictEqual(parseImhentaiFullImage(view), 'https://m11.imhentai.xxx/033/abc/1.webp')
}

// --- gallery tags: the gallery's own words, not the search key -------------
{
  const html = '<div class="tags"><a href="/tag/big_breasts/">big breasts</a><a href="/tag/shorthair/">shorthair</a></div>'
  assert.deepStrictEqual(parseImhentaiGalleryTags(html), ['big_breasts', 'shorthair'])
  // No tags block: nothing invented.
  assert.deepStrictEqual(parseImhentaiGalleryTags('<html><body>nothing</body></html>'), [])
  // Not a string: empty, never a throw.
  assert.deepStrictEqual(parseImhentaiGalleryTags(null), [])
}

// --- end-to-end: the SOURCE enters gallery detail pages, not just covers ----
// The parser fixtures above prove the ext map can yield every page. This
// fixture proves fetch() actually REQUESTS /gallery/<id>/ and surfaces any
// page as a foe — while keeping the max-3-galleries round bound, the dims
// gate and the Electron-Chromium net stack (httpGet must not be used).
;(async () => {
  const SEARCH = [111, 222, 333, 444]
    .map((id) => `<div class="thumb"><a href="/gallery/${id}/"><img data-src="https://imhentai.xxx/images/thumb/${id}.jpg"></a></div>`)
    .join('')
  const galleryHtml = (id) => `
    <img data-src="https://imhentai.xxx/images/galleries/${id}/1.jpg">
    <script>$.parseJSON('{"1":"j,1200,900","2":"p,1200,900","3":"w,300,300"}')</script>
    <div class="tags"><a href="/tag/caption/">caption</a></div>`
  const requested = []
  let httpGets = 0
  const source = createImhentaiSource({
    net: {
      fetch: async (url) => {
        requested.push(url)
        if (url.includes('/search/')) return { status: 200, text: async () => SEARCH }
        const m = /\/gallery\/(\d+)\//.exec(url)
        return { status: 200, text: async () => galleryHtml(m[1]) }
      },
    },
    httpGet: async () => { httpGets++; return '' },
    ua: 'test',
    htmlTimeoutMs: 1000,
    galleryCap: 3,
    galleryLanes: 3,
    floorPx: 400,
    redgifsWords: (q) => q,
    normRedgifsTag: (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, '_'),
    hasBadTag: () => false,
    mapLimit: async (items, n, fn) => Promise.all(items.map(fn)),
    roundRobinPosts: (lists, limit) => lists.flat().slice(0, limit),
  })
  const posts = await source.fetch('caption', 9)
  const galleries = requested.filter((u) => u.includes('/gallery/'))
  assert.strictEqual(galleries.length, 3, 'at most 3 galleries entered per round')
  assert.strictEqual(httpGets, 0, 'Cloudflare pages use the Electron net stack, not httpGet')
  // Each gallery yields pages 1 and 2; page 3 (300x300) is dropped by the
  // dims gate because its size is known and below the 400px floor.
  assert.deepStrictEqual(
    posts.map((p) => p.id),
    ['imh-111-p1', 'imh-111-p2', 'imh-222-p1', 'imh-222-p2', 'imh-333-p1', 'imh-333-p2'],
    'any page inside a gallery can be a foe, not only the cover',
  )
  assert.ok(posts.every((p) => p.kind === 'image' && p.url.endsWith('.png') === p.id.endsWith('p2')), 'per-page extensions from the ext map')
  assert.ok(posts.every((p) => p.tags.includes('caption')), 'the gallery own tags gate the post')
})().then(
  () => console.log('imhentai parser: all fixtures passed'),
  (err) => { console.error('imhentai gallery-detail fixture FAILED:', err); process.exitCode = 1 },
)