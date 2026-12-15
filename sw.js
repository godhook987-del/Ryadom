self.addEventListener("push",event=>{
 let data={title:"Рядом",body:"У вас новое сообщение",url:"./?openMessages=1"};
 try{if(event.data)data={...data,...event.data.json()}}catch(_){}
 event.waitUntil((async()=>{
  const windows=await clients.matchAll({type:"window",includeUncontrolled:true});
  if(windows.some(client=>client.visibilityState==="visible"))return;
  await self.registration.showNotification(data.title||"Рядом",{body:data.body||"У вас новое сообщение",tag:data.tag||"ryadom-message",renotify:true,data:{url:data.url||"./?openMessages=1"}});
 })());
});
self.addEventListener("notificationclick",event=>{
 event.notification.close();
 const scopeUrl=new URL(self.registration.scope);
 const fallback=new URL("./?openMessages=1",scopeUrl).href;
 let target=fallback;
 try{
  const candidate=new URL(event.notification.data?.url||fallback,scopeUrl);
  if(candidate.origin===scopeUrl.origin&&candidate.pathname.startsWith(scopeUrl.pathname))target=candidate.href;
 }catch(_){}
 event.waitUntil((async()=>{
  const list=await clients.matchAll({type:"window",includeUncontrolled:true});
  for(const client of list){
   if(!client.url.startsWith(self.registration.scope)||!("focus"in client))continue;
   try{
    const navigated=await client.navigate(target);
    await (navigated||client).focus();
    return;
   }catch(_){}
  }
  if(clients.openWindow)return clients.openWindow(target);
 })());
});
