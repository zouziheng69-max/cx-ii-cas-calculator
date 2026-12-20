// Keep the last complete copy for offline use. Never substitute the calculator for other pages.
const CACHE='cx-ii-cas-20261220-2';
const ASSETS=['app.webmanifest','icon-180.png','icon-192.png','icon-512.png'];
const url=path=>new URL(path,self.registration.scope).href;
const main=url('index.html');
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const c=await caches.open(CACHE);
 await c.addAll(['index.html',...ASSETS].map(f=>new Request(url(f),{cache:'reload'})));
 await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('cx-ii-cas-')&&key!==CACHE)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
 const r=e.request;if(r.method!=='GET')return;
 const path=new URL(r.url);path.search='';path.hash='';
 const navigation=r.mode==='navigate'&&(path.href===main||path.href===url('./'));
 if(!navigation&&!ASSETS.some(f=>path.href===url(f)))return;
 e.respondWith((async()=>{
  const cache=await caches.open(CACHE),key=navigation?main:path.href;
  const cached=await cache.match(key);
  if(!navigation&&cached)return cached;
  const ctl=new AbortController(),timer=cached?setTimeout(()=>ctl.abort(),4500):null;
  try{
   const result=await fetch(r,{cache:'no-cache',signal:ctl.signal});
   if(result.ok&&(!navigation||/text\/html/i.test(result.headers.get('content-type')||''))){
    try{await cache.put(key,result.clone())}catch{}
    return result;
   }
   return cached||result;
  }catch{return cached||new Response('离线且没有缓存，请联网后打开一次。',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})}
  finally{clearTimeout(timer)}
 })());
});
