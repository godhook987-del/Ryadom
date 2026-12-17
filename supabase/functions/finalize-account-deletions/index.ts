import { createClient } from "npm:@supabase/supabase-js@2";
async function cleanupOrphanedMedia(admin:any){
 const cutoff=new Date(Date.now()-24*60*60*1000).toISOString();
 const results:{bucket:string,removed:number}[]=[];
 for(const bucketName of ["listing-photos","chat-media","review-photos"]){
  const {data:orphans,error}=await admin.rpc("get_orphaned_media_paths",{
   p_bucket_id:bucketName,
   p_older_than:cutoff
  });
  if(error)throw error;
  const paths=(orphans||[]).map((row:any)=>row.name).filter((path:any)=>typeof path==="string"&&path.length>0);
  const bucket=admin.storage.from(bucketName);
  for(let i=0;i<paths.length;i+=100){
   const {error:removeError}=await bucket.remove(paths.slice(i,i+100));
   if(removeError)throw new Error("Не удалось удалить лишние файлы из "+bucketName+": "+removeError.message);
  }
  results.push({bucket:bucketName,removed:paths.length});
 }
 return results;
}

Deno.serve(async(req:Request)=>{
 if(req.method!=="POST")return new Response("Method not allowed",{status:405});
 try{
  const secret=req.headers.get("x-cron-secret")||"";
  const url=Deno.env.get("SUPABASE_URL")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:valid,error:verifyError}=await admin.rpc("verify_account_deletion_cron",{provided_secret:secret});
  if(verifyError||valid!==true)return new Response("Unauthorized",{status:401});
  const {data:rows,error}=await admin.from("account_deletions").select("user_id").lte("scheduled_for",new Date().toISOString()).order("scheduled_for",{ascending:true}).limit(50);
  if(error)throw error;
  const results=[];
  for(const row of rows||[]){
   const userId=row.user_id;
   try{
    // Claim is an atomic database transition shared with restore-account.
    // A claimed request is irreversible but remains eligible for retry after partial failure.
    const {data:claimed,error:claimError}=await admin.rpc("claim_account_deletion",{p_user_id:userId});
    if(claimError)throw claimError;
    if(claimed!==true){results.push({deleted:false,skipped:true});continue;}
    async function removeBucketPrefix(bucketName:string,prefix:string):Promise<void>{
     const bucket=admin.storage.from(bucketName),paths:string[]=[];
     async function collect(folder:string):Promise<void>{
      let offset=0;
      while(true){
       const {data,error}=await bucket.list(folder,{limit:100,offset,sortBy:{column:"name",order:"asc"}});
       if(error)throw new Error("Не удалось получить файлы из "+bucketName+": "+error.message);
       const entries=data||[];
       for(const entry of entries){const path=folder?folder+"/"+entry.name:entry.name;if(entry.id)paths.push(path);else await collect(path)}
       if(entries.length<100)break;offset+=entries.length;
      }
     }
     await collect(prefix);
     for(let i=0;i<paths.length;i+=100){const {error}=await bucket.remove(paths.slice(i,i+100));if(error)throw new Error("Не удалось удалить файлы из "+bucketName+": "+error.message)}
    }
    async function removeUserBucketFiles(bucketName:string):Promise<void>{
     await removeBucketPrefix(bucketName,userId);
    }
    await removeUserBucketFiles("listing-photos");
    const {data:relatedConversations,error:conversationLookupError}=await admin.from("conversations").select("id,buyer_id,seller_id").or("buyer_id.eq."+userId+",seller_id.eq."+userId);
    if(conversationLookupError)throw conversationLookupError;
    for(const conversation of relatedConversations||[]){
     for(const participantId of new Set([conversation.buyer_id,conversation.seller_id])){
      const prefix=participantId+"/chat/"+conversation.id;
      await removeBucketPrefix("chat-media",prefix);
      await removeBucketPrefix("listing-photos",prefix);
     }
    }
    await removeUserBucketFiles("chat-media");
    await removeUserBucketFiles("review-photos");
    let r=await admin.from("conversations").delete().or("buyer_id.eq."+userId+",seller_id.eq."+userId);if(r.error)throw r.error;
    r=await admin.from("listings").delete().eq("owner_id",userId);if(r.error)throw r.error;
    r=await admin.from("reports").delete().eq("reporter_id",userId);if(r.error)throw r.error;
    r=await admin.from("reports").update({reported_user_id:null}).eq("reported_user_id",userId);if(r.error)throw r.error;
    r=await admin.from("reports").update({reviewed_by:null}).eq("reviewed_by",userId);if(r.error)throw r.error;
    r=await admin.from("report_status_history").update({changed_by:null}).eq("changed_by",userId);if(r.error)throw r.error;
    r=await admin.from("user_blocks").delete().or("blocker_id.eq."+userId+",blocked_user_id.eq."+userId);if(r.error)throw r.error;
    r=await admin.from("user_action_limits").delete().eq("user_id",userId);if(r.error)throw r.error;
    r=await admin.from("moderators").delete().eq("user_id",userId);if(r.error)throw r.error;
    r=await admin.rpc("clear_review_moderator_reference",{p_user_id:userId});if(r.error)throw r.error;
    r=await admin.from("profiles").delete().eq("id",userId);if(r.error)throw r.error;
    const {error:authError}=await admin.auth.admin.deleteUser(userId);
    // A previous attempt may have deleted the Auth user but failed before removing
    // the scheduling row. Treat only a confirmed missing-user response as success
    // so the remaining cleanup can finish on the next cron run.
    const authUserAlreadyMissing=Boolean(authError)&&(
     (authError as any).status===404||
     (authError as any).code==="user_not_found"||
     /user not found|user does not exist/i.test(authError?.message||"")
    );
    if(authError&&!authUserAlreadyMissing)throw authError;
    const {error:requestError}=await admin.from("account_deletions").delete().eq("user_id",userId);if(requestError)throw requestError;
    results.push({user_id:userId,deleted:true});
   }catch(e){console.error("Final deletion failed for",userId,e);results.push({user_id:userId,deleted:false,error:e instanceof Error?e.message:String(e)})}
  }
  let mediaCleanup:{bucket:string,removed:number}[]=[];
  let mediaCleanupComplete=false;
  try{
   mediaCleanup=await cleanupOrphanedMedia(admin);
   mediaCleanupComplete=true;
  }catch(cleanupError){console.error("Orphaned media cleanup failed:",cleanupError)}
  const deleted=results.filter((result:any)=>result.deleted===true).length;
  const skipped=results.filter((result:any)=>result.skipped===true).length;
  return Response.json({
   success:true,
   processed:results.length,
   deleted,
   failed:results.length-deleted-skipped,
   skipped,
   mediaCleanupComplete,
   mediaCleanup
  });
 }catch(e){
  console.error("Final deletion batch failed",e);
  return Response.json({error:"Не удалось завершить пакет удаления."},{status:500});
 }
});