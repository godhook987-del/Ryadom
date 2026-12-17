import { createClient } from "npm:@supabase/supabase-js@2";
const allowedOrigins = new Set(["https://godhook987-del.github.io","https://ryadom-site.godhook987.workers.dev","https://ryadom.deploya.ru"]);
function cors(origin:string){return {"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Vary":"Origin"}}
function reply(data:unknown,status=200,origin="null"){return new Response(JSON.stringify(data),{status,headers:{...cors(origin),"Content-Type":"application/json","Cache-Control":"no-store, max-age=0"}})}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("origin")||"";
 if(req.method==="OPTIONS")return allowedOrigins.has(origin)?new Response("ok",{headers:cors(origin)}):new Response("Forbidden",{status:403});
 if(req.method!=="POST")return reply({error:"Используйте POST"},405,origin);
 if(!allowedOrigins.has(origin))return reply({error:"Источник запроса не разрешён"},403,origin);
 try{
  const authHeader=req.headers.get("Authorization")||"",token=authHeader.startsWith("Bearer ")?authHeader.slice(7):"";
  if(!token)return reply({error:"Войдите в аккаунт повторно"},401,origin);
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const userClient=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false},global:{headers:{Authorization:authHeader}}});
  const {data:userData,error:userError}=await userClient.auth.getUser(token),user=userData?.user;
  if(userError||!user)return reply({error:"Сессия недействительна. Войдите снова."},401,origin);
  const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  // This authenticated RPC cannot reset a row after the finalizer has claimed it.
  const {data:scheduleRows,error}=await userClient.rpc("schedule_my_account_deletion");
  if(error)throw error;
  const schedule=Array.isArray(scheduleRows)?scheduleRows[0]:scheduleRows;
  if(schedule?.status==="deleting")return reply({success:false,finalizing:true,error:"Окончательное удаление уже началось. Повторно запланировать его нельзя."},409,origin);
  if(schedule?.status!=="pending"||!schedule?.scheduled_for)throw new Error("Unexpected account deletion schedule state");
  // Remove push endpoints on every device before revoking all sessions.
  const {error:pushCleanupError}=await admin.from("push_subscriptions").delete().eq("user_id",user.id);
  if(pushCleanupError)console.error("Could not clear account push subscriptions:",pushCleanupError.message);
  // Revoke refresh tokens on every device after the deletion request is safely stored.
  // Existing access JWTs remain valid until expiry, as documented by Supabase.
  const {error:revokeError}=await admin.auth.admin.signOut(token);
  if(revokeError)console.error("Global session revocation failed after deletion scheduling:",revokeError.message);
  return reply({success:true,scheduled_for:schedule.scheduled_for,sessions_revoked:!revokeError,push_subscriptions_cleared:!pushCleanupError,message:"Удаление запланировано через 30 дней."},200,origin);
 }catch(e){console.error("Schedule account deletion:",e);return reply({error:"Не удалось запланировать удаление. Попробуйте позже."},500,origin)}
});