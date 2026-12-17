import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";
const allowedOrigins=new Set(["https://godhook987-del.github.io","https://ryadom-site.godhook987.workers.dev","https://ryadom.deploya.ru"]);
const cors=(origin:string)=>({"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Vary":"Origin"});
const reply=(data:unknown,status=200,origin="null")=>new Response(JSON.stringify(data),{status,headers:{...cors(origin),"Content-Type":"application/json","Cache-Control":"no-store, max-age=0"}});
const admin=()=>createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
class PayloadTooLargeError extends Error{}
async function readJsonBody(req:Request,maxBytes=16384):Promise<any>{
 const reader=req.body?.getReader();
 if(!reader)throw new SyntaxError("Missing request body");
 const chunks:Uint8Array[]=[];
 let total=0;
 while(true){
  const {done,value}=await reader.read();
  if(done)break;
  total+=value.byteLength;
  if(total>maxBytes){await reader.cancel();throw new PayloadTooLargeError("Request body too large")}
  chunks.push(value);
 }
 const bytes=new Uint8Array(total);
 let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 return JSON.parse(new TextDecoder().decode(bytes));
}
function isAllowedPushEndpoint(value:unknown):value is string{
 if(typeof value!=="string"||value.length>2048)return false;
 try{
  const endpoint=new URL(value),host=endpoint.hostname.toLowerCase();
  if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password||endpoint.port)return false;
  return host==="fcm.googleapis.com"||
   host==="updates.push.services.mozilla.com"||
   host==="push.services.mozilla.com"||
   host==="web.push.apple.com"||
   host==="notify.windows.com"||
   host.endsWith(".notify.windows.com");
 }catch{return false}
}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin")||"";
 if(req.method==="OPTIONS")return allowedOrigins.has(origin)?new Response("ok",{headers:cors(origin)}):new Response("Forbidden",{status:403});
 if(req.method!=="POST")return reply({error:"POST required"},405,origin);
 try{
  const body=await readJsonBody(req),db=admin();
  if(body.action==="notification_webhook"){
   const {data:cfg,error:ce}=await db.from("push_private_config").select("vapid_public_key,vapid_private_key,webhook_secret").eq("id",true).single();
   if(ce||!cfg||req.headers.get("x-webhook-secret")!==cfg.webhook_secret)return reply({error:"Forbidden"},403,origin);
   const record=body.record;
   if(body.type!=="INSERT"||body.table!=="notifications"||record?.type!=="message"||!record?.user_id)return reply({ignored:true},200,origin);
   const {data:subs,error}=await db.from("push_subscriptions").select("id,subscription").eq("user_id",record.user_id);
   if(error)throw error;
   if(!subs?.length)return reply({sent:0,failed:0},200,origin);
   webpush.setVapidDetails("mailto:support@ryadom.site",cfg.vapid_public_key,cfg.vapid_private_key);
   const conversationId=record.link?.conversation_id?String(record.link.conversation_id):"";
   const targetUrl="./?openMessages=1"+(conversationId?"&conversationId="+encodeURIComponent(conversationId):"");
   const payload=JSON.stringify({title:record.title||"Рядом",body:"У вас новое сообщение. Откройте Рядом, чтобы прочитать.",url:targetUrl,tag:"ryadom-"+record.id});
   const validSubs=subs.filter(row=>isAllowedPushEndpoint(row.subscription?.endpoint));
   const skipped=subs.length-validSubs.length;
   const results=await Promise.allSettled(validSubs.map(async row=>{
    try{await webpush.sendNotification(row.subscription,payload,{TTL:120,urgency:"high"});return true}
    catch(e){const statusCode=typeof e==="object"&&e!==null&&"statusCode" in e?Number(e.statusCode):0;if(statusCode===404||statusCode===410)await db.from("push_subscriptions").delete().eq("id",row.id);throw e}
   }));
   const sent=results.filter(x=>x.status==="fulfilled").length,failed=results.filter(x=>x.status==="rejected").length+skipped;
   console.log("Push delivery complete",{user_id:record.user_id,sent,failed});
   return reply({sent,failed},200,origin);
  }
  if(!allowedOrigins.has(origin))return reply({error:"Origin not allowed"},403,origin);
  const auth=req.headers.get("Authorization")||"",token=auth.startsWith("Bearer ")?auth.slice(7):"";
  if(!token)return reply({error:"Войдите в аккаунт."},401,origin);
  const userClient=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,{auth:{persistSession:false,autoRefreshToken:false},global:{headers:{Authorization:auth}}});
  const {data:{user},error:authError}=await userClient.auth.getUser(token);
  if(authError||!user)return reply({error:"Сессия истекла. Войдите снова."},401,origin);
  if(body.action==="subscribe"){
   const sub=body.subscription;
   if(!isAllowedPushEndpoint(sub?.endpoint)||typeof sub?.keys?.p256dh!=="string"||typeof sub?.keys?.auth!=="string"||sub.keys.p256dh.length>256||sub.keys.auth.length>256)return reply({error:"Некорректная push-подписка."},400,origin);
   const {error}=await db.from("push_subscriptions").upsert({user_id:user.id,endpoint:sub.endpoint,subscription:sub,user_agent:req.headers.get("user-agent")||null,updated_at:new Date().toISOString()},{onConflict:"endpoint"});
   if(error)throw error;
   return reply({success:true},200,origin);
  }
  if(body.action==="unsubscribe"){
   if(typeof body.endpoint!=="string"||!body.endpoint.startsWith("https://"))return reply({error:"Некорректная подписка."},400,origin);
   const {error}=await db.from("push_subscriptions").delete().eq("user_id",user.id).eq("endpoint",body.endpoint);
   if(error)throw error;
   return reply({success:true},200,origin);
  }
  return reply({error:"Unknown action"},400,origin);
 }catch(e){
  if(e instanceof PayloadTooLargeError)return reply({error:"Слишком большой запрос."},413,origin);
  if(e instanceof SyntaxError)return reply({error:"Некорректный JSON."},400,origin);
  console.error("web-push:",e);return reply({error:"Не удалось обработать push-запрос."},500,origin)
 }
});