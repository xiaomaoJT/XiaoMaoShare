'use strict';

// 壳页面缓存：主机停止后刷新，靠它从缓存里把页面兜回来，再由页面内的
// localStorage 快照 + 断线提示还原上一次的内容（配合前端的 B+C 离线策略）。
// v2：清掉 v1 里可能缓存的 /f/ 附件坏副本（HEIC 转码取不到真字节的根因）
const CACHE = 'xm-shell-v2';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  // 清掉旧版本缓存，避免壳页面永远停留在上一个大版本
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;                 // 只缓存 GET
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;  // 跨域不碰

  // API 始终走网络、不缓存：离线时自然失败，页面据此显示「对方已离线」
  if (url.pathname.startsWith('/api/')) return;

  // 导航请求：网络优先，失败回退到缓存的壳页面
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const c = await caches.open(CACHE);
        c.put(req, fresh.clone());
        return fresh;
      } catch (e) {
        const cached = (await caches.match(req)) || (await caches.match('/'));
        if (cached) return cached;
        throw e; // 真没缓存过，才让它报错
      }
    })());
    return;
  }

  // 第三方解码库（libheif 等，体积大且按需加载）：始终走网络，不进缓存。
  // 缓存优先会让库一旦更新就永远读到旧副本，也会把 2MB 的 wasm 长期占着缓存。
  if (url.pathname.startsWith('/vendor/')) return;

  // 附件字节（/f/ 文件、/a/ 头像）始终走网络。它们是“活的”内容：同一 URL 可能
  // 在文件重传后换内容，而响应头带 immutable，一旦被 Cache API 存下旧/坏副本，
  // HEIC 兜底里的 fetch() 就会永远拿到它 → 明明输入区能解码，发出去却一直显示
  // “不支持预览”。交给浏览器自己的 HTTP 缓存即可，别再套一层 SW 缓存。
  if (url.pathname.startsWith('/f/') || url.pathname.startsWith('/a/')) return;

  // 静态资源：缓存优先
  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    const fresh = await fetch(req);
    const c = await caches.open(CACHE);
    c.put(req, fresh.clone());
    return fresh;
  })());
});
