import { createClient } from "npm:@supabase/supabase-js@2";
const allowedOrigins=new Set(["https://godhook987-del.github.io","https://ryadom-site.godhook987.workers.dev","https://ryadom.deploya.ru"]);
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
  // The SECURITY DEFINER RPC uses auth.uid() and atomically competes with the
  // finalizer claim. Never perform a read-then-delete cancellation in Edge code.
  const {data:restoreState,error:restoreError}=await userClient.rpc("cancel_my_account_deletion");
  if(restoreError)throw restoreError;
  if(restoreState==="restored")return reply({success:true,restored:true,message:"Удаление отменено. Профиль восстановлен."},200,origin);
  if(restoreState==="finalizing")return reply({success:false,finalizing:true,error:"Окончательное удаление уже началось. Восстановление больше недоступно."},409,origin);
  if(restoreState==="expired")return reply({success:false,expired:true,error:"Срок восстановления истёк. Профиль будет удалён по расписанию."},200,origin);
  if(restoreState==="not_found")return reply({success:true,restored:false,message:"Активного удаления нет."},200,origin);
  if(restoreState==="unauthenticated")return reply({error:"Сессия недействительна. Войдите снова."},401,origin);
  throw new Error("Unexpected account restoration state");
 }catch(e){console.error("Restore account failed:",e instanceof Error?e.message:"unknown error");return reply({error:"Не удалось восстановить профиль. Попробуйте позже."},500,origin)}
});