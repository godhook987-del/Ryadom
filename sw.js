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
 const target=new URL(event.notification.data?.url||"./?openMessages=1",self.location.href).href;
 event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
  for(const client of list){if("focus"in client)return client.navigate(target).then(c=>c?.focus())}
  return clients.openWindow?clients.openWindow(target):undefined;
 }));
});
