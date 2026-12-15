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
 let target=new URL("./?openMessages=1",self.location.href);
 try{
  const requested=new URL(event.notification.data?.url||"./?openMessages=1",self.location.href);
  if(requested.origin===self.location.origin)target=requested;
 }catch(_){}
 event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(async list=>{
  const sameOrigin=list.find(client=>{try{return new URL(client.url).origin===self.location.origin}catch(_){return false}});
  if(sameOrigin&&"focus"in sameOrigin){
   try{const navigated=await sameOrigin.navigate(target.href);return (navigated||sameOrigin).focus()}catch(_){return sameOrigin.focus()}
  }
  return clients.openWindow?clients.openWindow(target.href):undefined;
 }));
});
