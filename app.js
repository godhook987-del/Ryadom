const STORAGE_KEY = "ryadom_listings_v3";
const FAVORITES_KEY = "ryadom_favorites_v1";
const USERS_KEY = "ryadom_users_v1";
const SESSION_KEY = "ryadom_session_v1";
const MESSAGES_KEY = "ryadom_messages_v1";
function safeLocalGet(key){try{return localStorage.getItem(key)}catch(error){console.warn("Local storage read unavailable:",error);return null}}
function safeLocalSet(key,value){try{localStorage.setItem(key,value);return true}catch(error){console.warn("Local storage write unavailable:",error);return false}}
function safeLocalRemove(key){try{localStorage.removeItem(key);return true}catch(error){console.warn("Local storage removal unavailable:",error);return false}}
function safeSessionGet(key){try{return sessionStorage.getItem(key)}catch(error){console.warn("Session storage read unavailable:",error);return null}}
function safeSessionSet(key,value){try{sessionStorage.setItem(key,value);return true}catch(error){console.warn("Session storage write unavailable:",error);return false}}
// Supabase Auth: public project URL and publishable browser key.
const SUPABASE_URL = "https://hdxnuoogaoyzijgnbzql.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_qFQEQxydh75UkFyy_ae0Gg_rwq2FKEO";
// Cloudflare Turnstile Site Key (public browser key).
const TURNSTILE_SITE_KEY = "0x4AAAAAAGsc1bNKz2rrK7P0";
let turnstileWidgetId = null, turnstileToken = "", turnstileLoading = null;
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
let authUser = null;
let isModerator = false;
// Не показываем вымышленные примеры как реальные объявления, если база недоступна.
const starterListings = [];
let listings=loadJSON(STORAGE_KEY,starterListings).filter(item=>!/^demo[123]$/.test(String(item?.id||""))), favorites=loadJSON(FAVORITES_KEY,[]), users=loadJSON(USERS_KEY,[]), messages=[];
safeLocalRemove(MESSAGES_KEY);
let session=safeLocalGet(SESSION_KEY)||"", currentView="all", currentCategory="Все", currentSubcategory="";
let editingId="", activeChat=null, mobileChatList=false, detailReturnState=null, messageSearchQuery="", messageReadFilter="all";
let chatConversations=[], chatRealtimeChannel=null, chatRefreshBusy=false, chatRefreshPending=false, hiddenConversationIds=new Set(), pendingDeleteConversation=null;
let chatDataLoaded=false, chatRenderAbortController=null;
function stopChatRenderListeners(){if(chatRenderAbortController){chatRenderAbortController.abort();chatRenderAbortController=null}}
let notifications=[], notificationRealtimeChannel=null;
let formExistingPhotos=[],formSelectedFiles=[],formMainPhotoKey="",formPreviewUrls=[];
let closeActivePhotoViewer=null;
function normalizeListing(item){if(typeof item.views!=="number")item.views=0;item.photoUrls=Array.isArray(item.photoUrls)&&item.photoUrls.length?item.photoUrls:(item.photo?[item.photo]:[]);item.photo=item.photoUrls[0]||item.photo||"";return item}
function getListingPhotos(item){const photos=Array.isArray(item?.photoUrls)?item.photoUrls:[];return [...new Set([...photos,...(item?.photo?[item.photo]:[])])].filter(Boolean).slice(0,10)}
function listingFromRow(row){const photoUrls=Array.isArray(row.photo_urls)?row.photo_urls.filter(Boolean):(row.photo_url?[row.photo_url]:[]);return normalizeListing({id:row.id,title:row.title,price:Number(row.price)||0,category:row.category||"Другое",subcategory:row.subcategory||"",description:row.description||"",city:row.city||"",ownerId:row.owner_id,status:row.status,moderationFlags:Array.isArray(row.moderation_flags)?row.moderation_flags:[],moderationLevel:row.moderation_level||"clear",moderationCheckedAt:row.moderation_checked_at||null,photoReviewStatus:row.photo_review_status||"not_uploaded",photoModerationResult:null,createdAt:row.created_at?new Date(row.created_at).getTime():Date.now(),date:row.created_at?new Date(row.created_at).toLocaleDateString("ru-RU"):"Недавно",phone:"",photo:photoUrls[0]||row.photo_url||"",photoUrls,views:0,bumpedAt:row.bumped_at?new Date(row.bumped_at).getTime():0})}
async function fetchRpcRowsInBatches(functionName,argumentName,ids,batchSize=100){
 const rows=[];
 for(let offset=0;offset<ids.length;offset+=batchSize){
  const {data,error}=await supabaseClient.rpc(functionName,{[argumentName]:ids.slice(offset,offset+batchSize)});
  if(error)throw error;
  rows.push(...(data||[]));
 }
 return rows;
}
async function loadListingsFromSupabase(){
 const listingSelectFields="id,owner_id,category,subcategory,title,description,price,city,status,created_at,bumped_at,photo_url,photo_urls";
 const {data,error}=await supabaseClient.from("listings").select(listingSelectFields).order("created_at",{ascending:false});
 if(error)throw error;
 listings=(data||[]).map(listingFromRow);
 if(isModerator&&listings.length){
  const ids=listings.map(item=>item.id);
  try{
   const moderationRows=await fetchRpcRowsInBatches("get_listing_moderation_details","p_listing_ids",ids);
   const moderationMap=new Map(moderationRows.map(row=>[String(row.listing_id),row]));
   listings.forEach(item=>{
    const row=moderationMap.get(String(item.id));
    if(row){
     item.moderationFlags=Array.isArray(row.moderation_flags)?row.moderation_flags:[];
     item.moderationLevel=row.moderation_level||"clear";
     item.moderationCheckedAt=row.moderation_checked_at||null;
     item.photoReviewStatus=row.photo_review_status||"not_uploaded";
    }
   });
  }catch(moderationError){
   console.warn("Listing moderation details could not be loaded:",moderationError.message);
  }
  const {data:aiRows,error:aiError}=await supabaseClient.from("listing_photo_ai_results").select("listing_id,result,checked_at").in("listing_id",ids);
  if(aiError)console.warn("Photo AI results could not be loaded:",aiError.message);
  else{
   const aiMap=new Map((aiRows||[]).map(row=>[String(row.listing_id),row]));
   listings.forEach(item=>{const row=aiMap.get(String(item.id));if(row)item.photoModerationResult={result:row.result,checkedAt:row.checked_at};});
  }
 }
 safeLocalSet(STORAGE_KEY,JSON.stringify(listings));
 render();
}

listings=listings.map(normalizeListing);
const $=id=>document.getElementById(id), listingsEl=$("listings");
function loadJSON(key,fallback){try{const x=JSON.parse(safeLocalGet(key));return Array.isArray(x)?x:fallback}catch(e){return fallback}}
function save(){
 safeLocalSet(STORAGE_KEY,JSON.stringify(listings));
 safeLocalSet(FAVORITES_KEY,JSON.stringify(favorites));
 safeLocalSet(USERS_KEY,JSON.stringify(users.map(user=>({id:user.id,name:user.name||"Пользователь",avatar:user.avatar||""}))));
}
async function refreshModeratorAccess(){
 if(!authUser){isModerator=false;return false;}
 try{
  const {data,error}=await supabaseClient.rpc("is_current_user_moderator");
  if(error)throw error;
  isModerator=data===true;
 }catch(e){
  isModerator=false;
  console.warn("Moderator access check failed:",e);
 }
 return isModerator;
}
function currentUser(){
 if(!authUser)return null;
 let profile=users.find(u=>u.id===authUser.id);
 if(!profile){
  profile={id:authUser.id,name:authUser.user_metadata?.display_name||authUser.email?.split("@")[0]||"Пользователь",email:authUser.email||"",phone:authUser.user_metadata?.phone||"",about:authUser.user_metadata?.about||"",avatar:""};
  users.push(profile);
 }
 return profile;
}
function syncAuthUser(user){
 const nextAuthUser=user||null;
 if(!authUser&&nextAuthUser){listings=listings.filter(item=>item.status==="published");safeLocalSet(STORAGE_KEY,JSON.stringify(listings));}
 const previousUserId=authUser?.id||session||"";
 if(previousUserId&&previousUserId!==nextAuthUser?.id){
  void unsubscribeLocalPushSubscription();
  messages=[];chatConversations=[];notifications=[];activeChat=null;hiddenConversationIds=new Set();chatDataLoaded=false;
  safeLocalRemove("ryadom_read_messages_v1");safeSessionSet("ryadom_last_page","home");
  users=users.map(u=>({id:u.id,name:u.name||"Пользователь",avatar:u.avatar||""}));
  listings=listings.filter(item=>item.status==="published");safeLocalSet(STORAGE_KEY,JSON.stringify(listings));
 }
 authUser=nextAuthUser;
 if(authUser)users=users.map(u=>u.id===authUser.id?u:{id:u.id,name:u.name||"Пользователь",avatar:u.avatar||""});
 session=authUser?.id||"";
 if(session)safeLocalSet(SESSION_KEY,session);else safeLocalRemove(SESSION_KEY);
 const notificationAction=$("openNotifications");
 if(notificationAction)notificationAction.classList.toggle("hidden",!authUser);
 const mobileNotificationAction=$("navNotifications");
 if(mobileNotificationAction)mobileNotificationAction.classList.toggle("hidden",!authUser);
 const settingsLabel=$("navSettingsLabel");
 if(settingsLabel)settingsLabel.textContent=authUser?"Настройки":"Войти";

 const settingsNav=$("navSettings");
 if(settingsNav)settingsNav.setAttribute("aria-label",authUser?"Настройки":"Войти");
 const settingsIcon=$("navSettingsIcon");
 if(settingsIcon)settingsIcon.innerHTML=authUser?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.7 2.8h4.6l.6 2.1a7.8 7.8 0 0 1 1.7 1l2.1-.7 2.3 4-1.6 1.6a7.8 7.8 0 0 1 0 2l1.6 1.6-2.3 4-2.1-.7a7.8 7.8 0 0 1-1.7 1l-.6 2.1H9.7l-.6-2.1a7.8 7.8 0 0 1-1.7-1l-2.1.7-2.3-4 1.6-1.6a7.8 7.8 0 0 1 0-2L3 9.2l2.3-4 2.1.7a7.8 7.8 0 0 1 1.7-1z"/><circle cx="12" cy="12" r="3"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3H5v18h8"/><path d="M10 12h11m-4-4 4 4-4 4"/></svg>';
 if(authUser){
  const profile=users.find(u=>u.id===authUser.id);
  if(profile){profile.email=authUser.email||profile.email;profile.name=authUser.user_metadata?.display_name||profile.name||authUser.email?.split("@")[0]||"Пользователь";profile.phone=authUser.user_metadata?.phone||profile.phone||"";profile.about=authUser.user_metadata?.about||profile.about||"";delete profile.password;}
  else users.push({id:authUser.id,name:authUser.user_metadata?.display_name||authUser.email?.split("@")[0]||"Пользователь",email:authUser.email||"",phone:authUser.user_metadata?.phone||"",about:authUser.user_metadata?.about||"",avatar:""});
 }else{
  // Private chat/profile data must not remain in a shared browser after logout.
  messages=[];chatConversations=[];notifications=[];activeChat=null;hiddenConversationIds=new Set();chatDataLoaded=false;
  safeLocalRemove("ryadom_read_messages_v1");safeSessionSet("ryadom_last_page","home");
  users=users.map(u=>({id:u.id,name:u.name||"Пользователь",avatar:u.avatar||""}));
  listings=listings.filter(item=>item.status==="published");safeLocalSet(STORAGE_KEY,JSON.stringify(listings));
  safeLocalRemove(SESSION_KEY);
 }
 // Remove passwords left by the former local-only demo login.
 users.forEach(u=>{if(Object.prototype.hasOwnProperty.call(u,"password"))delete u.password;});
 try{save()}catch(e){}
}

// Уменьшает фотографию на устройстве до сохранения в браузере.
async function compressImage(file, maxSide=1600, targetBytes=650*1024){
 if(!file || !file.type.startsWith("image/")) throw new Error("Выбери файл изображения.");
 let bitmap;
 try { bitmap = await createImageBitmap(file); }
 catch(e) {
  bitmap = await new Promise((resolve,reject)=>{ const img=new Image(), url=URL.createObjectURL(file); img.onload=()=>{URL.revokeObjectURL(url);resolve(img)}; img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error("Не удалось открыть фотографию."))}; img.src=url; });
 }
 const scale=Math.min(1,maxSide/Math.max(bitmap.width,bitmap.height));
 const canvas=document.createElement("canvas");
 canvas.width=Math.max(1,Math.round(bitmap.width*scale)); canvas.height=Math.max(1,Math.round(bitmap.height*scale));
 const ctx=canvas.getContext("2d"); ctx.fillStyle="#fff"; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
 if(bitmap.close) bitmap.close();
 let quality=0.84, data=canvas.toDataURL("image/jpeg",quality);
 while(data.length*0.75>targetBytes && quality>0.48){quality-=0.08;data=canvas.toDataURL("image/jpeg",quality)}
 if(data.length*0.75>targetBytes*1.35){
  const smaller=document.createElement("canvas"); smaller.width=Math.max(1,Math.round(canvas.width*0.75)); smaller.height=Math.max(1,Math.round(canvas.height*0.75));
  smaller.getContext("2d").drawImage(canvas,0,0,smaller.width,smaller.height); data=smaller.toDataURL("image/jpeg",0.58);
 }
 return data;
}

// Загружает сжатую фотографию в публичный bucket listing-photos.
async function uploadListingPhoto(file, userId, listingId){
 if(!file || !["image/jpeg","image/png","image/webp"].includes(file.type)) throw new Error("Поддерживаются фотографии JPG, PNG и WebP.");
 if(file.size>50*1024*1024) throw new Error("Одна фотография больше 50 МБ.");
 const dataUrl=await compressImage(file,2000,700*1024);
 const blob=await fetch(dataUrl).then(response=>response.blob());
 const path=`${userId}/${listingId}/${crypto.randomUUID()}.jpg`;
 const {data,error}=await supabaseClient.storage.from("listing-photos").upload(path,blob,{contentType:"image/jpeg",cacheControl:"3600",upsert:false});
 if(error) throw error;
 const {data:publicData}=supabaseClient.storage.from("listing-photos").getPublicUrl(data.path);
 if(!publicData?.publicUrl)throw new Error("Не удалось получить ссылку на загруженную фотографию.");
 return {path:data.path,url:publicData.publicUrl};
}
// Запускает защищённую серверную проверку загруженной фотографии.
async function requestPhotoModeration(imageUrl, listingId){
 const {data,error}=await supabaseClient.functions.invoke("moderate-listing-photo",{body:{imageUrl,listingId}});
 if(error)throw error;
 if(!data?.success)throw new Error(data?.error||"Сервер не подтвердил проверку фотографии.");
 return data;
}
function listingPhotoStoragePath(url){
 if(!url) return "";
 try{
  const parsed=new URL(url);
  const marker="/storage/v1/object/public/listing-photos/";
  const index=parsed.pathname.indexOf(marker);
  return index<0?"":decodeURIComponent(parsed.pathname.slice(index+marker.length));
 }catch(e){return ""}
}
async function removeListingPhoto(path){
 if(!path)return;
 const {error}=await supabaseClient.storage.from("listing-photos").remove([path]);
 if(error)console.warn("Old listing photo could not be removed:",error.message);
}
function passwordPolicyError(value){const password=String(value||"");if(password.length<8)return "Пароль должен содержать не менее 8 символов.";if(!/[a-z]/.test(password))return "Добавь хотя бы одну строчную латинскую букву (a–z).";if(!/[A-Z]/.test(password))return "Добавь хотя бы одну заглавную латинскую букву (A–Z).";if(!/[0-9]/.test(password))return "Добавь хотя бы одну цифру (0–9).";return ""}
function money(v){return Number(v).toLocaleString("ru-RU")+" ₽"}
function escapeHtml(v=""){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]))}
const CHUVASHIA_CITIES=["Алатырь","Канаш","Козловка","Мариинский Посад","Новочебоксарск","Цивильск","Чебоксары","Шумерля","Ядрин"];
const CATEGORY_SUBCATEGORIES={
 "Электроника":[
  {name:"Телефоны и планшеты",terms:["телефон","смартфон","iphone","айфон","samsung","самсунг","планшет","ipad","айпад"]},
  {name:"Компьютеры и ноутбуки",terms:["компьютер","ноутбук","пк","монитор","клавиатура","мышь","системный блок"]},
  {name:"Телевизоры и видео",terms:["телевизор","тв","tv","проектор","приставка","монитор"]},
  {name:"Аудио и акустика",terms:["наушник","колонка","акустика","микрофон","усилитель","саундбар"]},
  {name:"Фото и видеотехника",terms:["фотоаппарат","камера","объектив","видеокамера","экшн-камера"]},
  {name:"Игры и приставки",terms:["playstation","xbox","приставка","игровой","геймпад","nintendo"]},
  {name:"Аксессуары",terms:["зарядка","кабель","чехол","адаптер","флешка","карта памяти"]}
 ],
 "Для дома":[
  {name:"Мебель",terms:["диван","кресло","стол","стул","шкаф","кровать","комод"]},
  {name:"Бытовая техника",terms:["холодильник","стиральная","пылесос","микроволновка","плита","чайник"]},
  {name:"Посуда и кухня",terms:["посуда","сковорода","кастрюля","тарелка","кухонный"]},
  {name:"Интерьер и декор",terms:["декор","картина","ваза","светильник","штора"]},
  {name:"Текстиль и домашний уют",terms:["плед","постельное","подушка","ковер","полотенце"]},
  {name:"Ремонт и инструменты",terms:["дрель","шуруповерт","инструмент","краска","ремонт"]},
  {name:"Сад и дача",terms:["сад","дача","рассада","теплица","газон"]}
 ],
 "Одежда":[
  {name:"Женская одежда",terms:["женская","платье","юбка","блузка"]},
  {name:"Мужская одежда",terms:["мужская","рубашка","брюки","костюм"]},
  {name:"Детская одежда",terms:["детская","детский","для ребенка"]},
  {name:"Куртки и верхняя одежда",terms:["куртка","пальто","пуховик","ветровка","плащ"]},
  {name:"Обувь",terms:["обувь","ботинки","кроссовки","туфли","сапоги","кеды"]},
  {name:"Сумки и рюкзаки",terms:["сумка","рюкзак","портфель"]},
  {name:"Спортивная одежда",terms:["спортивная одежда","спортивный костюм"]},
  {name:"Аксессуары и украшения",terms:["ремень","шарф","шапка","украшение","часы"]}
 ],
 "Транспорт":[
  {name:"Легковые автомобили",terms:["автомобиль","машина","седан","хэтчбек","универсал"]},
  {name:"LADA",terms:["лада","ваз","гранта","веста","нива","приора","калина"]},
  {name:"Toyota",terms:["toyota","тойота","camry","corolla","rav4"]},
  {name:"Kia и Hyundai",terms:["kia","киа","hyundai","хендай","солярис","рио"]},
  {name:"Volkswagen и Skoda",terms:["volkswagen","фольксваген","skoda","шкода"]},
  {name:"BMW и Mercedes-Benz",terms:["bmw","бмв","mercedes","мерседес"]},
  {name:"Renault и Nissan",terms:["renault","рено","nissan","ниссан"]},
  {name:"Другие марки автомобилей",terms:["авто","машина","автомобиль"]},
  {name:"Мотоциклы и мототехника",terms:["мотоцикл","скутер","мопед","квадроцикл"]},
  {name:"Запчасти и аксессуары",terms:["запчасть","деталь","автозапчасть","автоаксессуар"]},
  {name:"Шины и диски",terms:["шины","диски","резина"]},
  {name:"Велосипеды и самокаты",terms:["велосипед","самокат"]},
  {name:"Коммерческий транспорт",terms:["грузовик","фургон","газель","автобус"]}
 ],
 "Услуги":[
  {name:"Фотограф",terms:["фотограф","фотосессия","фотосъемка","фотосъёмка"]},
  {name:"Видеограф и видеосъёмка",terms:["видеограф","видеосъемка","видеосъёмка","видеоролик"]},
  {name:"Ремонт и строительство",terms:["ремонт","строительство","отделка","мастер"]},
  {name:"Сантехник и электрик",terms:["сантехник","электрик","проводка","трубы"]},
  {name:"Красота и уход",terms:["парикмахер","маникюр","визажист","брови","макияж"]},
  {name:"Перевозки и доставка",terms:["перевозка","доставка","грузчики","переезд"]},
  {name:"Обучение и репетиторы",terms:["репетитор","обучение","уроки","занятия"]},
  {name:"Уборка и помощь по дому",terms:["уборка","клининг","няня","помощь по дому"]},
  {name:"Ремонт техники",terms:["ремонт телефона","ремонт компьютера","ремонт техники"]},
  {name:"Автоуслуги",terms:["автосервис","автомойка","шиномонтаж","эвакуатор"]},
  {name:"Дизайн и интернет",terms:["дизайн","сайт","монтаж","программирование"]},
  {name:"Другое",terms:[]}
 ],
 "Другое":[
  {name:"Животные",terms:["животное","собака","кошка","котенок","щенок"]},
  {name:"Детские товары",terms:["детская коляска","игрушка","кроватка"]},
  {name:"Хобби и творчество",terms:["хобби","рукоделие","коллекция","творчество"]},
  {name:"Спорт и отдых",terms:["спорт","туризм","рыбалка","охота"]},
  {name:"Работа",terms:["работа","вакансия","подработка"]},
  {name:"Отдам даром",terms:["даром","бесплатно"]},
  {name:"Прочее",terms:[]}
 ]
};
function categorySubcategories(category){return CATEGORY_SUBCATEGORIES[category]||[];}
function listingMatchesSubcategory(item,subcategory,category){
 if(!subcategory)return true;
 if(item.subcategory)return item.subcategory===subcategory;
 const groups=categorySubcategories(category);
 const matched=groups.filter(group=>group.terms?.some(term=>(item.title+" "+(item.description||"")).toLocaleLowerCase("ru-RU").includes(term.toLocaleLowerCase("ru-RU"))));
 return matched.length===1&&matched[0].name===subcategory;
}
function normalizeCityName(value){return String(value||"").trim().replace(/\s+/g," ").replace(/ё/gi,"е").toLocaleLowerCase("ru-RU")}
function selectedCityFilter(){
 const main=$("cityFilter").value;
 return normalizeCityName(main==="__custom__"?$("customCityFilter").value:main);
}
function listingTime(item){return Number(item.bumpedAt||item.createdAt||String(item.id||"").match(/(\d{10,})/)?.[1]||0)}
function render(){
 const query=$("searchInput").value.trim().toLowerCase(), user=currentUser();
 const city=selectedCityFilter(), min=$("priceMin").value, max=$("priceMax").value;
 const minPrice=min===""?null:Number(min), maxPrice=max===""?null:Number(max);
 let shown=listings.filter(item=>{
  const haystack=(item.title+" "+(item.description||"")).toLocaleLowerCase("ru-RU");
  const text=haystack.includes(query);
  const subcategoryMatch=listingMatchesSubcategory(item,currentSubcategory,currentCategory);
  const price=Number(item.price)||0;
  const visibleToUser=currentView==="mine"?(user&&item.ownerId===user.id):currentView==="moderation"?(isModerator&&item.status==="pending_review"):(item.status==="published");
  return visibleToUser&&text&&subcategoryMatch&&(currentCategory==="Все"||item.category===currentCategory)&&(!city||normalizeCityName(item.city)===city)&&(minPrice===null||price>=minPrice)&&(maxPrice===null||price<=maxPrice)&&(currentView!=="favorites"||favorites.includes(item.id));
 });
 const sort=$("sortSelect").value;
 if(sort==="cheap")shown.sort((a,b)=>(Number(a.price)||0)-(Number(b.price)||0));
 else if(sort==="expensive")shown.sort((a,b)=>(Number(b.price)||0)-(Number(a.price)||0));
 else shown.sort((a,b)=>listingTime(b)-listingTime(a));
 $("listTitle").textContent=currentView==="favorites"?"Избранное":currentView==="mine"?"Мои объявления":currentView==="moderation"?"Модерация объявлений":"Свежие объявления";
 $("resultCount").textContent=shown.length?shown.length+" объявлений":""; $("favCount").textContent=favorites.length;
 const profileButton=$("openAccount"), profileLabel=$("topProfileLabel"), profileAvatar=$("topProfileAvatar");
 if(profileButton&&profileLabel&&profileAvatar){
  profileLabel.textContent=user?user.name:"Войти";
  profileAvatar.innerHTML=user&&user.avatar?`<img src="${escapeHtml(user.avatar)}" alt="">`:escapeHtml(user?(user.name||"Р").trim().charAt(0).toUpperCase():"♙");
  profileButton.setAttribute("aria-label",user?"Профиль пользователя":"Войти в профиль");
 }
 updateMessageCount();
 document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("active",t.dataset.view===currentView));
 listingsEl.innerHTML="";
 shown.forEach(item=>{
  const card=document.createElement("article");card.className="listing listing-redesign";card.tabIndex=0;card.setAttribute("aria-label","Объявление: "+item.title+". Нажмите Enter, чтобы открыть.");if(currentView==="moderation"&&isModerator)card.classList.add("moderation-card");const saved=favorites.includes(item.id);
  card.innerHTML=`${item.status==="pending_review"?`<span class="status-pill">На проверке</span>`:item.status==="rejected"?`<span class="status-pill paused">Отклонено</span>`:item.status==="withdrawn"?`<span class="status-pill paused">Отменено</span>`:""}<div class="listing-photo-wrap">${item.photo?`<img class="listing-photo" src="${escapeHtml(item.photo)}" alt="${escapeHtml(item.title)}" loading="lazy" decoding="async">`:`<div class="listing-photo listing-photo-empty"><span>＋</span></div>`}<button class="favorite listing-favorite ${saved?"saved":""}" aria-label="${saved?"Убрать из избранного":"В избранное"}">${saved?"♥":"♡"}</button></div><div class="listing-info"><div class="listing-category">${escapeHtml(item.category||"Другое")}${item.subcategory?` <span>· ${escapeHtml(item.subcategory)}</span>`:""}</div><div class="listing-title">${escapeHtml(item.title)}</div><div class="listing-price">${money(item.price)}</div><div class="listing-footer"><span class="listing-city">${escapeHtml(item.city||"Местоположение не указано")}</span><span class="listing-date">${escapeHtml(item.date||"Недавно")}</span></div>${currentView==="moderation"&&isModerator?`${item.moderationFlags?.length?`<div class="moderation-flags"><b>Автопроверка текста: нужна проверка</b><ul>${item.moderationFlags.map(flag=>`<li>${escapeHtml(flag)}</li>`).join("")}</ul></div>`:`<div class="moderation-flags clear">Автопроверка текста: совпадений по фильтру не найдено</div>`}<div class="moderation-flags">${item.photo?`Фото: ${item.photoReviewStatus==="approved"?"проверено":item.photoReviewStatus==="rejected"?"отклонено":"нужно визуально проверить"}`:"Фото не приложено"}</div>${item.photoModerationResult?`<div class="moderation-flags"><b>Результат AI-проверки (не заменяет решение модератора):</b><pre class="moderation-ai-result">${escapeHtml(JSON.stringify(item.photoModerationResult.result,null,2).slice(0,1400))}</pre><small>Проверено: ${escapeHtml(new Date(item.photoModerationResult.checkedAt).toLocaleString("ru-RU"))}</small></div>`:item.photo?`<div class="moderation-flags">Результат AI-проверки пока не сохранён.</div>`:""}<div class="moderation-actions"><button type="button" class="secondary moderation-recheck" ${item.photo?"":"disabled"}>Проверить фото ещё раз</button><button type="button" class="primary moderation-approve">Одобрить</button><button type="button" class="danger moderation-reject">Отклонить</button></div>`:""}</div>`;
  card.querySelector(".favorite").addEventListener("click",e=>{e.stopPropagation();toggleFavorite(item.id)});
  const approve=card.querySelector(".moderation-approve"),reject=card.querySelector(".moderation-reject");
  if(approve)approve.onclick=async e=>{e.stopPropagation();await setListingModerationStatus(item.id,"published",approve)};
  if(reject)reject.onclick=async e=>{e.stopPropagation();if(confirm("Отклонить это объявление?"))await setListingModerationStatus(item.id,"rejected",reject)};
  const recheck=card.querySelector(".moderation-recheck");
  if(recheck)recheck.onclick=async e=>{e.stopPropagation();if(!isModerator||!item.photo)return;const original=recheck.textContent;recheck.disabled=true;recheck.textContent="Проверяем фото…";try{await requestPhotoModeration(item.photo,item.id);await loadListingsFromSupabase();}catch(err){alert("Не удалось повторно проверить фотографию: "+(err.message||"ошибка"));recheck.disabled=false;recheck.textContent=original;}};
  const openListingDetails=()=>{
   const params=new URLSearchParams({
    listing:String(item.id),category:currentCategory,subcategory:currentSubcategory,view:currentView,
    q:$("searchInput").value,city:$("cityFilter").value,customCity:$("customCityFilter").value,
    min:$("priceMin").value,max:$("priceMax").value,sort:$("sortSelect").value,scroll:String(window.scrollY)
   });
   detailReturnState={view:currentView,category:currentCategory,subcategory:currentSubcategory,q:$("searchInput").value,city:$("cityFilter").value,customCity:$("customCityFilter").value,min:$("priceMin").value,max:$("priceMax").value,sort:$("sortSelect").value,scroll:String(window.scrollY||0)};
   history.pushState(null,"",location.pathname+location.search+"#"+params.toString());
   showDetails(item);
  };
  card.addEventListener("click",openListingDetails);
  card.addEventListener("keydown",event=>{
   if((event.key==="Enter"||event.key===" ")&&!event.target.closest("button")){
    event.preventDefault();openListingDetails();
   }
  });listingsEl.appendChild(card);
 });
 $("emptyState").classList.toggle("hidden",shown.length>0);
 if(!shown.length){$("emptyTitle").textContent=currentView==="favorites"?"В избранном пока пусто":currentView==="mine"?"У тебя пока нет объявлений":"Ничего не найдено";$("emptyText").textContent=currentView==="favorites"?"Нажимай на сердечко у понравившихся объявлений.":currentView==="mine"?"Размести первое объявление — оно появится здесь.":"Попробуй изменить запрос или выбери другую категорию.";$("emptyAction").classList.toggle("hidden",currentView==="favorites");}
}
async function setListingModerationStatus(id,status,button){
 if(!isModerator)return;
 if(!["published","rejected"].includes(status))return;
 const original=button.textContent;button.disabled=true;button.textContent="Сохраняем…";
 try{
  const {data,error}=await supabaseClient.from("listings").update({status}).eq("id",id).eq("status","pending_review").select("id,status").maybeSingle();
  if(error)throw error;
  if(!data)throw new Error("Объявление уже обработано или недоступно.");
  await loadListingsFromSupabase();
 }catch(err){
  alert("Не удалось изменить статус объявления: "+(err.message||"ошибка"));
  button.disabled=false;button.textContent=original;
 }
}
function toggleFavorite(id){favorites=favorites.includes(id)?favorites.filter(x=>x!==id):[...favorites,id];save();render()}
const cityMapCenters={
 "Чебоксары":[56.1439,47.2489],"Новочебоксарск":[56.1095,47.4791],"Канаш":[55.5069,47.4914],"Алатырь":[54.8398,46.5812],"Шумерля":[55.4992,46.4129],"Цивильск":[55.8697,47.4787],"Ядрин":[55.9407,46.2021],"Мариинский Посад":[56.1124,47.7180],"Козловка":[55.8403,48.2578]
};
function mapCenter(city){const c=cityMapCenters[city];return c?`${c[1]},${c[0]}`:""}
function mapBounds(city){const c=cityMapCenters[city];if(!c)return "";const d=.035;return `${c[1]-d},${c[0]-d},${c[1]+d},${c[0]+d}`}
function mapEmbedUrl(city){const center=mapCenter(city);if(center)return `https://www.openstreetmap.org/export/embed.html?bbox=${mapBounds(city)}&layer=mapnik&marker=${center}`;return `https://www.openstreetmap.org/search?query=${encodeURIComponent(city+', Чувашия, Россия')}`}
function showDetails(item){
 item.views=(item.views||0)+1;try{save()}catch(error){console.warn("Could not save listing view count:",error)}
 const user=currentUser(),mine=user&&item.ownerId===user.id;
 const seller=users.find(u=>u.id===item.ownerId);
 const page=$("detailPage");
 const photos=getListingPhotos(item);
 const returnCategory=(detailReturnState?.category&&detailReturnState.category!=="Все")?detailReturnState.category:(item.category||"Все");
 const returnSubcategory=detailReturnState?.subcategory||item.subcategory||"";
 page.innerHTML=`${detailReturnState?.returnToReports?'<button class="secondary full" id="backToReports" type="button">← Назад к жалобам</button>':""}<button class="category-crumb" id="categoryCrumb" type="button">${escapeHtml(returnCategory||"Категория")} <span aria-hidden="true">›</span> <small>${escapeHtml(returnSubcategory||"Все объявления категории")}</small></button>
 <div class="detail-layout">
  <div class="detail-main">
   <div class="detail-gallery">${photos.length?`<div class="detail-image-wrap"><button class="detail-photo-open" id="openPhotoViewer" type="button" aria-label="Открыть фотографию крупно"><img class="detail-page-photo" id="detailMainPhoto" src="${escapeHtml(photos[0])}" alt="${escapeHtml(item.title)}" fetchpriority="high" decoding="async"></button></div>${photos.length>1?`<div class="detail-photo-thumbs" aria-label="Все фотографии">${photos.map((src,i)=>`<button type="button" class="detail-photo-thumb ${i===0?"active":""}" data-photo-index="${i}" aria-label="Фотография ${i+1}"><img src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async"></button>`).join("")}</div>`:""}`:`<div class="detail-image-wrap"><div class="detail-no-photo">Фото не добавлено</div></div>`}</div>
   <div class="photo-viewer hidden" id="photoViewer" role="dialog" aria-modal="true" aria-label="Просмотр фотографий"><button type="button" class="photo-viewer-close" id="photoViewerClose" aria-label="Закрыть">×</button><button type="button" class="photo-viewer-nav prev" id="photoViewerPrev" aria-label="Предыдущая фотография">‹</button><div class="photo-viewer-stage"><img id="photoViewerImage" alt="${escapeHtml(item.title)}"></div><button type="button" class="photo-viewer-nav next" id="photoViewerNext" aria-label="Следующая фотография">›</button><div class="photo-viewer-counter" id="photoViewerCounter"></div></div>
   <div class="detail-page-content">
    <p class="eyebrow">${escapeHtml(item.category||"ОБЪЯВЛЕНИЕ")}${item.subcategory?` / ${escapeHtml(item.subcategory)}`:""}</p>
    <h1 class="detail-page-title">${escapeHtml(item.title)}</h1>
    <div class="detail-page-price">${money(item.price)}</div>
    <h3>Описание</h3>
    <p class="detail-page-description">${escapeHtml(item.description||"Описание не добавлено.")}</p>
    ${item.city?`<section class="listing-location-card"><div class="listing-location-heading"><span class="location-pin">⌖</span><div><b>Местоположение</b><button class="location-city-toggle" id="toggleListingMap" type="button" aria-expanded="false">${escapeHtml(item.city)} <span aria-hidden="true">⌄</span></button></div></div><div class="listing-map-popover hidden" id="listingMapPanel"><iframe class="listing-map" title="Карта местоположения: ${escapeHtml(item.city)}" loading="lazy" allowfullscreen src="${mapEmbedUrl(item.city)}"></iframe><a class="listing-map-open" href="https://www.openstreetmap.org/search?query=${encodeURIComponent(item.city+', Чувашия, Россия')}" target="_blank" rel="noopener">Открыть карту отдельно ↗</a></div></section>`:""}
    <div class="detail-stats" aria-label="Информация об объявлении"><span>Опубликовано: ${escapeHtml(item.date||"Недавно")}</span><span>${item.views||0} просмотров</span></div>
   </div>
  </div>
  <aside class="detail-sidebar">
   <div class="seller-card">
    <p class="eyebrow">ПРОДАВЕЦ</p>
    <button class="seller-name seller-profile-link" id="openSellerProfile" type="button" ${item.ownerId?`data-seller-id="${escapeHtml(String(item.ownerId))}"`:"disabled"}>${escapeHtml(seller?.name||"Частное лицо")}<span aria-hidden="true">›</span></button>
    <p class="muted">Объявление размещено на «Рядом»</p>
    ${!mine?`<div class="seller-contact-actions"><button class="detail-phone" id="revealPhone" type="button" aria-expanded="false" aria-controls="sellerPhoneRevealed"><span aria-hidden="true">☎</span><b>Позвонить</b></button><button class="message-seller" id="contactSeller" type="button"><span aria-hidden="true">✉</span><b>Написать</b></button></div><div class="seller-phone hidden" id="sellerPhoneRevealed" aria-live="polite"></div>`:""}

    <button class="primary full" id="detailFavorite">${favorites.includes(item.id)?"♥ Убрать из избранного":"♡ В избранное"}</button>
    ${!mine?`<button class="secondary full" id="reportListing" type="button">Пожаловаться на объявление</button>`:""}
   </div>
   ${(mine||isModerator)?`<div class="seller-card owner-card"><p class="eyebrow">УПРАВЛЕНИЕ</p>${mine?`<button class="secondary full" id="editListing">Редактировать</button>${["published","paused"].includes(item.status)?`<button class="secondary full" id="toggleStatus">${item.status==="paused"?"Вернуть в публикацию":"Снять с публикации"}</button>`:""}${item.status==="published"?'<button class="primary full" id="bumpListing">Поднять объявление</button>':""}${item.status==="pending_review"?'<button class="danger full" id="withdrawListing">Отменить объявление</button>':''}`:""}<button class="danger full" id="deleteListing">Удалить объявление</button></div>`:""}
  </aside>
 </div>`;
 document.querySelectorAll(".hero,.city-strip,.search-line,.filters-panel,.tabs,.category-panel,.section-heading,#listings,#emptyState").forEach(el=>el.classList.add("hidden"));
 page.classList.remove("hidden");
 const backToReports=$("backToReports");
 if(backToReports)backToReports.onclick=()=>{closeDetailPage();detailReturnState=null;renderReports();};
 let viewerIndex=0,selectedPhotoIndex=0,viewerScale=1,pinchStartDistance=0,pinchStartScale=1;
 const viewer=$("photoViewer"),viewerImage=$("photoViewerImage"),viewerCounter=$("photoViewerCounter");
 // Переносим полноэкранный просмотр прямо в body: иначе overflow:hidden у карточки объявления обрезает окно.
 if(viewer&&viewer.parentElement!==document.body)document.body.appendChild(viewer);
 const applyViewerScale=()=>{viewerImage.style.transform=`scale(${viewerScale})`;};
 const showViewerPhoto=index=>{viewerIndex=(index+photos.length)%photos.length;selectedPhotoIndex=viewerIndex;viewerImage.src=photos[viewerIndex];viewerScale=1;applyViewerScale();viewerCounter.textContent=`${viewerIndex+1} из ${photos.length}`;$("photoViewerPrev").hidden=photos.length<2;$("photoViewerNext").hidden=photos.length<2;};
 const openViewer=index=>{if(!photos.length)return;showViewerPhoto(index);viewer.classList.remove("hidden");document.body.classList.add("photo-viewer-open");document.addEventListener("keydown",viewerKeys);};
 const closeViewer=()=>{viewer.classList.add("hidden");document.body.classList.remove("photo-viewer-open");document.removeEventListener("keydown",viewerKeys);viewerScale=1;applyViewerScale();};
 $("openPhotoViewer")?.addEventListener("click",()=>openViewer(selectedPhotoIndex));
 page.querySelectorAll(".detail-photo-thumb").forEach(btn=>btn.addEventListener("click",()=>{const index=Number(btn.dataset.photoIndex)||0;selectedPhotoIndex=index;$("detailMainPhoto").src=photos[index];page.querySelectorAll(".detail-photo-thumb").forEach(x=>x.classList.toggle("active",x===btn));}));
 $("photoViewerClose").onclick=closeViewer;$("photoViewerPrev").onclick=()=>showViewerPhoto(viewerIndex-1);$("photoViewerNext").onclick=()=>showViewerPhoto(viewerIndex+1);
 viewerImage.onclick=()=>{viewerScale=viewerScale>1?1:2;applyViewerScale();};
 const touchDistance=touches=>Math.hypot(touches[0].clientX-touches[1].clientX,touches[0].clientY-touches[1].clientY);
 viewerImage.addEventListener("touchstart",e=>{if(e.touches.length===2){pinchStartDistance=touchDistance(e.touches);pinchStartScale=viewerScale;}},{passive:true});
 viewerImage.addEventListener("touchmove",e=>{if(e.touches.length===2&&pinchStartDistance){e.preventDefault();viewerScale=Math.min(4,Math.max(1,pinchStartScale*touchDistance(e.touches)/pinchStartDistance));applyViewerScale();}},{passive:false});
 viewerImage.addEventListener("touchend",e=>{if(e.touches.length<2)pinchStartDistance=0;});
 viewer.addEventListener("click",e=>{const closeButton=e.target.closest?.("#photoViewerClose");if(closeButton){e.preventDefault();e.stopPropagation();closeViewer();return;}if(e.target===viewer)closeViewer();},true);
 const viewerKeys=e=>{if(viewer.classList.contains("hidden"))return;if(e.key==="Escape")closeViewer();if(e.key==="ArrowLeft")showViewerPhoto(viewerIndex-1);if(e.key==="ArrowRight")showViewerPhoto(viewerIndex+1);};
 closeActivePhotoViewer=()=>{closeViewer();viewer.remove();closeActivePhotoViewer=null;};
 $("categoryCrumb").onclick=()=>{
  const savedState=detailReturnState||{view:"all",category:"Все",subcategory:"",q:"",city:"",customCity:"",min:"",max:"",sort:"new",scroll:"0"};
  // Если список был открыт из «Все категории» или без выбранного подраздела,
  // возвращаем к категории и подразделу именно этого объявления.
  const state={...savedState,category:returnCategory,subcategory:returnSubcategory};
  currentView=["all","favorites","mine"].includes(state.view)?state.view:"all";
  currentCategory=state.category||item.category||"Все";
  currentSubcategory=state.subcategory||"";
  $("searchInput").value=state.q||"";
  $("cityFilter").value=state.city||"";
  $("customCityFilter").value=state.customCity||"";
  $("customCityFilter").classList.toggle("hidden",$("cityFilter").value!=="__custom__");
  $("priceMin").value=state.min||"";
  $("priceMax").value=state.max||"";
  $("sortSelect").value=state.sort||"new";
  if($("categoryFilter"))$("categoryFilter").value=currentCategory;
  populateSubcategoryFilter();
  if($("subcategoryFilter"))$("subcategoryFilter").value=currentSubcategory;
  document.querySelectorAll(".category").forEach(b=>b.classList.toggle("active",b.dataset.category===currentCategory));
  document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("active",t.dataset.view===currentView));
  const panel=$("electronicsSubcategories");
  if(panel){panel.classList.toggle("hidden",currentCategory==="Все"||!categorySubcategories(currentCategory).length);if(currentCategory!=="Все")renderElectronicsSubcategories();}
  closeDetailPage();
  render();
  const y=Math.max(0,Number(state.scroll)||0);
  requestAnimationFrame(()=>window.scrollTo({top:y,behavior:"instant"}));
 };
 const mapToggle=$("toggleListingMap"), mapPanel=$("listingMapPanel");
 if(mapToggle&&mapPanel){
  const setMapOpen=open=>{mapPanel.classList.toggle("hidden",!open);mapToggle.setAttribute("aria-expanded",String(open));mapToggle.querySelector("span").textContent=open?"⌃":"⌄";};
  mapToggle.addEventListener("click",()=>setMapOpen(mapPanel.classList.contains("hidden")));
 }
 $("detailFavorite").onclick=()=>{toggleFavorite(item.id);$("detailFavorite").textContent=favorites.includes(item.id)?"♥ Убрать из избранного":"♡ В избранное"};
 const sellerProfileButton=$("openSellerProfile");
 if(sellerProfileButton&&item.ownerId)sellerProfileButton.onclick=()=>openPublicProfile(item.ownerId);
 const reportButton=$("reportListing");
 if(reportButton)reportButton.onclick=async()=>{
  if(!currentUser()){openAccount();return;}
  const reason=prompt("Укажи причину жалобы:\\n1 — Мошенничество\\n2 — Запрещённый товар\\n3 — Неверная информация\\n4 — Другое");
  if(!reason)return;
  const reasonMap={"1":"Мошенничество","2":"Запрещённый товар","3":"Неверная информация","4":"Другое"};
  const normalizedReason=reasonMap[reason.trim()]||reason.trim().slice(0,120);
  const details=prompt("Дополнительные сведения (необязательно):")||"";
  reportButton.disabled=true;reportButton.textContent="Отправляем…";
  try{
   const {error}=await supabaseClient.from("reports").insert({reporter_id:authUser.id,listing_id:item.id,reported_user_id:item.ownerId||null,reason:normalizedReason,details:details.slice(0,1000)});
   if(error)throw error;
   reportButton.textContent="Жалоба отправлена";
  }catch(err){
   alert("Не удалось отправить жалобу: "+(err.message||"ошибка"));
   reportButton.disabled=false;reportButton.textContent="Пожаловаться на объявление";
  }
 };
 const revealPhone=$("revealPhone"), revealedPhone=$("sellerPhoneRevealed");
 if(revealPhone&&revealedPhone)revealPhone.onclick=async()=>{
  if(!currentUser()){openAccount();return;}
  const label=revealPhone.querySelector("b");
  revealPhone.disabled=true;label.textContent="Проверяем…";
  try{
   const {data,error}=await supabaseClient.functions.invoke("get-seller-phone",{body:{listingId:String(item.id)}});
   if(error)throw error;
   if(data?.available&&typeof data.phone==="string"){
    const phone=data.phone.replace(/[^+\d]/g,"");
    if(!/^\+?\d{7,15}$/.test(phone))throw new Error("Сервер вернул некорректный номер.");
    revealedPhone.innerHTML='<a href="tel:'+escapeHtml(phone)+'">'+escapeHtml(phone)+'</a>';
    revealedPhone.classList.remove("hidden");
    revealPhone.setAttribute("aria-expanded","true");
    label.textContent="Номер показан";
    window.location.href="tel:"+phone;
   }else{
    revealedPhone.textContent=data?.error||"Продавец не указал номер или не разрешил его показывать.";
    revealedPhone.classList.remove("hidden");
    revealPhone.setAttribute("aria-expanded","true");
    label.textContent="Номер недоступен";
   }
  }catch(err){
   console.error("Seller phone reveal failed:",err);
   revealedPhone.textContent=err.message||"Не удалось получить номер. Попробуй ещё раз.";
   revealedPhone.classList.remove("hidden");
   revealPhone.setAttribute("aria-expanded","true");
   label.textContent="Повторить";
   revealPhone.disabled=false;
  }
 };
 if(!mine){$("contactSeller").onclick=()=>{if(!currentUser()){openAccount();return}openChat(item.id,item.ownerId||null)}}
 if(mine){
  $("toggleStatus").onclick=async()=>{
   const button=$("toggleStatus"),nextStatus=item.status==="paused"?"published":"paused";
   button.disabled=true;button.textContent="Сохраняем…";
   try{
    const {data,error}=await supabaseClient.from("listings").update({status:nextStatus}).eq("id",item.id).eq("owner_id",user.id).eq("status",item.status).select("id,status").single();
    if(error)throw error;
    if(!data)throw new Error("Статус объявления уже изменился. Обнови страницу.");
    await loadListingsFromSupabase();closeDetailPage();currentView="mine";render();
   }catch(err){alert("Не удалось изменить статус: "+(err.message||"ошибка"));button.disabled=false;button.textContent=item.status==="paused"?"Вернуть в публикацию":"Снять с публикации";}
  };
  const bumpButton=$("bumpListing");
  if(bumpButton)bumpButton.onclick=async()=>{
   bumpButton.disabled=true;bumpButton.textContent="Поднимаем…";
   try{
    const {data,error}=await supabaseClient.from("listings").update({bumped_at:new Date().toISOString()}).eq("id",item.id).eq("owner_id",user.id).eq("status","published").select("id,bumped_at").single();
    if(error)throw error;
    if(!data)throw new Error("Объявление больше не опубликовано.");
    await loadListingsFromSupabase();closeDetailPage();currentView="mine";render();
   }catch(err){alert("Не удалось поднять объявление: "+(err.message||"ошибка"));bumpButton.disabled=false;bumpButton.textContent="Поднять объявление";}
  };
  $("editListing").onclick=()=>{closeDetailPage();openForm(item)};
  const withdrawButton=$("withdrawListing");
  if(withdrawButton)withdrawButton.onclick=async()=>{
   if(!confirm("Отменить объявление? Оно исчезнет из проверки, но останется в истории аккаунта."))return;
   withdrawButton.disabled=true;withdrawButton.textContent="Отменяем…";
   try{
    const {data,error}=await supabaseClient.from("listings").update({status:"withdrawn"}).eq("id",item.id).eq("owner_id",user.id).eq("status","pending_review").select("id").single();
    if(error)throw error;
    if(!data)throw new Error("Объявление уже нельзя отменить.");
    await loadListingsFromSupabase();
    favorites=favorites.filter(x=>String(x)!==String(item.id));save();
    closeDetailPage();currentView="mine";render();
   }catch(err){
    console.error("Listing withdrawal failed:",err);
    alert("Не удалось отменить объявление: "+(err.message||"ошибка"));
    withdrawButton.disabled=false;withdrawButton.textContent="Отменить объявление";
   }
  };
 }
 if(mine||isModerator){
  const deleteButton=$("deleteListing");
  if(deleteButton)deleteButton.onclick=async()=>{
   if(!confirm("Удалить объявление без возможности восстановления? Связанные переписки по нему также будут удалены."))return;
   deleteButton.disabled=true;deleteButton.textContent="Удаляем…";
   try{
    const {data,error}=await supabaseClient.functions.invoke("delete-listing",{body:{listingId:item.id}});
    if(error)throw error;
    if(!data?.success)throw new Error(data?.error||"Не удалось удалить объявление.");
    favorites=favorites.filter(x=>String(x)!==String(item.id));
    listings=listings.filter(x=>String(x.id)!==String(item.id));
    save();
    closeDetailPage();currentView="mine";render();
    try{await loadListingsFromSupabase()}catch(refreshError){console.warn("Listing was deleted, but list refresh failed:",refreshError)}
    if(authUser){try{await loadChatData()}catch(chatRefreshError){console.warn("Chat list refresh after listing deletion failed:",chatRefreshError)}}
    if(data.cleanupPending)alert("Объявление удалено, но часть связанных файлов не удалось очистить автоматически. Мы сохранили информацию об ошибке.");
   }catch(err){
    console.error("Listing deletion failed:",err);
    alert("Не удалось удалить объявление: "+(err.message||"ошибка"));
    deleteButton.disabled=false;deleteButton.textContent="Удалить объявление";
   }
  };
 }
 window.scrollTo({top:0,behavior:"instant"});
}
function closeDetailPage(){
 if(closeActivePhotoViewer)closeActivePhotoViewer();
 if(location.hash.startsWith("#listing=" ) || location.hash.startsWith("#listing&")) history.replaceState(null,"",location.pathname+location.search);
 $("detailPage").classList.add("hidden");
 document.querySelectorAll(".hero,.city-strip,.search-line,.filters-panel,.tabs,.category-panel,.section-heading,#listings,#emptyState").forEach(el=>el.classList.remove("hidden"));
}

async function ensureChatProfile(){
 const u=currentUser();if(!u)return;
 const name=u.name||authUser?.user_metadata?.display_name||authUser?.email?.split("@")[0]||"Пользователь";
 const about=String(authUser?.user_metadata?.about||"").trim().slice(0,500);
 const {data:existing,error:readError}=await supabaseClient.from("profiles").select("id,display_name,about,avatar_url").eq("id",u.id).maybeSingle();
 if(readError)throw readError;
 if(existing?.avatar_url)u.avatar=existing.avatar_url;
 if(!existing){
  const {error}=await supabaseClient.from("profiles").insert({id:u.id,display_name:name,about});
  if(error&&error.code!=="23505")throw error;
 }else if(existing.display_name!==name||String(existing.about||"")!==about){
  const {error}=await supabaseClient.from("profiles").update({display_name:name,about}).eq("id",u.id);
  if(error)throw error;
 }
}
const CHAT_IMAGE_PREFIX="[[RYADOM_CHAT_IMAGE]]";
const CHAT_AUDIO_PREFIX="[[RYADOM_CHAT_AUDIO]]";
function parseChatMessageBody(body="",expectedSenderId="",expectedConversationId=""){
 const value=String(body);
 if(!value.startsWith(CHAT_IMAGE_PREFIX)&&!value.startsWith(CHAT_AUDIO_PREFIX))return {text:value,imageUrl:"",audioUrl:"",storagePath:"",storageBucket:"",isAudio:false};
 const isAudio=value.startsWith(CHAT_AUDIO_PREFIX),prefix=isAudio?CHAT_AUDIO_PREFIX:CHAT_IMAGE_PREFIX;
 try{
  const payload=JSON.parse(value.slice(prefix.length));
  if(typeof payload.path==="string"&&payload.path.length<600){
   const parts=payload.path.split("/");
   const validFile=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|webm|ogg|m4a|mp3)$/i.test(parts[3]||"");
   if(parts.length===4&&parts[0]===String(expectedSenderId)&&parts[1]==="chat"&&parts[2]===String(expectedConversationId)&&validFile){
    return {text:String(payload.caption||""),imageUrl:"",audioUrl:"",storagePath:payload.path,storageBucket:"chat-media",isAudio};
   }
   return {text:isAudio?"Голосовое недоступно":"Изображение недоступно",imageUrl:"",audioUrl:"",storagePath:"",storageBucket:"",isAudio};
  }
  const url=new URL(payload.url);
  const allowedPrefix=SUPABASE_URL+"/storage/v1/object/public/listing-photos/";
  if(!url.href.startsWith(allowedPrefix))return {text:isAudio?"Голосовое недоступно":"Изображение недоступно",imageUrl:"",audioUrl:"",storagePath:"",storageBucket:"",isAudio};
  const marker=new URL(allowedPrefix).pathname;
  const legacyPath=decodeURIComponent(url.pathname.slice(marker.length));
  const parts=legacyPath.split("/");
  const validLegacyFile=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|webm|ogg|m4a|mp3)$/i.test(parts[3]||"");
  const validLegacyPath=parts.length===4&&parts[0]===String(expectedSenderId)&&parts[1]==="chat"&&parts[2]===String(expectedConversationId)&&validLegacyFile;
  if(!validLegacyPath)return {text:isAudio?"Голосовое недоступно":"Изображение недоступно",imageUrl:"",audioUrl:"",storagePath:"",storageBucket:"",isAudio};
  return {text:String(payload.caption||""),imageUrl:isAudio?"":url.href,audioUrl:isAudio?url.href:"",storagePath:legacyPath,storageBucket:"listing-photos",isAudio};
 }catch(e){return {text:isAudio?"Голосовое недоступно":"Изображение недоступно",imageUrl:"",audioUrl:"",storagePath:"",storageBucket:"",isAudio}}
}
async function uploadChatImage(file,userId,conversationId){
 if(!file||!["image/jpeg","image/png","image/webp"].includes(file.type))throw new Error("Прикрепить можно JPG, PNG или WebP.");
 if(file.size>12*1024*1024)throw new Error("Изображение должно быть не больше 12 МБ.");
 const dataUrl=await compressImage(file,1600,700*1024);
 const blob=await fetch(dataUrl).then(response=>response.blob());
 const path=`${userId}/chat/${conversationId}/${crypto.randomUUID()}.jpg`;
 const {data,error}=await supabaseClient.storage.from("chat-media").upload(path,blob,{contentType:"image/jpeg",cacheControl:"3600",upsert:false});
 if(error)throw error;
 return {path:data.path};
}
async function uploadChatAudio(blob,userId,conversationId){
 if(!blob||!blob.size)throw new Error("Запись не получилась. Попробуй ещё раз.");
 if(blob.size>10*1024*1024)throw new Error("Голосовое сообщение слишком большое (максимум 10 МБ).");
 const mime=(blob.type||"audio/webm").split(";")[0].toLowerCase();
 const extensions={"audio/webm":"webm","audio/ogg":"ogg","audio/mp4":"m4a","audio/mpeg":"mp3"};
 if(!extensions[mime])throw new Error("Этот формат записи не поддерживается браузером.");
 const path=`${userId}/chat/${conversationId}/${crypto.randomUUID()}.${extensions[mime]}`;
 const {data,error}=await supabaseClient.storage.from("chat-media").upload(path,blob,{contentType:mime,cacheControl:"3600",upsert:false});
 if(error)throw error;
 return {path:data.path};
}
async function removeChatImage(path,bucketName="chat-media"){
 if(!path)return;
 const bucket=["chat-media","listing-photos"].includes(bucketName)?bucketName:"chat-media";
 const {error}=await supabaseClient.storage.from(bucket).remove([path]);
 if(error)console.warn("Chat image cleanup failed:",error.message);
}
function getLocallyReadMessageIds(){
 try{
  const parsed=JSON.parse(safeLocalGet("ryadom_read_messages_v1")||"[]");
  return new Set((Array.isArray(parsed)?parsed:[]).filter(id=>typeof id==="string"||typeof id==="number").map(String).slice(-2000));
 }catch(error){console.warn("Local read receipts could not be restored:",error);return new Set()}
}
function saveLocallyReadMessageIds(ids){
 safeLocalSet("ryadom_read_messages_v1",JSON.stringify([...ids].slice(-2000)));
}

async function loadChatData(){
 const u=currentUser();if(!u)return;
 const previousMessageIds=new Set(messages.map(m=>String(m.id)));
 const hadLoadedChatData=chatDataLoaded;
 await ensureChatProfile();
 const {data:convs,error:convError}=await supabaseClient.from("conversations").select("id,listing_id,buyer_id,seller_id,created_at").or("buyer_id.eq."+u.id+",seller_id.eq."+u.id).order("created_at",{ascending:false});
 if(convError)throw convError;
 const {data:hiddenRows,error:hiddenError}=await supabaseClient.from("conversation_hides").select("conversation_id").eq("user_id",u.id);
 if(hiddenError)throw hiddenError;
 hiddenConversationIds=new Set((hiddenRows||[]).map(x=>String(x.conversation_id)));
 chatConversations=(convs||[]).filter(c=>!hiddenConversationIds.has(String(c.id)));
 const ids=chatConversations.map(c=>c.id);
 let rows=[];
 if(ids.length){
  const {data,error}=await supabaseClient.from("messages").select("id,conversation_id,sender_id,body,created_at,read_at,deleted_at,deleted_by").in("conversation_id",ids).order("created_at",{ascending:true});
  if(error)throw error;rows=data||[];
 }
 const {data:messageHideRows,error:messageHideError}=await supabaseClient.from("message_hides").select("message_id").eq("user_id",u.id);
 if(messageHideError)throw messageHideError;
 const hiddenMessageIds=new Set((messageHideRows||[]).map(x=>String(x.message_id)));
 rows=rows.filter(m=>!hiddenMessageIds.has(String(m.id)));
 const otherIds=[...new Set(chatConversations.map(c=>c.buyer_id===u.id?c.seller_id:c.buyer_id))];
 let profileRows=[];
 if(otherIds.length){
  const {data,error}=await supabaseClient.from("profiles").select("id,display_name").in("id",otherIds);
  if(error)console.warn("Chat profiles load failed:",error.message);else profileRows=data||[];
 }
 profileRows.forEach(p=>{let local=users.find(x=>x.id===p.id);if(local)local.name=p.display_name||local.name;else users.push({id:p.id,name:p.display_name||"Пользователь",email:"",phone:"",avatar:""})});
 const readMessageIds=getLocallyReadMessageIds();
 messages=await Promise.all(rows.map(async m=>{
  const c=chatConversations.find(x=>x.id===m.conversation_id),deleted=Boolean(m.deleted_at),parsed=deleted?{text:"",imageUrl:"",audioUrl:"",storagePath:"",isAudio:false}:parseChatMessageBody(m.body,m.sender_id,m.conversation_id);
  let imageUrl=parsed.imageUrl,audioUrl=parsed.audioUrl;
  if(parsed.storagePath){
   try{
    const {data,error}=await supabaseClient.storage.from(parsed.storageBucket||"chat-media").createSignedUrl(parsed.storagePath,3600);
    if(error)throw error;
    if(parsed.isAudio)audioUrl=data.signedUrl;else imageUrl=data.signedUrl;
   }catch(error){console.warn("Private chat media unavailable:",error.message)}
  }
  return {id:m.id,conversationId:m.conversation_id,listingId:c?.listing_id,fromId:m.sender_id,toId:m.sender_id===c?.buyer_id?c?.seller_id:c?.buyer_id,text:parsed.text,imageUrl,audioUrl,storagePath:parsed.storagePath||"",storageBucket:parsed.storageBucket||"chat-media",createdAt:new Date(m.created_at).getTime(),readAt:m.read_at||null,read:Boolean(m.read_at)||readMessageIds.has(String(m.id)),deletedAt:m.deleted_at||null,deletedBy:m.deleted_by||null,chatKey:chatKey(c?.listing_id,c?.buyer_id,c?.seller_id)};
 }));
 if(hadLoadedChatData&&getNotificationPreferences().sound){
  const hasNewIncoming=rows.some(m=>m.sender_id!==u.id&&!previousMessageIds.has(String(m.id))&&!m.deleted_at);
  if(hasNewIncoming)playIncomingMessageSound();
 }
 chatDataLoaded=true;
 updateMessageCount();
}
async function refreshChatFromRealtime(){
 if(chatRefreshBusy){chatRefreshPending=true;return}
 chatRefreshBusy=true;
 try{
  do{
   chatRefreshPending=false;
   await loadChatData();
   if(!$("messagesPage").classList.contains("hidden"))renderMessagesPage();
  }while(chatRefreshPending);
 }catch(e){console.error("Chat realtime refresh failed:",e)}
 finally{
  chatRefreshBusy=false;
  if(chatRefreshPending)void refreshChatFromRealtime();
 }
}
function subscribeChatRealtime(){
 if(chatRealtimeChannel){supabaseClient.removeChannel(chatRealtimeChannel);chatRealtimeChannel=null}
 if(!authUser)return;
 chatRefreshPending=false;
 chatRealtimeChannel=supabaseClient.channel("ryadom-chat-"+authUser.id)
  .on("postgres_changes",{event:"INSERT",schema:"public",table:"conversations"},()=>{void refreshChatFromRealtime()})
  .on("postgres_changes",{event:"UPDATE",schema:"public",table:"conversations"},()=>{void refreshChatFromRealtime()})
  .on("postgres_changes",{event:"DELETE",schema:"public",table:"conversations"},()=>{void refreshChatFromRealtime()})
  .on("postgres_changes",{event:"INSERT",schema:"public",table:"messages"},()=>{void refreshChatFromRealtime()})
  .on("postgres_changes",{event:"UPDATE",schema:"public",table:"messages"},()=>{void refreshChatFromRealtime()})
  .on("postgres_changes",{event:"DELETE",schema:"public",table:"messages"},payload=>{const id=payload.old?.id;if(id){messages=messages.filter(m=>String(m.id)!==String(id));updateMessageCount();if(!$("messagesPage").classList.contains("hidden"))renderMessagesPage()}void refreshChatFromRealtime()})
  .subscribe(status=>{if(status==="CHANNEL_ERROR")console.warn("Chat realtime channel error")});
}
function refreshOpenChatOnReturn(){
 if(authUser&&!document.hidden&&!$("messagesPage").classList.contains("hidden"))void refreshChatFromRealtime();
}
window.addEventListener("focus",refreshOpenChatOnReturn);
document.addEventListener("visibilitychange",refreshOpenChatOnReturn);
function setMobileNavActive(name){
 document.querySelectorAll(".mobile-nav-item").forEach(b=>b.classList.remove("active"));
 const map={home:"navHome",messages:"navMessages",create:"navCreate",profile:"navProfile",settings:"navSettings",notifications:"navNotifications"};
 const active=$(map[name]);if(active)active.classList.add("active");
}
function showNotificationsPage(){
 stopChatRenderListeners();
 safeSessionSet('ryadom_last_page','notifications');
 const u=currentUser();if(!u){openAccount();return}
 $("wrap").classList.add("subpage-hidden");
 $("profilePage").classList.add("hidden");$("settingsPage").classList.add("hidden");$("messagesPage").classList.add("hidden");
 document.body.classList.remove("messages-open");$("notificationsPage").classList.remove("hidden");
 setMobileNavActive("notifications");renderNotifications();loadNotifications();window.scrollTo({top:0,behavior:"instant"});
}
async function loadNotifications(){
 const u=currentUser();if(!u)return;
 const {data,error}=await supabaseClient.from("notifications").select("id,type,title,body,link,created_at,read_at").eq("user_id",u.id).order("created_at",{ascending:false}).limit(100);
 if(error){console.error("Notifications load failed:",error);return}
 notifications=data||[];updateNotificationCount();if(!$("notificationsPage").classList.contains("hidden"))renderNotifications();
}
function updateNotificationCount(){
 const count=notifications.filter(n=>!n.read_at).length;
 const b=$("notificationCount");if(b){b.textContent=count>99?"99+":count;b.classList.toggle("hidden",!count)}
 const m=$("navNotificationCount");if(m){m.textContent=count>99?"99+":count;m.classList.toggle("hidden",!count)}
}
function renderNotifications(){
 const page=$("notificationsPage");if(!page)return;const unread=notifications.filter(n=>!n.read_at).length;
 page.innerHTML=`<div class="notifications-head"><div><p class="eyebrow">ВАШИ СОБЫТИЯ</p><h1>Уведомления</h1></div><div class="notifications-head-actions">${unread?`<button id="markAllNotificationsRead" type="button">Прочитать все</button>`:""}<button id="notificationsBack" type="button">← На главную</button></div></div><div class="notifications-list">${notifications.length?notifications.map(n=>`<button type="button" class="notification-item ${n.read_at?"is-read":"is-unread"}" data-notification-id="${escapeHtml(n.id)}"><span class="notification-symbol">${n.type==="message"?"✉":"▣"}</span><span class="notification-copy"><b>${escapeHtml(n.title)}</b><small>${escapeHtml(n.body||"")}</small><time>${new Date(n.created_at).toLocaleString("ru-RU",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"})}</time></span>${n.read_at?"":'<i class="notification-dot"></i>'}</button>`).join(""):`<div class="notifications-empty"><span>♧</span><b>Пока нет уведомлений</b><p>Здесь появятся новые сообщения и изменения статуса твоих объявлений.</p></div>`}</div>`;
 $("notificationsBack").onclick=showHomePage;
 $("markAllNotificationsRead")?.addEventListener("click",async()=>{const ids=notifications.filter(n=>!n.read_at).map(n=>n.id);if(!ids.length)return;const at=new Date().toISOString();const {error}=await supabaseClient.from("notifications").update({read_at:at}).eq("user_id",currentUser().id).in("id",ids);if(error){alert("Не удалось отметить уведомления прочитанными.");return}notifications.forEach(n=>{if(ids.includes(n.id))n.read_at=at});updateNotificationCount();renderNotifications()});
 page.querySelectorAll("[data-notification-id]").forEach(btn=>btn.onclick=async()=>{
  const n=notifications.find(x=>String(x.id)===btn.dataset.notificationId);if(!n)return;
  if(!n.read_at){const at=new Date().toISOString();const {error}=await supabaseClient.from("notifications").update({read_at:at}).eq("user_id",currentUser().id).eq("id",n.id);if(error){console.error(error);return}n.read_at=at;updateNotificationCount()}
  if(n.type==="message"&&n.link?.conversation_id){let c=chatConversations.find(x=>String(x.id)===String(n.link.conversation_id));if(!c){await loadChatData();c=chatConversations.find(x=>String(x.id)===String(n.link.conversation_id))}if(c){const u=currentUser(),otherId=c.buyer_id===u.id?c.seller_id:c.buyer_id;activeChat={listingId:String(c.listing_id),otherId,conversationId:c.id};mobileChatList=false;$("notificationsPage").classList.add("hidden");$("messagesPage").classList.remove("hidden");document.body.classList.add("messages-open");renderMessagesPage();setMobileNavActive("messages");return}}
  if(n.type==="listing_status"&&n.link?.listing_id){let item=listings.find(x=>String(x.id)===String(n.link.listing_id));if(!item){await loadListingsFromSupabase();item=listings.find(x=>String(x.id)===String(n.link.listing_id))}if(item){$("notificationsPage").classList.add("hidden");showHomePage();showDetails(item);return}}
  renderNotifications();
 });
}
function subscribeNotificationRealtime(){
 if(notificationRealtimeChannel){supabaseClient.removeChannel(notificationRealtimeChannel);notificationRealtimeChannel=null}if(!authUser)return;
 notificationRealtimeChannel=supabaseClient.channel("ryadom-notifications-"+authUser.id)
  .on("postgres_changes",{event:"INSERT",schema:"public",table:"notifications",filter:"user_id=eq."+authUser.id},p=>{if(p.new){notifications=[p.new,...notifications.filter(n=>n.id!==p.new.id)].slice(0,100);updateNotificationCount();if(!$("notificationsPage").classList.contains("hidden"))renderNotifications()}})
  .on("postgres_changes",{event:"UPDATE",schema:"public",table:"notifications",filter:"user_id=eq."+authUser.id},p=>{if(p.new){notifications=notifications.map(n=>String(n.id)===String(p.new.id)?{...n,...p.new}:n);updateNotificationCount();if(!$("notificationsPage").classList.contains("hidden"))renderNotifications()}})
  .subscribe(status=>{if(status==="CHANNEL_ERROR")console.warn("Notification realtime channel error")});
}
async function loadEmailChangeSettings(){
 const current=$("settingsSecurityEmailCurrent"),status=$("settingsEmailChangeStatus"),form=$("settingsEmailChangeForm"),button=$("settingsEmailChangeSubmit"),input=$("settingsNewEmail");
 if(!current||!status||!form||!button||!input)return;
 current.textContent=authUser?.email||"Не указана";
 status.textContent="Проверяем возможность смены…";
 try{
  const {data,error}=await supabaseClient.rpc("get_email_change_available_at");
  if(error)throw error;
  if(data){
   const availableAt=new Date(data),date=availableAt.toLocaleDateString("ru-RU",{day:"numeric",month:"long",year:"numeric"});
   if(availableAt.getTime()>Date.now()){
    status.textContent="Следующая смена доступна после "+date+".";
    input.disabled=true;button.disabled=true;
   }else{
    status.textContent="Адрес можно изменить. Ограничение — один раз в 6 месяцев.";
    input.disabled=false;button.disabled=false;
   }
  }else{
   status.textContent="Адрес можно изменить. Ограничение — один раз в 6 месяцев.";
   input.disabled=false;button.disabled=false;
  }
 }catch(err){
  console.warn("Email change availability check:",err);
  status.textContent="Не удалось проверить срок смены. Попробуйте обновить раздел.";
  input.disabled=true;button.disabled=true;
 }
}
$("settingsEmailChangeForm").onsubmit=async e=>{
 e.preventDefault();
 const error=$("settingsEmailChangeError"),button=$("settingsEmailChangeSubmit"),input=$("settingsNewEmail");
 const email=input.value.trim().toLowerCase();
 error.textContent="";
 if(!authUser){error.textContent="Сначала войдите в аккаунт.";return}
 if(!email||email===String(authUser.email||"").toLowerCase()){error.textContent="Укажите новый адрес электронной почты.";return}
 button.disabled=true;button.textContent="Отправляем…";
 try{
  const {error:changeError}=await supabaseClient.auth.updateUser({email});
  if(changeError)throw changeError;
  error.textContent="Письмо с подтверждением отправлено. Откройте его и подтвердите новый адрес. До подтверждения текущая почта не изменится.";
  input.value="";
  await loadEmailChangeSettings();
 }catch(err){
  const msg=String(err?.message||"");
  if(msg.includes("EMAIL_CHANGE_COOLDOWN"))error.textContent="Сменить почту пока нельзя. Доступ откроется через 6 месяцев после последней подтверждённой смены.";
  else error.textContent=msg||"Не удалось отправить подтверждение. Попробуйте позже.";
 }finally{
  button.textContent="Отправить подтверждение";
  if(!input.disabled)button.disabled=false;
 }
};
function showSettingsPage(){
 stopChatRenderListeners();
 safeSessionSet('ryadom_last_page','settings');
 if(!currentUser()){
  $("settingsPage").classList.add("hidden");
  openAccount();
  const loginButton=$("showLogin");
  if(loginButton)loginButton.click();
  return;
 }
 $("profilePage").classList.add("hidden");
 $("messagesPage").classList.add("hidden");
 $("notificationsPage").classList.add("hidden");
 document.body.classList.remove("messages-open");
 $("wrap").classList.add("subpage-hidden");
 $("settingsPage").classList.remove("hidden");
 openSettingsSection("Hub");
 $("settingsPasswordForm").querySelectorAll("input,button").forEach(el=>el.disabled=false);
 $("settingsPasswordError").textContent="";
 $("settingsLogout").classList.remove("hidden");
 setMobileNavActive("settings");
 window.scrollTo({top:0,behavior:"instant"});
}function showHomePage(){
 stopChatRenderListeners();
 safeSessionSet('ryadom_last_page','home');
 $("wrap").classList.remove("subpage-hidden");
 $("wrap").classList.remove("subpage-hidden");
 $("settingsPage").classList.add("hidden");
 $("profilePage").classList.add("hidden");
 $("messagesPage").classList.add("hidden");
 $("notificationsPage").classList.add("hidden");
 document.body.classList.remove("messages-open");
 setMobileNavActive("home");
 if(location.hash.startsWith("#listing"))history.replaceState(null,"",location.pathname+location.search);
 closeDetailPage();currentView="all";currentCategory="Все";currentSubcategory="";
 if($("categoryFilter"))$("categoryFilter").value="Все";
 if($("subcategoryFilter")){$("subcategoryFilter").value="";populateSubcategoryFilter()}
 document.querySelectorAll(".category").forEach(b=>b.classList.toggle("active",b.dataset.category==="Все"));
 const panel=$("electronicsSubcategories");if(panel)panel.classList.add("hidden");
 render();window.scrollTo({top:0,behavior:"instant"});
}
function updateMessageCount(){
 const u=currentUser();const count=u?messages.filter(m=>m.toId===u.id&&!m.read).length:0;
 const badge=$("messageCount");if(badge){badge.textContent=count;badge.classList.toggle("hidden",!count)}
 const mobileBadge=$("navMessageCount");if(mobileBadge){mobileBadge.textContent=count;mobileBadge.classList.toggle("hidden",!count)}
}
function markConversationMessagesRead(conversationId){
 const u=currentUser();if(!u||!conversationId)return;
 const pending=messages.filter(m=>m.conversationId===conversationId&&m.toId===u.id&&!m.readAt);
 if(!pending.length)return;
 const ids=pending.map(m=>String(m.id)),readAt=new Date().toISOString();
 const stored=getLocallyReadMessageIds();
 ids.forEach(id=>stored.add(id));
 saveLocallyReadMessageIds(stored);
 messages.forEach(m=>{if(ids.includes(String(m.id))){m.read=true;m.readAt=readAt}});
 updateMessageCount();
 supabaseClient.from("messages").update({read_at:readAt}).eq("conversation_id",conversationId).neq("sender_id",u.id).in("id",ids).is("read_at",null).then(({error})=>{
  if(error){
   console.error("Message read receipt failed:",error);
   const storedNow=getLocallyReadMessageIds();
   ids.forEach(id=>storedNow.delete(id));
   saveLocallyReadMessageIds(storedNow);
   messages.forEach(m=>{if(ids.includes(String(m.id))){m.read=false;m.readAt=null}});
   updateMessageCount();
   if(!$("messagesPage").classList.contains("hidden")&&activeChat?.conversationId===conversationId)renderMessagesPage();
   return;
  }
  if(!$("messagesPage").classList.contains("hidden")&&activeChat?.conversationId===conversationId)renderMessagesPage();
 });
}
function chatKey(listingId,a,b){return [listingId,...[a,b].sort()].join("::")}
function getChatMessages(listingId,a,b){const key=chatKey(listingId,a,b);return messages.filter(m=>m.chatKey===key).sort((x,y)=>x.createdAt-y.createdAt)}
function getChatListPreview(last){
 if(!last)return "Пока нет сообщений";
 if(last.deletedAt)return "Сообщение удалено";
 if(last.audioUrl)return last.text?"🎤 Голосовое сообщение · "+last.text:"🎤 Голосовое сообщение";
 if(last.imageUrl)return last.text?"📷 Фото · "+last.text:"📷 Фото";
 const text=String(last.text||"").trim();
 return text||"Сообщение";
}
function buildChatList(u){
 return chatConversations.map(c=>{
  const key=chatKey(c.listing_id,c.buyer_id,c.seller_id);
  const thread=messages.filter(m=>m.conversationId===c.id);
  const last=thread[thread.length-1]||null;
  const otherId=c.buyer_id===u.id?c.seller_id:c.buyer_id;
  return {key,conversationId:c.id,buyerId:c.buyer_id,sellerId:c.seller_id,otherId,last,preview:getChatListPreview(last),lastAt:last?.createdAt||new Date(c.created_at).getTime(),other:users.find(x=>x.id===otherId),listing:listings.find(x=>String(x.id)===String(c.listing_id)),unread:thread.filter(m=>m.toId===u.id&&!m.readAt).length};
 }).sort((a,b)=>b.lastAt-a.lastAt);
}
function renderMessagesPage(){
  const u=currentUser();if(!u)return;
  stopChatRenderListeners();
  chatRenderAbortController=new AbortController();
  const renderSignal=chatRenderAbortController.signal;
  if(activeChat?.conversationId)markConversationMessagesRead(activeChat.conversationId);
  const chats=buildChatList(u),page=$("messagesPage");
  const activeKey=activeChat?chatKey(activeChat.listingId,u.id,activeChat.otherId):"";
  const selected=(!mobileChatList&&activeChat)?chats.find(c=>(activeChat.conversationId&&c.conversationId===activeChat.conversationId)||c.key===activeKey):null;
  const q=messageSearchQuery.trim().toLocaleLowerCase("ru-RU");
  const visibleChats=chats.filter(c=>{
   const hay=[c.other?.name,c.listing?.title,c.preview].join(" ").toLocaleLowerCase("ru-RU");
   return (!q||hay.includes(q))&&(messageReadFilter==="all"||(messageReadFilter==="unread"?c.unread>0:c.unread===0));
  });
  page.innerHTML=`<div class="messages-top"><h1>Сообщения</h1><button class="messages-back" id="messagesBack">← На главную</button></div>
  <div class="messages-workspace ${activeChat&&!mobileChatList?"chat-active":"inbox-mode"}">
   <aside class="messages-sidebar">
    <div class="messages-tools">
     <input id="messageSearch" type="search" value="${escapeHtml(messageSearchQuery)}" placeholder="Поиск сообщений…" autocomplete="off" aria-label="Поиск сообщений">
     <div class="message-filters" role="group" aria-label="Фильтр сообщений">
      <button type="button" data-message-filter="all" class="${messageReadFilter==="all"?"active":""}">Все</button>
      <button type="button" data-message-filter="read" class="${messageReadFilter==="read"?"active":""}">Прочитанные</button>
      <button type="button" data-message-filter="unread" class="${messageReadFilter==="unread"?"active":""}">Непрочитанные</button>
     </div>
    </div>
    <div class="messages-sidebar-title">Диалоги <span>${visibleChats.length}</span></div>
    <div class="chat-list">${visibleChats.length?visibleChats.map(c=>`<div class="chat-preview-wrap"><button class="chat-preview ${c.key===activeKey?"selected":""} ${c.unread?"has-unread":""}" data-key="${escapeHtml(c.key)}"><span class="chat-avatar">${escapeHtml((c.other?.name||"П").trim().charAt(0).toUpperCase())}</span><span class="chat-preview-main"><b>${escapeHtml(c.other?.name||"Пользователь")}</b><small>${escapeHtml(c.listing?.title||"Объявление удалено")}</small><span>${escapeHtml(c.preview)}</span></span><span class="chat-preview-side"><small>${new Date(c.lastAt).toLocaleDateString("ru-RU")}</small>${c.unread?'<i class="chat-unread-count" aria-label="'+c.unread+' непрочитанных сообщений">'+(c.unread>99?"99+":c.unread)+'</i>':""}</span></button><button type="button" class="chat-delete-trigger" data-delete-chat="${escapeHtml(c.conversationId)}" aria-label="Удалить диалог" title="Удалить диалог">•••</button></div>`).join(""):`<div class="messages-empty"><b>${chats.length?"Ничего не найдено":"Пока нет диалогов"}</b><p>${chats.length?"Измени поиск или фильтр.":"Открой объявление и нажми «Написать продавцу»."}</p></div>`}</div>
   </aside>
   <section class="messages-conversation">${selected?renderConversation(selected,u):`<div class="conversation-placeholder"><div>✉</div><h2>Выбери диалог</h2><p>Здесь появится переписка с продавцом или покупателем.</p></div>`}</section>
  </div>
  <div class="conversation-delete-backdrop hidden" id="deleteConversationDialog" role="dialog" aria-modal="true" aria-labelledby="deleteConversationTitle">
   <div class="conversation-delete-card">
    <div class="delete-dialog-icon">⌫</div>
    <h2 id="deleteConversationTitle">Удалить диалог?</h2>
    <p>Переписка исчезнет только из твоего списка. У другого участника она останется.</p>
    <div class="delete-dialog-actions"><button type="button" class="delete-cancel" id="cancelDeleteConversation">Отмена</button><button type="button" class="delete-confirm" id="confirmDeleteConversation">Удалить</button></div>
   </div>
  </div>`;
  // Диалог удаления переносим в body, чтобы он не оставался внутри слоя страницы сообщений.
  const deleteDialogNode=page.querySelector("#deleteConversationDialog");
  if(deleteDialogNode)document.body.appendChild(deleteDialogNode);
  const reviewButton=page.querySelector("#openChatReview");
  if(reviewButton)reviewButton.onclick=async()=>{
   reviewButton.disabled=true;reviewButton.textContent="Проверяем…";
   try{
    const conversationId=selected.conversationId;
    const {data:alreadyReviewed,error:checkError}=await supabaseClient.rpc("has_review_for_conversation",{p_conversation_id:conversationId});
    if(checkError)throw checkError;
    if(alreadyReviewed){reviewButton.textContent="Отзыв уже оставлен";return;}
    const panel=document.createElement("section");panel.className="profile-section chat-review-form";
    panel.innerHTML='<h3>Оставить отзыв о продавце</h3><p class="muted">Оцените общение и результат сделки.</p><form id="chatReviewForm"><label>Оценка<select name="rating" required><option value="5">★★★★★ — Отлично</option><option value="4">★★★★☆ — Хорошо</option><option value="3">★★★☆☆ — Нормально</option><option value="2">★★☆☆☆ — Плохо</option><option value="1">★☆☆☆☆ — Очень плохо</option></select></label><label>Результат сделки<select name="dealStatus"><option value="completed">Сделка состоялась</option><option value="not_completed">Продавец не вышел на связь после договорённости</option></select></label><label>Комментарий<textarea name="comment" maxlength="2000" rows="4" required placeholder="Расскажите о своём опыте…"></textarea></label><p class="small-note" id="chatReviewHint">Отзыв появится в профиле продавца.</p><p class="form-error" id="chatReviewError" role="status"></p><div class="owner-actions"><button class="primary" type="submit">Опубликовать отзыв</button><button class="secondary" type="button" id="cancelChatReview">Отмена</button></div></form>';
    const thread=page.querySelector("#chatThreadPage");thread.parentNode.insertBefore(panel,thread);
    reviewButton.classList.add("hidden");
    panel.querySelector("#cancelChatReview").onclick=()=>{panel.remove();reviewButton.classList.remove("hidden");reviewButton.disabled=false;reviewButton.textContent="★ Оставить отзыв о продавце";};
    panel.querySelector('[name="dealStatus"]').onchange=e=>{panel.querySelector("#chatReviewHint").textContent=e.target.value==="not_completed"?"Выберите этот вариант только если продавец перестал отвечать после договорённости. Минимум 10 символов.":"Отзыв появится в профиле продавца.";};
    panel.querySelector("#chatReviewForm").onsubmit=async e=>{
     e.preventDefault();const form=e.currentTarget,button=form.querySelector('button[type="submit"]'),errorBox=panel.querySelector("#chatReviewError");
     const rating=Number(form.elements.rating.value),dealStatus=form.elements.dealStatus.value,comment=form.elements.comment.value.trim();
     if(!comment||(dealStatus==="not_completed"&&comment.length<10)){errorBox.textContent=dealStatus==="not_completed"?"Опиши ситуацию подробнее — не менее 10 символов.":"Добавь комментарий к отзыву.";return;}
     button.disabled=true;button.textContent="Публикуем…";errorBox.textContent="";
     try{
      const {error}=await supabaseClient.from("reviews").insert({conversation_id:conversationId,listing_id:selected.listing?.id,reviewer_id:u.id,reviewed_user_id:selected.sellerId,rating,comment,deal_status:dealStatus,deal_status_reason:dealStatus==="not_completed"?"seller_unresponsive_after_agreement":null,photo_paths:[]});
      if(error)throw error;
      panel.innerHTML='<b>Отзыв опубликован</b><p class="muted">Спасибо! Отзыв появится в профиле продавца.</p>';
      reviewButton.textContent="Отзыв опубликован";reviewButton.disabled=true;reviewButton.classList.remove("hidden");
     }catch(err){console.error("Review submit failed:",err);errorBox.textContent=err.code==="23505"?"Вы уже оставили отзыв об этой сделке.":(err.message||"Не удалось опубликовать отзыв.");button.disabled=false;button.textContent="Опубликовать отзыв";}
    };
   }catch(err){console.error("Review eligibility check failed:",err);alert("Не удалось открыть форму отзыва: "+(err.message||"ошибка подключения"));reviewButton.disabled=false;reviewButton.textContent="★ Оставить отзыв о продавце";}
  };
  // Голосовые: собственные кнопки Пуск/Стоп и волновая шкала без системного меню.
  page.querySelectorAll(".chat-audio-player").forEach(player=>{
   const audio=player.querySelector("audio"),play=player.querySelector("[data-audio-play]"),stop=player.querySelector("[data-audio-stop]"),time=player.querySelector("[data-audio-time]"),bars=[...player.querySelectorAll(".chat-waveform i")];
   if(!audio||!play||!stop)return;
   const clock=value=>{if(!Number.isFinite(value))return "0:00";const sec=Math.floor(value);return Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0")};
   const update=()=>{play.textContent=audio.paused?"▶":"Ⅱ";play.setAttribute("aria-label",audio.paused?"Воспроизвести":"Пауза");if(time)time.textContent=clock(audio.currentTime)+(Number.isFinite(audio.duration)&&audio.duration>0?" / "+clock(audio.duration):"");const ratio=audio.duration>0?audio.currentTime/audio.duration:0;bars.forEach((bar,index)=>bar.classList.toggle("played",index<ratio*bars.length))};
   play.addEventListener("click",async()=>{try{if(audio.paused)await audio.play();else audio.pause();update()}catch(error){console.error("Audio playback failed:",error);alert("Не удалось воспроизвести голосовое сообщение. Проверь подключение к интернету.")}});
   stop.addEventListener("click",()=>{audio.pause();audio.currentTime=0;update()});
   audio.addEventListener("timeupdate",update);audio.addEventListener("play",update);audio.addEventListener("pause",update);audio.addEventListener("ended",()=>{audio.currentTime=0;update()});audio.addEventListener("loadedmetadata",update);
   update();
  });
  // Действия над сообщением открываются только долгим нажатием (или правым кликом на компьютере).
  const messageRows=[...page.querySelectorAll(".chat-message-row")];
  let holdTimer=null;
  const closeMessageActions=()=>messageRows.forEach(row=>{row.classList.remove("show-actions");(row.querySelector(".chat-message-actions")&&(row.querySelector(".chat-message-actions").hidden=true,row.querySelector(".chat-message-actions").setAttribute("aria-hidden","true")))});
  messageRows.forEach(row=>{
   const start=e=>{
    if(e.target.closest("button,a,audio,input"))return;
    clearTimeout(holdTimer);
    holdTimer=setTimeout(()=>{closeMessageActions();row.classList.add("show-actions");(row.querySelector(".chat-message-actions")&&(row.querySelector(".chat-message-actions").hidden=false,row.querySelector(".chat-message-actions").setAttribute("aria-hidden","false")));if(navigator.vibrate)navigator.vibrate(18)},550);
   };
   const cancel=()=>clearTimeout(holdTimer);
   row.addEventListener("pointerdown",start,{passive:true});
   row.addEventListener("pointerup",cancel);
   row.addEventListener("pointerleave",cancel);
   row.addEventListener("pointercancel",cancel);
   row.addEventListener("contextmenu",e=>{e.preventDefault();cancel();closeMessageActions();row.classList.add("show-actions");(row.querySelector(".chat-message-actions")&&(row.querySelector(".chat-message-actions").hidden=false,row.querySelector(".chat-message-actions").setAttribute("aria-hidden","false")))});
  });
  page.querySelectorAll(".chat-image-link").forEach(link=>link.addEventListener("click",e=>{
   e.preventDefault();
   const imageUrl=link.getAttribute("href");if(!imageUrl)return;
   const viewer=document.createElement("div");
   viewer.className="photo-viewer";
   viewer.setAttribute("role","dialog");viewer.setAttribute("aria-modal","true");viewer.setAttribute("aria-label","Просмотр изображения из сообщения");
   viewer.innerHTML='<button type="button" class="photo-viewer-close" aria-label="Закрыть" style="position:fixed;top:calc(env(safe-area-inset-top, 0px) + 12px);right:12px;z-index:10002;width:46px;height:46px;display:grid;place-items:center;border:2px solid #fff;border-radius:50%;background:#26332f;color:#fff;font-size:32px;line-height:1;cursor:pointer;pointer-events:auto">×</button><div class="photo-viewer-stage"><img alt="Изображение из сообщения"></div>';
   viewer.querySelector("img").src=imageUrl;
   const close=()=>{viewer.remove();document.body.classList.remove("photo-viewer-open");document.removeEventListener("keydown",viewerKeyHandler)};
   const viewerKeyHandler=event=>{if(event.key==="Escape")close()};
   viewer.addEventListener("click",event=>{const closeButton=event.target.closest?.(".photo-viewer-close");if(closeButton){event.preventDefault();event.stopPropagation();close();return}if(event.target===viewer)close()},true);
   document.addEventListener("keydown",viewerKeyHandler);
   document.body.appendChild(viewer);document.body.classList.add("photo-viewer-open");
  }));
  page.addEventListener("click",e=>{if(!e.target.closest(".chat-message-row"))closeMessageActions()},{signal:renderSignal});
  $("messagesBack").onclick=closeMessagesPage;
  const search=page.querySelector("#messageSearch");
  if(search)search.oninput=()=>{const pos=search.selectionStart;messageSearchQuery=search.value;renderMessagesPage();const next=page.querySelector("#messageSearch");next?.focus();next?.setSelectionRange(pos,pos)};
  page.querySelectorAll("[data-message-filter]").forEach(btn=>btn.onclick=()=>{messageReadFilter=btn.dataset.messageFilter;renderMessagesPage()});
  page.querySelectorAll(".chat-preview").forEach(btn=>btn.onclick=()=>{const c=chats.find(x=>x.key===btn.dataset.key);if(c){activeChat={listingId:c.listing?.id||c.last?.listingId||c.conversationId,otherId:c.otherId,conversationId:c.conversationId};mobileChatList=false;renderMessagesPage()}});if(selected){const profileId=selected.otherId||(selected.buyerId===u.id?selected.sellerId:selected.buyerId);page.querySelector(".conversation-profile-link")?.addEventListener("click",()=>{if(profileId)openPublicProfile(profileId,true);else alert("Не удалось определить профиль собеседника.");});}
  const deleteDialog=document.querySelector("#deleteConversationDialog");
  const closeDeleteDialog=()=>{if(deleteDialog)deleteDialog.classList.add("hidden");pendingDeleteConversation=null};
  const cancelDeleteButton=document.querySelector("#cancelDeleteConversation");
  if(cancelDeleteButton)cancelDeleteButton.onclick=e=>{e.preventDefault();e.stopPropagation();closeDeleteDialog()};
  if(deleteDialog)deleteDialog.onclick=e=>{if(e.target===deleteDialog)closeDeleteDialog()};
  page.querySelectorAll("[data-delete-chat]").forEach(btn=>{btn.onclick=e=>{e.preventDefault();e.stopPropagation();pendingDeleteConversation=btn.dataset.deleteChat;if(deleteDialog)deleteDialog.classList.remove("hidden")} });
  page.querySelectorAll("[data-hide-message]").forEach(btn=>btn.onclick=async()=>{
   const id=btn.dataset.hideMessage;btn.disabled=true;
   try{const {error}=await supabaseClient.from("message_hides").insert({user_id:u.id,message_id:id});if(error&&error.code!=="23505")throw error;messages=messages.filter(m=>String(m.id)!==String(id));updateMessageCount();renderMessagesPage()}
   catch(error){console.error("Message hide failed:",error);alert("Не удалось удалить сообщение у тебя.");btn.disabled=false}
  });
  page.querySelectorAll("[data-delete-message]").forEach(btn=>btn.onclick=async()=>{
   const id=btn.dataset.deleteMessage;if(!confirm("Удалить это сообщение у всех участников?"))return;btn.disabled=true;
   try{const targetMessage=messages.find(message=>String(message.id)===String(id));const {error}=await supabaseClient.rpc("delete_message_for_everyone",{p_message_id:id});if(error)throw error;if(targetMessage?.storagePath)await removeChatImage(targetMessage.storagePath,targetMessage.storageBucket||"chat-media");await loadChatData();renderMessagesPage()}
   catch(error){
    console.error("Message delete failed:",{code:error?.code,message:error?.message,details:error?.details,hint:error?.hint});
    let message="Не удалось удалить сообщение у всех. Попробуй ещё раз.";
    if(error?.code==="PGRST202")message="Сервер пока не видит функцию удаления. Обнови страницу через минуту и попробуй снова.";
    else if(error?.code==="42501")message="Недостаточно прав для удаления сообщения. Проверь вход в аккаунт.";
    else if(error?.code==="P0001"&&error?.message)message=error.message;
    else if(/15 minutes|15 минут|only.*own|sender/i.test(error?.message||""))message="Удалить у всех можно только своё сообщение в течение 15 минут после отправки.";
    alert(message);btn.disabled=false;
   }
  });
  const confirmDeleteButton=document.querySelector("#confirmDeleteConversation");
  if(confirmDeleteButton)confirmDeleteButton.onclick=async e=>{
   e.preventDefault();e.stopPropagation();
   const conversationId=pendingDeleteConversation;
   if(!conversationId)return;
   confirmDeleteButton.disabled=true;confirmDeleteButton.textContent="Удаляем…";
   try{
    const {error}=await supabaseClient.from("conversation_hides").insert({user_id:u.id,conversation_id:conversationId});
    if(error&&error.code!=="23505")throw error;
    hiddenConversationIds.add(String(conversationId));
    chatConversations=chatConversations.filter(c=>String(c.id)!==String(conversationId));
    messages=messages.filter(m=>String(m.conversationId)!==String(conversationId));
    if(String(activeChat?.conversationId)===String(conversationId)){activeChat=null;mobileChatList=true}
    updateMessageCount();closeDeleteDialog();renderMessagesPage();
   }catch(err){
    console.error("Conversation hide failed:",{code:err?.code,message:err?.message,details:err?.details});
    alert("Не удалось удалить диалог: "+(err?.message||"ошибка подключения"));
    confirmDeleteButton.disabled=false;confirmDeleteButton.textContent="Удалить";
   }
  };;
  let selectedChatImage=null,selectedChatImagePreviewUrl="";
  const imageInput=page.querySelector("#chatImageInput"),attachButton=page.querySelector("#chatAttachButton"),imagePreview=page.querySelector("#chatImagePreview");
  const clearChatImage=()=>{
   if(selectedChatImagePreviewUrl)URL.revokeObjectURL(selectedChatImagePreviewUrl);
   selectedChatImage=null;selectedChatImagePreviewUrl="";
   if(imagePreview){imagePreview.innerHTML="";imagePreview.classList.add("hidden")}
   if(imageInput)imageInput.value="";
  };
  if(attachButton&&imageInput)attachButton.onclick=()=>imageInput.click();
  if(imageInput)imageInput.onchange=()=>{
   const file=imageInput.files?.[0];if(!file)return;
   if(!["image/jpeg","image/png","image/webp"].includes(file.type)){alert("Выбери изображение JPG, PNG или WebP.");imageInput.value="";return}
   if(file.size>12*1024*1024){alert("Изображение должно быть не больше 12 МБ.");imageInput.value="";return}
   clearChatImage();selectedChatImage=file;selectedChatImagePreviewUrl=URL.createObjectURL(file);
   imagePreview.innerHTML='<img src="'+selectedChatImagePreviewUrl+'" alt="Предпросмотр изображения"><span>'+escapeHtml(file.name)+'</span><button type="button" id="removeChatImage" aria-label="Убрать изображение">×</button>';
   imagePreview.classList.remove("hidden");
   imagePreview.querySelector("#removeChatImage").onclick=clearChatImage;
   imagePreview.querySelector("span").textContent="Фото выбрано · отправляем…";
   const chatForm=$("chatFormPage");
   if(chatForm){const sendButton=chatForm.querySelector('button[type="submit"]');if(typeof chatForm.requestSubmit==="function")chatForm.requestSubmit();else if(sendButton)sendButton.click();}
  };
  const voiceButton=page.querySelector("#chatVoiceButton");
  let voiceRecorder=null,voiceStream=null,voiceChunks=[],voicePressHeld=false,voiceStartPending=false,voiceCancelled=false;
  renderSignal.addEventListener("abort",()=>{voicePressHeld=false;voiceCancelled=true;if(voiceRecorder&&voiceRecorder.state==="recording")voiceRecorder.stop();else if(voiceStream){voiceStream.getTracks().forEach(track=>track.stop());voiceStream=null;voiceRecorder=null;voiceChunks=[]}},{once:true});
  const setVoiceButtonState=(recording)=>{
   if(!voiceButton)return;
   voiceButton.setAttribute("aria-pressed",recording?"true":"false");
   const composer=voiceButton.closest(".chat-composer");if(composer)composer.classList.toggle("is-recording",recording);
   const status=page.querySelector("#chatVoiceStatus");if(status){status.hidden=!recording;status.textContent=recording?"Идёт запись · ← отмена":""}
   voiceButton.title=recording?"Отпустите для отправки · сдвиньте влево для отмены":"Удерживайте, чтобы записать голосовое";
   voiceButton.setAttribute("aria-label",voiceButton.title);
   voiceButton.style.background=recording?"#d94b4b":"#fff";
   voiceButton.style.borderColor=recording?"#d94b4b":"#dfe7e2";
   voiceButton.style.color=recording?"#fff":"#2f7772";
   const icon=voiceButton.querySelector("svg");
   if(icon)icon.innerHTML=recording?'<path d="M4 12h2l2-5 3 10 3-10 2 5h2"></path><circle cx="12" cy="12" r="10"></circle>':'<rect x="9" y="2" width="6" height="12" rx="3"></rect><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"></path>';
  };
  const sendRecordedVoice=async(blob)=>{
   if(!activeChat||!currentUser())return;
   const user=currentUser(),{listingId,otherId}=activeChat;
   let conv=chatConversations.find(x=>String(x.listing_id)===String(listingId)&&((x.buyer_id===user.id&&x.seller_id===otherId)||(x.buyer_id===otherId&&x.seller_id===user.id)));
   if(!conv){
    const listing=listings.find(x=>String(x.id)===String(listingId));
    if(!listing||listing.ownerId!==otherId)throw new Error("Не удалось подтвердить продавца этого объявления.");
    const {data,error}=await supabaseClient.from("conversations").insert({listing_id:listingId,buyer_id:user.id,seller_id:otherId}).select("id,listing_id,buyer_id,seller_id,created_at").single();
    if(error&&error.code==="23505"){
     const found=await supabaseClient.from("conversations").select("id,listing_id,buyer_id,seller_id,created_at").eq("listing_id",listingId).eq("buyer_id",user.id).single();
     if(found.error)throw found.error;conv=found.data;
    }else if(error)throw error;else conv=data;
   }
   const uploaded=await uploadChatAudio(blob,user.id,conv.id);
   try{
    const body=CHAT_AUDIO_PREFIX+JSON.stringify({path:uploaded.path});
    const {error}=await supabaseClient.from("messages").insert({conversation_id:conv.id,sender_id:user.id,body});
    if(error)throw error;
   }catch(error){if(uploaded.path)await supabaseClient.storage.from("chat-media").remove([uploaded.path]);throw error}
   await loadChatData();activeChat={listingId,otherId,conversationId:conv.id};mobileChatList=false;renderMessagesPage();
  };
  const stopVoiceRecording=(cancel=false)=>{
   voicePressHeld=false;
   if(cancel)voiceCancelled=true;
   if(voiceRecorder&&voiceRecorder.state==="recording")voiceRecorder.stop();
  };
  const startVoiceRecording=async()=>{
   if(voiceStartPending||voiceRecorder||!voicePressHeld)return;
   if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){voicePressHeld=false;alert("Запись голосовых сообщений не поддерживается этим браузером. Открой сайт по защищённому HTTPS-соединению.");return}
   voiceStartPending=true;
   try{
    voiceStream=await navigator.mediaDevices.getUserMedia({audio:true});
    if(!voicePressHeld){voiceStream.getTracks().forEach(track=>track.stop());voiceStream=null;voiceRecorder=null;voiceChunks=[];setVoiceButtonState(false);return}
    const mimeTypes=["audio/webm;codecs=opus","audio/ogg;codecs=opus","audio/mp4"];
    const mimeType=mimeTypes.find(type=>MediaRecorder.isTypeSupported(type));
    voiceRecorder=mimeType?new MediaRecorder(voiceStream,{mimeType}):new MediaRecorder(voiceStream);
    voiceChunks=[];voiceCancelled=false;
    voiceRecorder.ondataavailable=event=>{if(event.data&&event.data.size)voiceChunks.push(event.data)};
    voiceRecorder.onerror=()=>{alert("Не удалось записать голосовое сообщение.");if(voiceStream)voiceStream.getTracks().forEach(track=>track.stop());voiceStream=null;voiceRecorder=null;voiceChunks=[];setVoiceButtonState(false)};
    voiceRecorder.onstop=async()=>{
     const recorder=voiceRecorder;
     const blob=new Blob(voiceChunks,{type:recorder?.mimeType||mimeType||"audio/webm"});
     const wasCancelled=voiceCancelled;
     if(voiceStream)voiceStream.getTracks().forEach(track=>track.stop());
     voiceStream=null;voiceRecorder=null;voiceChunks=[];voiceCancelled=false;setVoiceButtonState(false);
     if(wasCancelled||!blob.size)return;
     voiceButton.disabled=true;
     try{await sendRecordedVoice(blob)}
     catch(error){console.error("Voice message send failed:",error);alert("Не удалось отправить голосовое: "+(error.message||"проверь подключение и доступ к хранилищу."))}
     finally{const button=page.querySelector("#chatVoiceButton");if(button)button.disabled=false}
    };
    voiceRecorder.start();setVoiceButtonState(true);
    if(!voicePressHeld)stopVoiceRecording(voiceCancelled);
   }catch(error){if(voiceStream)voiceStream.getTracks().forEach(track=>track.stop());voiceStream=null;voiceRecorder=null;setVoiceButtonState(false);console.error("Microphone access failed:",error);if(voicePressHeld)alert(error.name==="NotAllowedError"?"Разреши доступ к микрофону в браузере.":"Не удалось включить микрофон. Проверь разрешение браузера.");voicePressHeld=false}
   finally{voiceStartPending=false}
  };
  if(voiceButton){
   let activeTouchId=null,touchStartX=0,touchStartY=0,touchSwipeCancelled=false;
   voiceButton.addEventListener("touchstart",event=>{
    if(event.changedTouches.length!==1||voiceButton.disabled||voicePressHeld)return;
    event.preventDefault();
    const t=event.changedTouches[0];activeTouchId=t.identifier;touchStartX=t.clientX;touchStartY=t.clientY;touchSwipeCancelled=false;voicePressHeld=true;voiceCancelled=false;
    void startVoiceRecording();
   },{passive:false,signal:renderSignal});
   document.addEventListener("touchmove",event=>{
    if(activeTouchId===null)return;
    const t=Array.from(event.changedTouches).find(x=>x.identifier===activeTouchId);if(!t)return;
    const dx=t.clientX-touchStartX,dy=t.clientY-touchStartY;
    if(dx< -70&&Math.abs(dx)>Math.abs(dy)*1.15&&!touchSwipeCancelled){
     touchSwipeCancelled=true;stopVoiceRecording(true);
     const status=page.querySelector("#chatVoiceStatus");if(status){status.hidden=false;status.textContent="Запись отменена"}
    }
    if(Math.abs(dx)>8||Math.abs(dy)>8)event.preventDefault();
   },{passive:false,signal:renderSignal});
   document.addEventListener("touchend",event=>{
    if(activeTouchId===null)return;
    const t=Array.from(event.changedTouches).find(x=>x.identifier===activeTouchId);if(!t)return;
    activeTouchId=null;
    if(!touchSwipeCancelled)stopVoiceRecording(false);
    else{voicePressHeld=false;if(voiceRecorder&&voiceRecorder.state==="recording")voiceRecorder.stop()}
   },{passive:false,signal:renderSignal});
   document.addEventListener("touchcancel",event=>{
    if(activeTouchId===null)return;
    const t=Array.from(event.changedTouches).find(x=>x.identifier===activeTouchId);if(!t)return;
    activeTouchId=null;stopVoiceRecording(true);
   },{passive:true,signal:renderSignal});
   let activeVoicePointerId=null;
   voiceButton.onpointerdown=event=>{
    // Touch is handled only by touchstart/touchend below; avoid duplicate
    // pointer events that make Android finish the recording immediately.
    if(event.pointerType==="touch")return;
    if(event.button!==undefined&&event.button!==0)return;
    if(voiceButton.disabled||voicePressHeld)return;
    event.preventDefault();activeVoicePointerId=event.pointerId;voicePressHeld=true;voiceCancelled=false;void startVoiceRecording();
   };
   document.addEventListener("pointerup",event=>{if(activeVoicePointerId!==event.pointerId)return;activeVoicePointerId=null;stopVoiceRecording(false)},{signal:renderSignal});
   document.addEventListener("pointercancel",event=>{if(activeVoicePointerId!==event.pointerId)return;activeVoicePointerId=null;stopVoiceRecording(true)},{signal:renderSignal});
   voiceButton.oncontextmenu=event=>event.preventDefault();
   voiceButton.onclick=event=>event.preventDefault();
   voiceButton.onkeydown=event=>{if((event.code==="Space"||event.code==="Enter")&&!event.repeat){event.preventDefault();voicePressHeld=true;voiceCancelled=false;void startVoiceRecording()}};
   voiceButton.onkeyup=event=>{if(event.code==="Space"||event.code==="Enter"){event.preventDefault();stopVoiceRecording(false)}};
   voiceButton.onblur=()=>{if(voicePressHeld&&activeTouchId===null&&activeVoicePointerId===null)stopVoiceRecording(false)};
  };
  const form=$("chatFormPage");if(form)form.onsubmit=async e=>{
   e.preventDefault();const field=$("chatInputPage"),value=field.value.trim(),imageFile=selectedChatImage;if((!value&&!imageFile)||!activeChat)return;
   const submit=form.querySelector('button[type="submit"]'),attach=page.querySelector("#chatAttachButton");submit.disabled=true;if(attach)attach.disabled=true;
   let uploadedImage=null;
   try{
    const {listingId,otherId}=activeChat;
    let conv=chatConversations.find(c=>String(c.listing_id)===String(listingId)&&((c.buyer_id===u.id&&c.seller_id===otherId)||(c.buyer_id===otherId&&c.seller_id===u.id)));
    if(!conv){
     const listing=listings.find(x=>String(x.id)===String(listingId));
     if(!listing||listing.ownerId!==otherId)throw new Error("Не удалось подтвердить продавца этого объявления.");
     const {data,error}=await supabaseClient.from("conversations").insert({listing_id:listingId,buyer_id:u.id,seller_id:otherId}).select("id,listing_id,buyer_id,seller_id,created_at").single();
     if(error&&error.code==="23505"){
      const found=await supabaseClient.from("conversations").select("id,listing_id,buyer_id,seller_id,created_at").eq("listing_id",listingId).eq("buyer_id",u.id).single();
      if(found.error)throw found.error;conv=found.data;
     }else if(error)throw error;else conv=data;
    }
    let body=value;
    if(imageFile){
     uploadedImage=await uploadChatImage(imageFile,u.id,conv.id);
     body=CHAT_IMAGE_PREFIX+JSON.stringify({path:uploadedImage.path,caption:value});
    }
    const {error}=await supabaseClient.from("messages").insert({conversation_id:conv.id,sender_id:u.id,body});
    if(error)throw error;
    field.value="";clearChatImage();await loadChatData();activeChat={listingId,otherId,conversationId:conv.id};mobileChatList=false;renderMessagesPage();
   }catch(err){if(uploadedImage?.path)await removeChatImage(uploadedImage.path);console.error("Message send failed:",err);alert("Не удалось отправить сообщение: "+(err.message||"проверь подключение и права доступа."));}
   finally{const b=$("chatFormPage")?.querySelector('button[type="submit"]');if(b)b.disabled=false;const a=page.querySelector("#chatAttachButton");if(a)a.disabled=false;}
  };
  const back=$("backToDialogs");if(back)back.onclick=()=>{mobileChatList=true;renderMessagesPage()};
  const thread=$("chatThreadPage");if(thread)thread.scrollTop=thread.scrollHeight;
 }
function renderChatMessage(m,u){
 const deleted=Boolean(m.deletedAt);
 const image=!deleted&&m.imageUrl?'<a class="chat-image-link" href="'+escapeHtml(m.imageUrl)+'" aria-label="Открыть изображение"><img class="chat-message-image" src="'+escapeHtml(m.imageUrl)+'" alt="Изображение в сообщении" loading="lazy"></a>':"";
 const audio=!deleted&&m.audioUrl?'<div class="chat-audio-player"><button type="button" class="chat-audio-control" data-audio-play aria-label="Воспроизвести">▶</button><button type="button" class="chat-audio-control stop" data-audio-stop aria-label="Остановить">■</button><div class="chat-audio-track"><div class="chat-waveform" aria-hidden="true"><i style="height:7px"></i><i style="height:12px"></i><i style="height:18px"></i><i style="height:10px"></i><i style="height:22px"></i><i style="height:14px"></i><i style="height:8px"></i><i style="height:17px"></i><i style="height:25px"></i><i style="height:13px"></i><i style="height:9px"></i><i style="height:20px"></i><i style="height:15px"></i><i style="height:24px"></i><i style="height:11px"></i><i style="height:7px"></i><i style="height:18px"></i><i style="height:26px"></i><i style="height:13px"></i><i style="height:9px"></i><i style="height:21px"></i><i style="height:15px"></i><i style="height:23px"></i><i style="height:10px"></i><i style="height:7px"></i><i style="height:17px"></i><i style="height:24px"></i><i style="height:12px"></i><i style="height:19px"></i><i style="height:8px"></i><i style="height:14px"></i><i style="height:21px"></i></div><span class="chat-audio-time" data-audio-time>0:00</span></div><audio class="chat-message-audio" preload="metadata" src="'+escapeHtml(m.audioUrl)+'"></audio></div>':"";
 const caption=deleted?'<div class="chat-message-deleted">'+(m.deletedBy===u.id?"Вы удалили сообщение":"Собеседник удалил сообщение")+'</div>':(m.text?'<div class="chat-message-text" style="font-family:RyadomGolos,Arial,sans-serif!important;font-weight:400">'+escapeHtml(m.text)+'</div>':"");
 const time=new Date(m.createdAt).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
 const receipt=!deleted&&m.fromId===u.id?' · '+(m.readAt?"Прочитано":"Не прочитано"):"";
 const canDeleteForAll=!deleted&&m.fromId===u.id&&(Date.now()-m.createdAt)<=15*60*1000;
 const actions=deleted?"":'<div hidden class="chat-message-actions" aria-hidden="true"><button type="button" data-hide-message="'+escapeHtml(m.id)+'">Удалить у меня</button>'+(canDeleteForAll?'<button type="button" data-delete-message="'+escapeHtml(m.id)+'">Удалить у всех</button>':"")+'</div>';
 return '<div class="chat-message-row '+(m.fromId===u.id?"mine":"theirs")+(deleted?" is-deleted":"")+'" data-message-row="'+escapeHtml(m.id)+'"><div class="chat-bubble '+(m.fromId===u.id?"mine":"theirs")+(deleted?" deleted":"")+'">'+image+audio+caption+'<small style="font-family:RyadomGolos,Arial,sans-serif!important;font-weight:400">'+time+receipt+'</small></div>'+actions+'</div>';
}
function renderConversation(c,u){
 const otherId=c.buyer_id===u.id?c.seller_id:c.buyer_id;
 const listingId=c.listing_id;
 const thread=messages.filter(m=>m.conversationId===c.conversationId).sort((a,b)=>a.createdAt-b.createdAt);
 const other=c.other||users.find(x=>x.id===otherId),listing=c.listing||listings.find(x=>String(x.id)===String(listingId));
 return `<div class="conversation-head"><button class="back-to-dialogs" id="backToDialogs">← Диалоги</button><button type="button" class="conversation-profile-link" aria-label="Открыть профиль пользователя"><span class="chat-avatar large">${escapeHtml((other?.name||"П").trim().charAt(0).toUpperCase())}</span><span class="conversation-profile-copy"><b>${escapeHtml(other?.name||"Пользователь")}</b><small>Открыть профиль</small></span></button></div><div class="conversation-listing">Объявление: <b>${escapeHtml(listing?.title||"Объявление удалено")}</b></div>${c.buyerId===u.id&&thread.some(m=>m.fromId===u.id&&!m.deletedAt)?'<div class="chat-review-entry"><button type="button" class="secondary full" id="openChatReview">★ Оставить отзыв о продавце</button><p class="small-note">Можно оценить продавца после общения.</p></div>':""}<div class="chat-thread" id="chatThreadPage">${thread.length?thread.map(m=>renderChatMessage(m,u)).join(""):`<p class="messages-empty">Начни переписку — напиши первое сообщение.</p>`}</div><form id="chatFormPage" class="chat-form"><div id="chatImagePreview" class="chat-image-preview hidden"></div><div class="chat-composer"><button type="button" class="chat-attach-button" id="chatAttachButton" aria-label="Прикрепить изображение" title="Прикрепить изображение"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.4 11.1 12 20.5a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg></button><input id="chatImageInput" type="file" accept="image/jpeg,image/png,image/webp" hidden><input id="chatInputPage" maxlength="1000" placeholder="Напиши сообщение…" autocomplete="off"><button class="primary" type="submit">Отправить</button><button type="button" id="chatVoiceButton" aria-label="Записать голосовое сообщение" title="Записать голосовое сообщение"><svg id="chatVoiceIcon" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"></rect><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"></path></svg></button><span id="chatVoiceStatus" class="chat-voice-status" role="status" aria-live="polite" hidden>Идёт запись</span></div></form><p class="small-note">Сообщения сохраняются в защищённой базе и доступны обоим участникам.</p>`;
}
async function openMessages(){safeSessionSet('ryadom_last_page','messages');if(!currentUser()){openAccount();return}$("notificationsPage").classList.add("hidden");activeChat=null;mobileChatList=true;document.body.classList.add("messages-open");$("messagesPage").classList.remove("hidden");try{await loadChatData();const requestedConversation=new URLSearchParams(location.search).get("conversationId");if(requestedConversation){const c=chatConversations.find(x=>String(x.id)===String(requestedConversation));if(c){const u=currentUser();activeChat={listingId:String(c.listing_id),otherId:c.buyer_id===u.id?c.seller_id:c.buyer_id,conversationId:c.id};mobileChatList=false;}}renderMessagesPage()}catch(e){console.error("Chat load failed:",e);$("messagesPage").innerHTML='<p class="messages-empty">Не удалось загрузить сообщения: '+escapeHtml(e.message||"ошибка подключения")+'</p>';}}
async function openChat(listingId,otherId){
 const u=currentUser();if(!u){openAccount();return}
 if(!listingId){alert("Не удалось определить объявление.");return}
 document.body.classList.add("messages-open");$("messagesPage").classList.remove("hidden");
 $("messagesPage").innerHTML='<div class="messages-empty">Открываем переписку…</div>';
 try{
  // Источник истины — строка объявления в Supabase, а не локальный кеш браузера.
  const {data:row,error:listingError}=await supabaseClient.from("listings")
   .select("id,owner_id,title,status").eq("id",listingId).maybeSingle();
  if(listingError)throw new Error("Не удалось проверить объявление: "+listingError.message);
  if(!row)throw new Error("Объявление не найдено или недоступно.");
  const sellerId=row.owner_id;
  if(!sellerId)throw new Error("У объявления не определён продавец.");
  if(String(sellerId)===String(u.id))throw new Error("Это твоё объявление. Написать самому себе нельзя.");
  if(row.status!=="published")throw new Error("Объявление ещё не опубликовано, поэтому написать продавцу пока нельзя.");
  let listing=listings.find(x=>String(x.id)===String(listingId));
  if(listing){listing.ownerId=sellerId;listing.status=row.status;listing.title=row.title}
  else{listing=listingFromRow({...row,photo_urls:[]});listings.push(listing)}
  await ensureChatProfile();
  await loadChatData();
  let conv=chatConversations.find(c=>String(c.listing_id)===String(listingId)&&c.buyer_id===u.id&&c.seller_id===sellerId)
   ||chatConversations.find(c=>String(c.listing_id)===String(listingId)&&c.buyer_id===sellerId&&c.seller_id===u.id);
  if(!conv){
   const {data,error}=await supabaseClient.from("conversations")
    .insert({listing_id:listingId,buyer_id:u.id,seller_id:sellerId})
    .select("id,listing_id,buyer_id,seller_id,created_at").single();
   if(error&&error.code==="23505"){
    const found=await supabaseClient.from("conversations").select("id,listing_id,buyer_id,seller_id,created_at")
     .eq("listing_id",listingId).eq("buyer_id",u.id).maybeSingle();
    if(found.error)throw found.error;
    conv=found.data;
   }else if(error)throw error;else conv=data;
  }
  if(!conv)throw new Error("Диалог не появился в базе данных.");
  chatConversations=[conv,...chatConversations.filter(c=>c.id!==conv.id)];
  const otherName=users.find(x=>x.id===sellerId)?.name||"Пользователь";
  if(!users.some(x=>x.id===sellerId))users.push({id:sellerId,name:otherName,email:"",phone:"",avatar:""});
  activeChat={listingId:String(listingId),otherId:sellerId,conversationId:conv.id};
  mobileChatList=false;
  renderMessagesPage();
 }catch(e){
  console.error("Chat open failed:",e);
  $("messagesPage").innerHTML='<div class="messages-empty">Не удалось открыть чат: '+escapeHtml(e.message||"ошибка доступа")+'</div>';
 }
}
function closeMessagesPage(){stopChatRenderListeners();document.body.classList.remove("messages-open");$("messagesPage").classList.add("hidden");activeChat=null;mobileChatList=false;showHomePage()}

function openForm(item=null){
 stopChatRenderListeners();
 if(!currentUser()){openAccount();return}
 // Нижнее меню выносим из контейнеров страниц, чтобы оно не скрывалось и не перекрывалось формой создания.
 const bottomNav=$('mobileBottomNav');
 if(bottomNav&&bottomNav.parentElement!==document.body)document.body.appendChild(bottomNav);
 safeSessionSet('ryadom_last_page','create');
 $("profilePage").classList.add("hidden");$("settingsPage").classList.add("hidden");$("messagesPage").classList.add("hidden");$("notificationsPage").classList.add("hidden");
 document.body.classList.remove("messages-open");
 $("wrap").classList.add("subpage-hidden");
 const createPage=$("formModal");
 createPage.classList.remove("modal");
 createPage.classList.add("create-page");
 createPage.querySelector(".modal-card")?.classList.replace("modal-card","create-page-content");
 setMobileNavActive("create");
 window.scrollTo({top:0,behavior:"instant"});
 editingId=item?item.id:"";
 formExistingPhotos=getListingPhotos(item||{}).map((url,index)=>({key:"old:"+index,url}));
 formSelectedFiles=[];formMainPhotoKey=formExistingPhotos[0]?.key||"";
 $("listingForm").reset();$("editingId").value=editingId;$("formError").textContent="";
 $("titleInput").value=item?.title||"";$("priceInput").value=item?.price??"";$("categoryInput").value=item?.category||"Электроника";
 populateListingSubcategories(item?.subcategory||"");
 const city=item?.city||"";const knownCity=CHUVASHIA_CITIES.find(c=>c.toLocaleLowerCase("ru-RU")===city.toLocaleLowerCase("ru-RU"));
 $("citySelect").value=knownCity|| (city?"__custom__":"");$("cityOtherInput").value=knownCity?"":city;$("cityOtherInput").classList.toggle("hidden",!!knownCity||!city);$("cityOtherInput").required=!knownCity&&!!city;
 $("descriptionInput").value=item?.description||"";$("photoInput").required=false;$("photoInput").value="";
 renderListingPhotoManager();if($("photoUploadStatus"))$("photoUploadStatus").textContent="";
 $("formModal").querySelector(".eyebrow").textContent=item?"РЕДАКТИРОВАНИЕ":"НОВОЕ ОБЪЯВЛЕНИЕ";$("formModal").querySelector("h2").textContent=item?"Измени объявление":"Что продаёшь или предлагаешь?";$("listingForm").querySelector("button[type=submit]").textContent=item?"Сохранить изменения":"Опубликовать объявление";$("formModal").classList.remove("hidden")
}
function closeForm(){
 const createPage=$("formModal");
 createPage.classList.add("hidden");
 createPage.classList.remove("create-page","modal");
 createPage.classList.add("modal");
 createPage.querySelector(".create-page-content")?.classList.replace("create-page-content","modal-card");
 editingId="";formExistingPhotos=[];formSelectedFiles=[];formMainPhotoKey="";formPreviewUrls.forEach(url=>URL.revokeObjectURL(url));formPreviewUrls=[];
 showHomePage();
}
function renderListingPhotoManager(){
 const box=$("photoManager");if(!box)return;
 formPreviewUrls.forEach(url=>URL.revokeObjectURL(url));formPreviewUrls=[];
 const entries=[...formExistingPhotos.map((p,index)=>({...p,name:"Сохранённое фото "+(index+1)})),...formSelectedFiles.map((file,index)=>{const url=URL.createObjectURL(file);formPreviewUrls.push(url);return {key:"new:"+index,url,name:file.name||("Фотография "+(index+1))};})];
 const count=$("photoManagerCount");if(count)count.textContent="Выбрано "+entries.length+" из 10 фотографий";
 if(!entries.length){box.innerHTML='<div class="photo-manager-empty"><span class="photo-empty-icon" aria-hidden="true">▧</span><strong>Здесь появятся ваши фотографии</strong><span>Добавьте до 10 снимков — первое фото станет обложкой объявления.</span></div>';return;}
 box.innerHTML='<div class="photo-manager-grid">'+entries.map((p,index)=>'<div class="photo-manager-item '+(p.key===formMainPhotoKey?"is-main":"")+'"><img src="'+escapeHtml(p.url)+'" alt="Фотография '+(index+1)+'"><span class="photo-manager-number">'+(index+1)+'</span>'+(p.key===formMainPhotoKey?'<span class="photo-manager-main-label">Главное</span>':'')+'<button type="button" class="photo-edit-trigger" aria-label="Действия с фотографией '+(index+1)+'" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg></button><input class="photo-replace-input" type="file" accept="image/jpeg,image/png,image/webp" data-photo-replace="'+p.key+'"><div class="photo-manager-actions"><button type="button" data-photo-replace-button="'+p.key+'">Изменить</button><button type="button" data-photo-main="'+p.key+'" '+(p.key===formMainPhotoKey?"disabled":"")+'>'+(p.key===formMainPhotoKey?"Главное фото":"Сделать главной")+'</button><button type="button" class="photo-manager-remove" data-photo-remove="'+p.key+'">Удалить</button></div></div>').join("")+'</div><p class="small-note">Нажмите на карандаш, чтобы изменить фото, сделать его главным или удалить.</p>';
 box.querySelectorAll(".photo-edit-trigger").forEach(button=>button.onclick=()=>{const card=button.closest(".photo-manager-item");const opened=card.classList.toggle("photo-actions-open");button.setAttribute("aria-expanded",String(opened));});
 box.querySelectorAll("[data-photo-replace-button]").forEach(button=>button.onclick=()=>{const input=box.querySelector('[data-photo-replace="'+button.dataset.photoReplace+'"]');if(input)input.click()});
 box.querySelectorAll("[data-photo-replace]").forEach(input=>input.onchange=()=>{const file=input.files&&input.files[0];if(!file)return;const key=input.dataset.photoReplace;if(!["image/jpeg","image/png","image/webp"].includes(file.type)){alert("Поддерживаются фотографии JPG, PNG и WebP.");input.value="";return;}if(key.startsWith("old:")){formExistingPhotos=formExistingPhotos.filter(p=>p.key!==key);formSelectedFiles.push(file);const newKey="new:"+(formSelectedFiles.length-1);if(formMainPhotoKey===key)formMainPhotoKey=newKey;}else{const index=Number(key.slice(4));if(index>=0&&index<formSelectedFiles.length)formSelectedFiles[index]=file;}renderListingPhotoManager();});
 box.querySelectorAll("[data-photo-main]").forEach(button=>button.onclick=()=>{formMainPhotoKey=button.dataset.photoMain;renderListingPhotoManager()});
 box.querySelectorAll("[data-photo-remove]").forEach(button=>button.onclick=()=>{
  const key=button.dataset.photoRemove;
  if(key.startsWith("old:"))formExistingPhotos=formExistingPhotos.filter(p=>p.key!==key);
  else {
   const removedIndex=Number(key.slice(4));
   formSelectedFiles=formSelectedFiles.filter((_,i)=>i!==removedIndex);
   if(formMainPhotoKey===key)formMainPhotoKey=formExistingPhotos[0]?.key||(formSelectedFiles.length?"new:0":"");
   else if(formMainPhotoKey.startsWith("new:")){const mainIndex=Number(formMainPhotoKey.slice(4));if(mainIndex>removedIndex)formMainPhotoKey="new:"+(mainIndex-1);}
  }
  if(key.startsWith("old:")&&formMainPhotoKey===key)formMainPhotoKey=formExistingPhotos[0]?.key||(formSelectedFiles.length?"new:0":"");
  renderListingPhotoManager();
 });
}
$("photoInput").addEventListener("change",()=>{
 const incoming=Array.from($("photoInput").files||[]);
 const total=formExistingPhotos.length+formSelectedFiles.length+incoming.length;
 if(total>10){$("formError").textContent=`Можно добавить не больше 10 фотографий. Сейчас выбрано: ${formExistingPhotos.length+formSelectedFiles.length}.`; $("photoInput").value="";return;}
 $("formError").textContent="";formSelectedFiles.push(...incoming);$("photoInput").value="";
 if(!formMainPhotoKey&&formSelectedFiles.length)formMainPhotoKey="new:0";
 renderListingPhotoManager();if($("photoUploadStatus"))$("photoUploadStatus").textContent=formSelectedFiles.length?"Файлы выбраны. Загрузка начнётся после нажатия «Опубликовать объявление».":"";
});
function loadTurnstileScript(){
 if(window.turnstile)return Promise.resolve();
 if(turnstileLoading)return turnstileLoading;
 turnstileLoading=new Promise((resolve,reject)=>{
  const existing=document.querySelector('script[data-turnstile-script]');
  if(existing){existing.addEventListener("load",resolve,{once:true});existing.addEventListener("error",reject,{once:true});return;}
  const script=document.createElement("script");script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";script.async=true;script.defer=true;script.dataset.turnstileScript="1";script.onload=resolve;script.onerror=()=>reject(new Error("Не удалось загрузить защиту Cloudflare. Проверь интернет."));document.head.appendChild(script);
 });
 return turnstileLoading;
}
async function mountTurnstile(){
 const host=$("turnstileWidget");if(!host)return;
 turnstileToken="";
 try{
  await loadTurnstileScript();
  if(!$("turnstileWidget"))return;
  if(turnstileWidgetId!==null){try{window.turnstile.remove(turnstileWidgetId)}catch(e){}turnstileWidgetId=null;}
  turnstileWidgetId=window.turnstile.render($("turnstileWidget"),{
   sitekey:TURNSTILE_SITE_KEY,
   callback:token=>{turnstileToken=token;const note=$("turnstileNote");if(note)note.textContent="Проверка пройдена.";},
   "expired-callback":()=>{turnstileToken="";const note=$("turnstileNote");if(note)note.textContent="Проверка истекла. Пройди её ещё раз.";},
   "error-callback":()=>{turnstileToken="";const note=$("turnstileNote");if(note)note.textContent="Не удалось выполнить проверку. Обнови страницу.";}
  });
 }catch(err){const note=$("turnstileNote");if(note)note.textContent=err.message||"Защита не загрузилась.";}
}
function resetTurnstile(){
 turnstileToken="";
 if(turnstileWidgetId!==null&&window.turnstile){try{window.turnstile.reset(turnstileWidgetId)}catch(e){}}
 const note=$("turnstileNote");if(note)note.textContent="Подтверди проверку, чтобы продолжить.";
}
function showPasswordRecoveryForm(){
 $("profilePage").classList.remove("hidden");
 $("accountContent").innerHTML=`<p class="eyebrow">АККАУНТ РЯДОМ</p><h2>Новый пароль</h2><p class="small-note">Не менее 8 символов: заглавная и строчная латинские буквы, а также цифра.</p><form id="passwordRecoveryForm"><label>Новый пароль<input id="newPassword" type="password" minlength="8" autocomplete="new-password" required placeholder="Придумай надёжный пароль"></label><label>Повтори пароль<input id="repeatPassword" type="password" minlength="8" autocomplete="new-password" required placeholder="Повтори новый пароль"></label><p class="form-error" id="passwordRecoveryError"></p><button class="primary full" type="submit">Сохранить новый пароль</button></form>`;
 addPasswordEye($("newPassword"));addPasswordEye($("repeatPassword"));
 $("passwordRecoveryForm").onsubmit=async e=>{
  e.preventDefault();
  const errorBox=$("passwordRecoveryError"),button=$("passwordRecoveryForm").querySelector('button[type="submit"]');
  const password=$("newPassword").value,repeat=$("repeatPassword").value;
  errorBox.textContent="";
  if(password.length<8||!/[a-z]/.test(password)||!/[A-Z]/.test(password)||!/[0-9]/.test(password)){errorBox.textContent="Пароль должен содержать не менее 8 символов, строчную и заглавную латинские буквы и цифру.";return;}
  if(password!==repeat){errorBox.textContent="Пароли не совпадают.";return;}
  button.disabled=true;button.textContent="Сохраняем…";
  try{
   const {error}=await supabaseClient.auth.updateUser({password});
   if(error)throw error;
   $("accountContent").innerHTML='<p class="eyebrow">ГОТОВО</p><h2>Пароль изменён</h2><p class="small-note">Новый пароль сохранён. Теперь можно продолжить работу с аккаунтом.</p><button class="primary full" id="recoveryDone" type="button">Продолжить</button>';
   $("recoveryDone").onclick=()=>{$("profilePage").classList.add("hidden");renderAccount();};
  }catch(err){
   errorBox.textContent=err.message||"Не удалось изменить пароль. Запроси новое письмо.";
   button.disabled=false;button.textContent="Сохранить новый пароль";
  }
 };
}
async function renderReviewModeration(){
 if(!isModerator||!authUser)return;
 $("profilePage").classList.remove("hidden");
 $("accountContent").innerHTML='<p class="eyebrow">МОДЕРАЦИЯ</p><h2>Проверка отзывов</h2><p class="muted">Загружаем подозрительные отзывы…</p><button class="secondary full" id="backToProfile">Назад в профиль</button>';
 $("backToProfile").onclick=()=>renderAccount();
 try{
  const {data:flags,error}=await supabaseClient.rpc("get_review_moderation_queue");
  if(error)throw error;
  const rows=flags||[];
  const reviewIds=[...new Set(rows.map(x=>x.review_id).filter(Boolean))];
  const reviews=reviewIds.length
   ?await fetchRpcRowsInBatches("get_review_moderation_details","p_review_ids",reviewIds)
   :[];
  const reviewMap=new Map(reviews.map(r=>[r.id,r]));
  $("accountContent").innerHTML='<p class="eyebrow">МОДЕРАЦИЯ</p><h2>Проверка отзывов ('+rows.length+')</h2><p class="muted">Это сигналы риска, а не доказательство накрутки. Отзывы остаются опубликованными, пока модератор не примет решение.</p><div id="reviewModerationItems"></div><button class="secondary full" id="backToProfile">Назад в профиль</button>';
  $("backToProfile").onclick=()=>renderAccount();
  const list=$("reviewModerationItems");
  if(!rows.length){list.innerHTML='<div class="profile-section profile-empty-state"><b>Подозрительных отзывов пока нет</b><p>Когда автоматическая проверка найдёт риск, он появится здесь.</p></div>';return;}
  rows.forEach(flag=>{
   const review=reviewMap.get(flag.review_id);
   const reasons=(flag.risk_reasons||[]).map(reason=>({new_reviewer_account:"Аккаунт автора создан менее 7 дней назад",many_reviews_for_seller_in_24h:"Продавец получил не менее 3 отзывов за 24 часа"}[reason]||reason));
   const card=document.createElement("article");card.className="report-card review-risk-card";
   const photos=Array.isArray(review?.photo_paths)?review.photo_paths:[];
   const photoHtml=photos.map(path=>{
    const {data}=supabaseClient.storage.from("review-photos").getPublicUrl(path);
    return '<a href="'+escapeHtml(data.publicUrl)+'" target="_blank" rel="noopener"><img src="'+escapeHtml(data.publicUrl)+'" alt="Фото из отзыва"></a>';
   }).join("");
   card.innerHTML='<div class="report-card-head"><b>'+("★".repeat(Number(flag.rating)||0))+' ('+escapeHtml(flag.rating)+'/5)</b><span class="report-status">Нужна проверка</span></div><p>'+escapeHtml(review?.comment||"Без текста")+'</p><ul>'+reasons.map(x=>'<li>'+escapeHtml(x)+'</li>').join("")+'</ul><div class="review-risk-photos">'+photoHtml+'</div><small>Отзыв: '+escapeHtml(new Date(flag.review_created_at).toLocaleString("ru-RU"))+'</small><p class="muted">ID автора: '+escapeHtml(flag.reviewer_id)+'<br>ID продавца: '+escapeHtml(flag.seller_id)+'</p><div class="report-actions"><button type="button" class="secondary" data-risk-status="checked">Проверено — нарушений нет</button><button type="button" class="danger" data-risk-status="dismissed">Отклонить сигнал</button></div>';
   card.querySelectorAll("button[data-risk-status]").forEach(btn=>btn.onclick=async()=>{
    const status=btn.dataset.riskStatus;btn.disabled=true;btn.textContent="Сохраняем…";
    try{
     const {error}=await supabaseClient.rpc("moderate_review_risk_flag",{p_flag_id:flag.flag_id,p_status:status});
     if(error)throw error;
     await renderReviewModeration();
    }catch(err){alert("Не удалось сохранить решение: "+(err.message||"ошибка"));btn.disabled=false;btn.textContent=status==="checked"?"Проверено — нарушений нет":"Отклонить сигнал";}
   });
   list.appendChild(card);
  });
 }catch(err){
  $("accountContent").innerHTML='<p class="eyebrow">МОДЕРАЦИЯ</p><h2>Проверка отзывов</h2><p class="form-error">Не удалось загрузить очередь: '+escapeHtml(err.message||"ошибка")+'</p><button class="secondary full" id="backToProfile">Назад в профиль</button>';
  $("backToProfile").onclick=()=>renderAccount();
 }
}
async function renderReports(){
 if(!isModerator||!authUser)return;
 $("profilePage").classList.remove("hidden");
 $("accountContent").innerHTML='<p class="eyebrow">МОДЕРАЦИЯ</p><h2>Жалобы</h2><p class="muted">Загружаем обращения…</p><button class="secondary full" id="backToProfile">Назад в профиль</button>';
 $("backToProfile").onclick=()=>renderAccount();
 try{
  const {data,error}=await supabaseClient.from("reports").select("id,reporter_id,listing_id,reported_user_id,reason,details,created_at,status").order("created_at",{ascending:false}).limit(100);
  if(error)throw error;
  const rows=data||[];
  const listingIds=[...new Set(rows.map(r=>r.listing_id).filter(Boolean))];
  const {data:listRows,error:listError}=listingIds.length?await supabaseClient.from("listings").select("id,title,status").in("id",listingIds):{data:[],error:null};
  if(listError)console.warn("Report listing lookup:",listError.message);
  const listingMap=new Map((listRows||[]).map(x=>[x.id,x]));
  const reportIds=rows.map(r=>r.id).filter(Boolean);
  const {data:historyRows,error:historyError}=reportIds.length
   ?await supabaseClient.from("report_status_history").select("report_id,old_status,new_status,changed_by,changed_at").in("report_id",reportIds).order("changed_at",{ascending:false})
   :{data:[],error:null};
  if(historyError)throw historyError;
  const historyMap=new Map();
  const moderatorIds=[...new Set((historyRows||[]).map(h=>h.changed_by).filter(Boolean))];
  const {data:moderatorProfiles,error:profileError}=moderatorIds.length
   ?await supabaseClient.from("profiles").select("id,display_name").in("id",moderatorIds)
   :{data:[],error:null};
  if(profileError)console.warn("Report history profiles:",profileError.message);
  const moderatorNames=new Map((moderatorProfiles||[]).map(p=>[p.id,p.display_name]));
  (historyRows||[]).forEach(h=>{
   if(!historyMap.has(h.report_id))historyMap.set(h.report_id,[]);
   historyMap.get(h.report_id).push(h);
  });
  $("accountContent").innerHTML='<p class="eyebrow">МОДЕРАЦИЯ</p><h2>Жалобы ('+rows.length+')</h2><div id="reportItems"></div><button class="secondary full" id="backToProfile">Назад в профиль</button>';
  const list=$("reportItems");
  if(!rows.length)list.innerHTML='<p class="muted">Новых жалоб пока нет.</p>';
  rows.forEach(r=>{
   const listing=listingMap.get(r.listing_id);
   const card=document.createElement("article");card.className="report-card";
   const date=new Date(r.created_at).toLocaleString("ru-RU");
   const statusLabels={new:"Новая",in_review:"В работе",resolved:"Решена",dismissed:"Отклонена"};
   const history=historyMap.get(r.id)||[];
   const historyHtml=history.length?'<div class="report-history"><b>История действий</b>'+history.map(h=>'<p><span>'+escapeHtml(statusLabels[h.old_status]||"Создана")+' → '+escapeHtml(statusLabels[h.new_status]||h.new_status)+'</span><small>'+escapeHtml(moderatorNames.get(h.changed_by)||"Модератор")+' · '+escapeHtml(new Date(h.changed_at).toLocaleString("ru-RU"))+'</small></p>').join("")+'</div>':'<div class="report-history"><b>История действий</b><p class="muted">Изменений статуса пока нет.</p></div>';
   card.innerHTML='<div class="report-card-head"><b>'+escapeHtml(r.reason)+'</b><span class="report-status">'+(statusLabels[r.status]||"Новая")+'</span></div><p>'+escapeHtml(r.details||"Без дополнительных сведений")+'</p><small>'+escapeHtml(date)+'</small><p class="muted">Объявление: '+escapeHtml(listing?.title|| (r.listing_id?"недоступно или удалено":"не указано"))+'</p><p class="muted">ID автора жалобы: '+escapeHtml(r.reporter_id)+'</p>'+historyHtml+'<div class="report-actions"><button type="button" class="secondary" data-status="in_review">В работу</button><button type="button" class="secondary" data-status="resolved">Решена</button><button type="button" class="danger" data-status="dismissed">Отклонить</button></div>';
   card.querySelectorAll("button[data-status]").forEach(btn=>btn.onclick=async()=>{
    const nextStatus=btn.dataset.status;
    btn.disabled=true;
    btn.textContent="Сохраняем…";
    try{
     if(r.status!==nextStatus){
      const {error}=await supabaseClient.from("reports").update({status:nextStatus,reviewed_at:new Date().toISOString(),reviewed_by:authUser.id}).eq("id",r.id);
      if(error)throw error;
     }
     if(nextStatus==="in_review"){
      if(!r.listing_id)throw new Error("В этой жалобе не указано объявление.");
      const {data:listingRow,error:listingError}=await supabaseClient.from("listings").select("id,owner_id,category,subcategory,title,description,price,city,status,created_at,bumped_at,photo_url,photo_urls").eq("id",r.listing_id).maybeSingle();
      if(listingError)throw listingError;
      if(!listingRow)throw new Error("Объявление удалено или больше недоступно. Статус жалобы сохранён.");
      const listing=listingFromRow(listingRow);
      const existingIndex=listings.findIndex(x=>String(x.id)===String(listing.id));
      if(existingIndex>=0)listings[existingIndex]=listing;else listings.unshift(listing);
      $("profilePage").classList.add("hidden");
      detailReturnState={view:currentView,category:currentCategory,subcategory:currentSubcategory,q:$("searchInput")?.value||"",city:$("cityFilter")?.value||"",customCity:$("customCityFilter")?.value||"",min:$("priceMin")?.value||"",max:$("priceMax")?.value||"",sort:$("sortSelect")?.value||"new",scroll:String(window.scrollY||0),returnToReports:true};
      window.history.replaceState(null,"",location.pathname+location.search+"#listing="+encodeURIComponent(listing.id));
      showDetails(listing);
      return;
     }
     await renderReports();
    }catch(err){alert("Не удалось обработать жалобу: "+(err.message||"ошибка"));btn.disabled=false;btn.textContent=nextStatus==="in_review"?"В работу":nextStatus==="resolved"?"Решена":"Отклонить";}
   });
   list.appendChild(card);
  });
  $("backToProfile").onclick=()=>renderAccount();
 }catch(err){
  $("accountContent").innerHTML='<p class="eyebrow">МОДЕРАЦИЯ</p><h2>Жалобы</h2><p class="form-error">Не удалось загрузить жалобы: '+escapeHtml(err.message||"ошибка")+'</p><button class="secondary full" id="backToProfile">Назад в профиль</button>';
  $("backToProfile").onclick=()=>renderAccount();
 }
}
async function openPublicProfile(profileId,returnToChat=false,returnToProfileId=null){
 if(!profileId)return;
 const page=$("profilePage"),content=$("accountContent");
 $("wrap").classList.add("subpage-hidden");
 $("settingsPage").classList.add("hidden");$("messagesPage").classList.add("hidden");$("notificationsPage").classList.add("hidden");
 document.body.classList.remove("messages-open");
 page.classList.remove("hidden");setMobileNavActive("profile");window.scrollTo({top:0,behavior:"instant"});
 const backToListing=()=>{if(returnToProfileId){openPublicProfile(returnToProfileId,false,null);return;}page.classList.add("hidden");if(returnToChat){$("messagesPage").classList.remove("hidden");document.body.classList.add("messages-open");setMobileNavActive("messages");renderMessagesPage();}else{$("wrap").classList.remove("subpage-hidden");}};
 content.innerHTML='<button class="profile-back" id="publicProfileBack" type="button">← К объявлению</button><p class="eyebrow">ПРОФИЛЬ ПРОДАВЦА</p><h2>Загружаем профиль…</h2>';
 $("publicProfileBack").onclick=backToListing;
 try{
  const {data:profile,error:profileError}=await supabaseClient.from("profiles").select("id,display_name,about,avatar_url").eq("id",profileId).maybeSingle();
  if(profileError)throw profileError;if(!profile)throw new Error("Профиль пока недоступен.");
  const {data:rows,error:listError}=await supabaseClient.from("listings").select("id,owner_id,category,subcategory,title,description,price,city,status,created_at,photo_url,photo_urls").eq("owner_id",profileId).eq("status","published").order("created_at",{ascending:false}).limit(100);
  if(listError)throw listError;
  const publicListings=(rows||[]).map(listingFromRow);const savedName=String(profile.display_name||"").trim();const ownName=authUser?.id===profileId?String(authUser.user_metadata?.display_name||"").trim():"";const cachedName=String(users.find(x=>x.id===profileId)?.name||"").trim();const name=[ownName,savedName,cachedName].find(value=>value&&!value.includes("@"))||"Пользователь";
  content.innerHTML='<button class="profile-back" id="publicProfileBack" type="button">← К объявлению</button><p class="eyebrow">ПРОФИЛЬ ПРОДАВЦА</p><div class="profile-head profile-view-head"><div class="profile-avatar-wrap">'+(profile.avatar_url?'<img class="avatar" src="'+escapeHtml(profile.avatar_url)+'" alt="Фото профиля">':'<div class="avatar avatar-empty">'+escapeHtml(name.charAt(0).toUpperCase())+'</div>')+'</div><div class="profile-view-title"><h2>'+escapeHtml(name)+'</h2></div></div><div class="public-profile-rating"><span class="public-profile-stars">☆ ☆ ☆ ☆ ☆</span><b>Пока нет оценок</b><small>Отзывы появятся после завершённых сделок.</small></div><div class="profile-tabs public-profile-tabs" role="tablist" aria-label="Разделы профиля продавца"><button class="profile-tab active" id="publicReviewsTab" type="button" role="tab" aria-selected="true">Отзывы</button><button class="profile-tab" id="publicListingsTab" type="button" role="tab" aria-selected="false">Объявления <span>'+publicListings.length+'</span></button><button class="profile-tab" id="publicAboutTab" type="button" role="tab" aria-selected="false">О себе</button></div><div id="publicProfileTabContent"><div class="profile-section profile-empty-state"><span class="profile-empty-icon">☆</span><b>Пока нет отзывов</b><p>У этого пользователя ещё нет отзывов.</p></div></div><div class="public-profile-actions"><button class="danger full" id="reportPublicUser" type="button">Пожаловаться на пользователя</button></div>';
  $("publicProfileBack").onclick=backToListing;
  const reviewsTab=$("publicReviewsTab"),listingsTab=$("publicListingsTab"),aboutTab=$("publicAboutTab"),tabContent=$("publicProfileTabContent");
  const publicRatingBox=content.querySelector(".public-profile-rating");
  loadProfileReviews(profileId,tabContent,publicRatingBox);
  const activateTab=showListings=>{
   reviewsTab.classList.toggle("active",!showListings);reviewsTab.setAttribute("aria-selected",String(!showListings));
   listingsTab.classList.toggle("active",showListings);listingsTab.setAttribute("aria-selected",String(showListings));
   aboutTab.classList.remove("active");aboutTab.setAttribute("aria-selected","false");
   if(!showListings){loadProfileReviews(profileId,tabContent,publicRatingBox);return;}
   if(!publicListings.length){tabContent.innerHTML='<div class="profile-section profile-empty-state"><b>Пока нет объявлений</b><p>У пользователя нет опубликованных объявлений.</p></div>';return;}
   tabContent.innerHTML='<div class="profile-listings">'+publicListings.map(item=>'<article class="profile-listing-card"><div class="profile-listing-image">'+(item.photo?'<img src="'+escapeHtml(item.photo)+'" alt="">':'<span>Фото нет</span>')+'</div><div class="profile-listing-info"><b>'+escapeHtml(item.title||"Без названия")+'</b><strong>'+money(item.price)+'</strong><small>'+escapeHtml(item.city||"")+'</small><button class="secondary profile-open-listing" type="button" data-public-listing="'+escapeHtml(String(item.id))+'">Открыть объявление</button></div></article>').join("")+'</div>';
   tabContent.querySelectorAll("[data-public-listing]").forEach(button=>button.onclick=()=>{
    const item=publicListings.find(x=>String(x.id)===button.dataset.publicListing);if(!item)return;
    listings=listings.filter(x=>String(x.id)!==String(item.id));listings.push(item);
    detailReturnState={view:"all",category:"Все",subcategory:"",q:"",city:"",customCity:"",min:"",max:"",sort:"new",scroll:"0"};
    const params=new URLSearchParams({listing:String(item.id),category:"Все",subcategory:"",view:"all",q:"",city:"",customCity:"",min:"",max:"",sort:"new",scroll:"0"});
    history.pushState(null,"",location.pathname+location.search+"#"+params.toString());
    page.classList.add("hidden");$("wrap").classList.remove("subpage-hidden");showDetails(item);
   });
  };
  reviewsTab.onclick=()=>activateTab(false);listingsTab.onclick=()=>activateTab(true);
  aboutTab.onclick=()=>{
   reviewsTab.classList.remove("active");reviewsTab.setAttribute("aria-selected","false");
   listingsTab.classList.remove("active");listingsTab.setAttribute("aria-selected","false");
   aboutTab.classList.add("active");aboutTab.setAttribute("aria-selected","true");
   const about=String(profile.about||"").trim();
   tabContent.innerHTML=about
    ?'<div class="profile-section public-profile-about"><h3>О себе</h3><p>'+escapeHtml(about)+'</p></div>'
    :'<div class="profile-section profile-empty-state"><b>Пользователь пока не рассказал о себе</b><p>Здесь появится информация из профиля.</p></div>';
  };
  $("reportPublicUser").onclick=async()=>{
   if(!currentUser()){openAccount();return;}
   if(String(currentUser().id)===String(profileId)){alert("Нельзя пожаловаться на собственный профиль.");return;}
   const reason=prompt("Укажи причину жалобы:\n1 — Мошенничество\n2 — Спам или обман\n3 — Оскорбления или неподобающее поведение\n4 — Другое");
   if(!reason)return;
   const reasonMap={"1":"Мошенничество","2":"Спам или обман","3":"Оскорбления или неподобающее поведение","4":"Другое"};
   const normalizedReason=reasonMap[reason.trim()]||reason.trim().slice(0,120),details=prompt("Дополнительные сведения (необязательно):")||"";
   const button=$("reportPublicUser");button.disabled=true;button.textContent="Отправляем…";
   try{
    const {error}=await supabaseClient.from("reports").insert({reporter_id:authUser.id,listing_id:null,reported_user_id:profileId,reason:normalizedReason,details:details.slice(0,1000)});
    if(error)throw error;button.textContent="Жалоба отправлена";
   }catch(err){alert("Не удалось отправить жалобу: "+(err.message||"ошибка"));button.disabled=false;button.textContent="Пожаловаться на пользователя";}
  };
 }catch(error){
  content.innerHTML='<button class="profile-back" id="publicProfileBack" type="button">← К объявлению</button><p class="eyebrow">ПРОФИЛЬ ПРОДАВЦА</p><h2>Не удалось открыть профиль</h2><p class="form-error">'+escapeHtml(error.message||"Попробуйте ещё раз.")+'</p>';
  $("publicProfileBack").onclick=backToListing;
 }
}

async function loadProfileReviews(userId,target,ratingBox){
 if(!target)return;
 target.innerHTML='<div class="profile-section profile-empty-state"><b>Загружаем отзывы…</b></div>';
 try{
  const {data:reviews,error}=await supabaseClient.from("reviews").select("id,reviewer_id,rating,comment,created_at,deal_status").eq("reviewed_user_id",userId).order("created_at",{ascending:false}).limit(100);
  if(error)throw error;
  const rows=reviews||[];
  if(ratingBox){
   const avg=rows.length?rows.reduce((sum,r)=>sum+Number(r.rating||0),0)/rows.length:0;
   ratingBox.innerHTML=rows.length?'<span class="public-profile-stars">'+("★".repeat(Math.round(avg))+'☆'.repeat(5-Math.round(avg)))+'</span><b>'+avg.toFixed(1).replace(".",",")+' · '+rows.length+' '+(rows.length===1?"отзыв":rows.length<5?"отзыва":"отзывов")+'</b><small>Средняя оценка покупателей</small>':'<span class="public-profile-stars">☆ ☆ ☆ ☆ ☆</span><b>Пока нет оценок</b><small>Отзывы появятся после завершённых сделок.</small>';
  }
  if(!rows.length){
   target.innerHTML='<div class="profile-section profile-empty-state"><span class="profile-empty-icon">☆</span><b>Пока нет отзывов</b><p>У этого пользователя ещё нет отзывов.</p></div>';return;
  }
  const ids=[...new Set(rows.map(r=>r.reviewer_id).filter(Boolean))];
  const {data:profiles,error:profilesError}=ids.length?await supabaseClient.from("profiles").select("id,display_name").in("id",ids):{data:[],error:null};
  if(profilesError)console.warn("Review author names:",profilesError.message);
  const names=new Map((profiles||[]).map(p=>[p.id,p.display_name]));
  target.innerHTML='<div class="profile-reviews-list">'+rows.map(r=>{
   const author=String(names.get(r.reviewer_id)||"Покупатель").trim()||"Покупатель";
   const date=r.created_at?new Date(r.created_at).toLocaleDateString("ru-RU"):"";
   const localAuthor=users.find(u=>String(u.id)===String(r.reviewer_id));
   const avatar=localAuthor?.avatar?'<img src="'+escapeHtml(localAuthor.avatar)+'" alt="">':escapeHtml(author.charAt(0).toUpperCase()||"П");
   return '<article class="profile-section profile-review-card"><div class="report-card-head"><button type="button" class="review-author-link" data-review-author="'+escapeHtml(r.reviewer_id)+'"><span class="review-author-avatar">'+avatar+'</span><b>'+escapeHtml(author)+'</b></button><span class="public-profile-stars">'+("★".repeat(Math.max(0,Math.min(5,Number(r.rating)||0)))+'☆'.repeat(5-Math.max(0,Math.min(5,Number(r.rating)||0))))+'</span></div><p>'+escapeHtml(r.comment||"")+'</p><small class="muted">'+escapeHtml(date)+'</small></article>';
  }).join("")+'</div>';
  target.querySelectorAll("[data-review-author]").forEach(button=>button.onclick=()=>{const authorId=button.dataset.reviewAuthor;if(authorId)openPublicProfile(authorId,false,userId);});
 }catch(err){
  console.error("Profile reviews load failed:",err);
  target.innerHTML='<div class="profile-section"><p class="form-error">Не удалось загрузить отзывы: '+escapeHtml(err.message||"ошибка")+'</p></div>';
 }
}

function openAccount(){
 stopChatRenderListeners();
 safeSessionSet('ryadom_last_page','profile');
 $("wrap").classList.add("subpage-hidden");
 $("settingsPage").classList.add("hidden");
 $("messagesPage").classList.add("hidden");
 $("notificationsPage").classList.add("hidden");
 document.body.classList.remove("messages-open");
 renderAccount();
 $("profilePage").classList.remove("hidden");
 setMobileNavActive("profile");
 window.scrollTo({top:0,behavior:"instant"});
}function renderAccount(){
 const u=currentUser();
 if(u){
  const ownListings=listings.filter(x=>x.ownerId===u.id).sort((a,b)=>listingTime(b)-listingTime(a));
  const activeListings=ownListings.filter(x=>x.status==="published");
  const registered=authUser?.created_at?new Date(authUser.created_at).toLocaleDateString("ru-RU"):"—";
  $("accountContent").innerHTML=`<p class="eyebrow">МОЙ ПРОФИЛЬ</p>
   <div class="profile-head profile-view-head">
    <div class="profile-avatar-wrap">${u.avatar?`<img class="avatar" id="profileAvatarPreview" src="${escapeHtml(u.avatar)}" alt="Фото профиля">`:`<div class="avatar avatar-empty" id="profileAvatarPreview">${escapeHtml((u.name||"Р").slice(0,1).toUpperCase())}</div>`}
     <button class="avatar-edit-button" id="changeAvatarButton" type="button" aria-label="Изменить фотографию профиля" title="Изменить фото">✏️</button>
     <input id="avatarInput" class="avatar-file-input" type="file" accept="image/*">
    </div>
    <div class="profile-view-title"><h2>${escapeHtml(u.name||"Пользователь")}</h2><small>На Рядом с ${registered}</small></div>
   </div>
   <div class="public-profile-rating"><span class="public-profile-stars">☆ ☆ ☆ ☆ ☆</span><b>Пока нет оценок</b><small>Отзывы появятся после завершённых сделок.</small></div>
   <div class="avatar-preview-panel hidden" id="avatarPreviewPanel">
    <strong>Выбери область фотографии</strong>
    <p class="avatar-crop-hint">Перемещай фото пальцем. Увеличивай или уменьшай его ползунком.</p>
    <div class="avatar-crop-window" id="avatarCropWindow"><img id="avatarPendingPreview" alt="Предварительный просмотр кадрирования"></div>
    <label class="avatar-crop-control avatar-zoom-control">Масштаб <input id="avatarCropZoom" type="range" min="1" max="3" step="0.01" value="1"></label>
    <div class="avatar-preview-actions"><span>Так фотография будет выглядеть в круглом аватаре</span><div><button class="secondary" id="cancelAvatarPreview" type="button">Отмена</button><button class="primary" id="saveAvatarPreview" type="button">Сохранить фото</button></div></div>
   </div>
   <div class="profile-tabs profile-tabs-vertical" role="tablist" aria-label="Разделы профиля">
    <button class="profile-tab active" id="profileTabReviews" type="button" role="tab" aria-selected="true">Отзывы</button>
    <button class="profile-tab" id="profileTabListings" type="button" role="tab" aria-selected="false">Мои объявления <span>${ownListings.length}</span></button>
    <button class="profile-tab" id="profileTabInfo" type="button" role="tab" aria-selected="false">О себе</button>
    <button class="profile-tab" id="profileTabFavorites" type="button" role="tab" aria-selected="false">Избранное <span>${favorites.length}</span></button>
   </div>
   <div id="profileTabContent"><div class="profile-section profile-empty-state"><span class="profile-empty-icon">☆</span><b>Пока нет отзывов</b><p>Здесь будут отображаться отзывы других пользователей после завершённых сделок.</p></div></div>
   ${isModerator?`<div class="profile-section"><h3>Инструменты модератора</h3><button class="primary full" id="goModeration">Модерация объявлений</button><button class="secondary full" id="goReports">Жалобы</button><button class="secondary full" id="goReviewModeration">Проверка отзывов</button></div>`:""}
   <button class="secondary full" id="logout">Выйти из аккаунта</button>
   <p class="form-error" id="profileError" role="status"></p>`;
  loadProfileReviews(u.id,$("profileTabContent"),$("accountContent").querySelector(".public-profile-rating"));
  const tabButtons=[$("profileTabReviews"),$("profileTabListings"),$("profileTabInfo"),$("profileTabFavorites")];
  const setProfileTab=tab=>{
   tabButtons.forEach((b,i)=>{b.classList.toggle("active",i===tab);b.setAttribute("aria-selected",String(i===tab))});
   const content=$("profileTabContent");
   if(tab===2){
    const renderAboutView=(message="")=>{
     const hasAbout=Boolean((u.about||"").trim());
     content.innerHTML=`<div class="profile-section profile-about-view">
      <div class="profile-about-heading"><h3>О себе</h3><p class="muted">${hasAbout?"Немного информации о пользователе.":"Добавьте несколько слов о себе, чтобы другие участники могли с вами познакомиться."}</p></div>
      ${hasAbout?`<div class="profile-about-text">${escapeHtml(u.about).replace(/\n/g,"<br>")}</div>`:'<div class="profile-about-empty">Пока вы ничего не рассказали о себе.</div>'}
      <button class="secondary full profile-about-edit-button" id="editProfileAbout" type="button">${hasAbout?"Изменить":"Добавить информацию о себе"}</button>
      <p class="form-error" id="profileAboutMessage" role="status">${message}</p>
     </div>`;
     $("editProfileAbout").onclick=renderAboutEditor;
    };
    const renderAboutEditor=()=>{
     content.innerHTML=`<div class="profile-section profile-about-editor">
      <div class="profile-about-heading"><div><h3>Расскажите о себе</h3><p class="muted">Коротко представьтесь, чтобы другим участникам было проще с вами познакомиться.</p></div></div>
      <label class="profile-about-label" for="profileAboutText">О себе</label>
      <textarea id="profileAboutText" maxlength="500" rows="5" placeholder="Например: Чем занимаетесь, что предлагаете или чем увлекаетесь. Что важно знать другим пользователям?">${escapeHtml(u.about||"")}</textarea>
      <div class="profile-about-footer"><span>Не указывайте телефон, адрес и личные данные.</span><span id="profileAboutCount">${(u.about||"").length}/500</span></div>
      <button class="primary full" id="saveProfileAbout" type="button">Сохранить информацию</button>
      <button class="secondary full" id="cancelProfileAbout" type="button">Отмена</button>
      <p class="form-error" id="profileAboutError" role="status"></p>
     </div>`;
     const aboutInput=$("profileAboutText"),aboutCount=$("profileAboutCount");
     aboutInput.addEventListener("input",()=>{aboutCount.textContent=aboutInput.value.length+"/500";});
     $("cancelProfileAbout").onclick=renderAboutView;
     $("saveProfileAbout").onclick=async()=>{
      const button=$("saveProfileAbout"),error=$("profileAboutError"),about=aboutInput.value.trim();
      button.disabled=true;button.textContent="Сохраняем…";error.textContent="";
      try{
       const {data,error:saveError}=await supabaseClient.auth.updateUser({data:{...(authUser?.user_metadata||{}),about}});
       if(saveError)throw saveError;
       authUser=data.user||authUser;u.about=about;save();
       const {error:profileAboutError}=await supabaseClient.from("profiles").upsert({id:u.id,display_name:u.name||"Пользователь",about},{onConflict:"id"});
       if(profileAboutError)throw profileAboutError;
       renderAboutView("Информация о себе сохранена.");
      }catch(err){error.textContent=err.message||"Не удалось сохранить информацию.";button.disabled=false;button.textContent="Сохранить информацию";}
     };
    };
    renderAboutView();
   }else if(tab===1){
    if(!ownListings.length){content.innerHTML='<div class="profile-section profile-empty-state"><b>Пока нет объявлений</b><p>Создай первое объявление — оно появится здесь.</p><button class="primary" id="profileCreateListing" type="button">Создать объявление</button></div>';const create=$("profileCreateListing");if(create)create.onclick=()=>openForm();return;}
    content.innerHTML='<div class="profile-listings">'+ownListings.map(item=>`<article class="profile-listing-card">
      <div class="profile-listing-image">${item.photo?`<img src="${escapeHtml(item.photo)}" alt="">`:'<span>Фото нет</span>'}</div>
      <div class="profile-listing-info"><span class="profile-listing-status ${item.status==="published"?"published":""}">${item.status==="published"?"Опубликовано":item.status==="pending_review"?"На проверке":item.status==="rejected"?"Отклонено":item.status==="withdrawn"?"Снято с публикации":"Черновик"}</span>
       <b>${escapeHtml(item.title||"Без названия")}</b><strong>${money(item.price)}</strong><small>${escapeHtml(item.city||"")}</small>
       <button class="secondary profile-open-listing" type="button" data-profile-listing="${escapeHtml(String(item.id))}">Открыть объявление</button>
      </div></article>`).join("")+'</div>';
    content.onclick=event=>{
     const button=event.target.closest("[data-profile-listing]");
     if(!button||!content.contains(button))return;
     event.preventDefault();event.stopPropagation();
     const listingId=button.dataset.profileListing;
     const item=listings.find(x=>String(x.id)===String(listingId))||ownListings.find(x=>String(x.id)===String(listingId));
     if(!item){$("profileError").textContent="Не удалось найти это объявление. Обнови профиль и попробуй ещё раз.";return;}
     const params=new URLSearchParams({listing:String(item.id),category:"Все",subcategory:"",view:"mine",q:"",city:"",customCity:"",min:"",max:"",sort:"new",scroll:"0"});
     detailReturnState={view:"mine",category:"Все",subcategory:"",q:"",city:"",customCity:"",min:"",max:"",sort:"new",scroll:"0"};
     history.pushState(null,"",location.pathname+location.search+"#"+params.toString());
     if(window.matchMedia("(max-width:700px)").matches){$("profilePage").classList.add("hidden");}
     $("wrap").classList.remove("subpage-hidden");
     showDetails(item);
    };
   }else if(tab===3){
    const favoriteListings=listings.filter(item=>favorites.includes(item.id));
    if(!favoriteListings.length){
     content.innerHTML='<div class="profile-section profile-empty-state"><span class="profile-empty-icon">♡</span><b>Пока ничего не добавлено</b><p>Сохраняй понравившиеся объявления сердечком — они появятся здесь.</p><button class="primary" id="profileBrowseListings" type="button">Смотреть объявления</button></div>';
     $("profileBrowseListings").onclick=()=>{currentView="all";render();$("profilePage").classList.add("hidden");$("wrap").classList.remove("subpage-hidden");};
    }else{
     content.innerHTML='<div class="profile-listings">'+favoriteListings.map(item=>`<article class="profile-listing-card">
      <div class="profile-listing-image">${item.photo?`<img src="${escapeHtml(item.photo)}" alt="">`:'<span>Фото нет</span>'}</div>
      <div class="profile-listing-info"><b>${escapeHtml(item.title||"Без названия")}</b><strong>${money(item.price)}</strong><small>${escapeHtml(item.city||"")}</small>
       <button class="secondary profile-open-listing" type="button" data-favorite-listing="${escapeHtml(String(item.id))}">Открыть объявление</button>
       <button class="secondary profile-remove-favorite" type="button" data-remove-favorite="${escapeHtml(String(item.id))}">Убрать из избранного</button>
      </div></article>`).join("")+'</div>';
     content.onclick=event=>{
      const remove=event.target.closest("[data-remove-favorite]");
      if(remove){const id=remove.dataset.removeFavorite;favorites=favorites.filter(x=>String(x)!==String(id));safeLocalSet(FAVORITES_KEY,JSON.stringify(favorites));save();setProfileTab(3);return;}
      const button=event.target.closest("[data-favorite-listing]");
      if(!button)return;
      const item=listings.find(x=>String(x.id)===String(button.dataset.favoriteListing));
      if(!item)return;
      detailReturnState={view:"favorites",category:"Все",subcategory:"",q:"",city:"",customCity:"",min:"",max:"",sort:"new",scroll:"0"};
      history.pushState(null,"",location.pathname+location.search+"#"+new URLSearchParams({listing:String(item.id),category:"Все",subcategory:"",view:"favorites",q:"",city:"",customCity:"",min:"",max:"",sort:"new",scroll:"0"}).toString());
      if(window.matchMedia("(max-width:700px)").matches)$("profilePage").classList.add("hidden");
      $("wrap").classList.remove("subpage-hidden");showDetails(item);
     };
    }
   }else{
    loadProfileReviews(u.id,content,$("accountContent").querySelector(".public-profile-rating"));
   }
  };
  $("profileTabReviews").onclick=()=>setProfileTab(0);
  $("profileTabListings").onclick=()=>setProfileTab(1);
  $("profileTabInfo").onclick=()=>setProfileTab(2);
  $("profileTabFavorites").onclick=()=>setProfileTab(3);
  $("changeAvatarButton").onclick=()=>$("avatarInput").click();
  let pendingAvatarFile=null,pendingAvatarUrl="";
  let cropState={scale:1,baseScale:1,x:0,y:0,width:0,height:0,drag:null};
   const cropWindow=$("avatarCropWindow"),cropImage=$("avatarPendingPreview"),zoomInput=$("avatarCropZoom");
   const clampCrop=()=>{const rect=cropWindow.getBoundingClientRect(),w=cropState.width*cropState.scale,h=cropState.height*cropState.scale;cropState.x=Math.min(0,Math.max(rect.width-w,cropState.x));cropState.y=Math.min(0,Math.max(rect.height-h,cropState.y));};
   const drawCrop=()=>{cropImage.style.width=(cropState.width*cropState.scale)+"px";cropImage.style.height=(cropState.height*cropState.scale)+"px";cropImage.style.left=cropState.x+"px";cropImage.style.top=cropState.y+"px";};
   const setCropZoom=value=>{const rect=cropWindow.getBoundingClientRect(),cx=rect.width/2,cy=rect.height/2,sx=(cx-cropState.x)/cropState.scale,sy=(cy-cropState.y)/cropState.scale;cropState.scale=cropState.baseScale*Math.max(1,Math.min(3,Number(value)||1));cropState.x=cx-sx*cropState.scale;cropState.y=cy-sy*cropState.scale;clampCrop();drawCrop();};
   $("avatarInput").onchange=()=>{
    const file=$("avatarInput").files?.[0];if(!file)return;
    const errorBox=$("profileError");
    if(!["image/jpeg","image/png","image/webp"].includes(file.type)){errorBox.textContent="Поддерживаются фотографии JPG, PNG и WebP."; $("avatarInput").value="";return}
    if(file.size>50*1024*1024){errorBox.textContent="Файл больше 50 МБ. Выбери фотографию поменьше.";return}
    if(pendingAvatarUrl)URL.revokeObjectURL(pendingAvatarUrl);
    pendingAvatarFile=file;pendingAvatarUrl=URL.createObjectURL(file);
    cropImage.onload=()=>{const rect=cropWindow.getBoundingClientRect();cropState.width=cropImage.naturalWidth;cropState.height=cropImage.naturalHeight;cropState.baseScale=Math.max(rect.width/cropState.width,rect.height/cropState.height);cropState.scale=cropState.baseScale;cropState.x=(rect.width-cropState.width*cropState.scale)/2;cropState.y=(rect.height-cropState.height*cropState.scale)/2;zoomInput.value="1";clampCrop();drawCrop();};
    cropImage.src=pendingAvatarUrl;
    const panel=$("avatarPreviewPanel");panel.classList.remove("hidden");panel.removeAttribute("hidden");panel.style.display="block";panel.scrollIntoView({behavior:"smooth",block:"center"});
    errorBox.textContent="Передвинь фотографию в рамке и настрой масштаб. Затем сохрани результат.";
   };
   cropWindow.onpointerdown=event=>{cropState.drag={x:event.clientX,y:event.clientY,left:cropState.x,top:cropState.y};cropWindow.setPointerCapture?.(event.pointerId);event.preventDefault();};
   cropWindow.onpointermove=event=>{if(!cropState.drag)return;cropState.x=cropState.drag.left+event.clientX-cropState.drag.x;cropState.y=cropState.drag.top+event.clientY-cropState.drag.y;clampCrop();drawCrop();};
   cropWindow.onpointerup=cropWindow.onpointercancel=()=>{cropState.drag=null;};
   zoomInput.oninput=()=>setCropZoom(zoomInput.value);
   $("cancelAvatarPreview").onclick=()=>{
   if(pendingAvatarUrl)URL.revokeObjectURL(pendingAvatarUrl);
   pendingAvatarUrl="";pendingAvatarFile=null;$("avatarInput").value="";
   $("avatarPreviewPanel").classList.add("hidden");$("profileError").textContent="";
  };
  $("saveAvatarPreview").onclick=async()=>{
   if(!pendingAvatarFile)return;
   const saveButton=$("saveAvatarPreview");saveButton.disabled=true;
   $("profileError").textContent="Загружаем фотографию…";
   let uploadedPath="";
   try{
    const sourceImage=new Image();
    sourceImage.src=pendingAvatarUrl;
    await new Promise((resolve,reject)=>{sourceImage.onload=resolve;sourceImage.onerror=()=>reject(new Error("Не удалось открыть фотографию."));});
    const viewport=cropWindow.getBoundingClientRect(),side=viewport.width/cropState.scale;
    const cropX=Math.max(0,Math.min(sourceImage.naturalWidth-side,-cropState.x/cropState.scale));
    const cropY=Math.max(0,Math.min(sourceImage.naturalHeight-side,-cropState.y/cropState.scale));
    const cropCanvas=document.createElement("canvas");cropCanvas.width=1024;cropCanvas.height=1024;
    cropCanvas.getContext("2d").drawImage(sourceImage,cropX,cropY,side,side,0,0,1024,1024);
    const croppedBlob=await new Promise(resolve=>cropCanvas.toBlob(resolve,"image/jpeg",0.92));
    if(!croppedBlob)throw new Error("Не удалось подготовить фотографию.");
    const croppedFile=new File([croppedBlob],"avatar-cropped.jpg",{type:"image/jpeg"});
    const avatarDataUrl=await compressImage(croppedFile,512,180*1024);
    const blob=await fetch(avatarDataUrl).then(response=>response.blob());
    const path=`${u.id}/profile/${crypto.randomUUID()}.jpg`;
    const {data:uploaded,error:uploadError}=await supabaseClient.storage.from("listing-photos").upload(path,blob,{contentType:"image/jpeg",cacheControl:"3600",upsert:false});
    if(uploadError)throw uploadError;
    uploadedPath=uploaded.path;
    const {data:publicData}=supabaseClient.storage.from("listing-photos").getPublicUrl(uploaded.path);
    if(!publicData?.publicUrl)throw new Error("Не удалось получить ссылку на фотографию.");
    const avatarUrl=publicData.publicUrl;
    const {error:profileError}=await supabaseClient.from("profiles").upsert({id:u.id,display_name:u.name||"Пользователь",about:u.about||"",avatar_url:avatarUrl},{onConflict:"id"});
    if(profileError)throw profileError;
    const oldPath=listingPhotoStoragePath(u.avatar);
    uploadedPath="";
    u.avatar=avatarUrl;save();
    const oldPreview=$("profileAvatarPreview");
    if(oldPreview.tagName==="IMG")oldPreview.src=avatarUrl;
    else{const image=document.createElement("img");image.id="profileAvatarPreview";image.className="avatar";image.alt="Фото профиля";image.src=avatarUrl;oldPreview.replaceWith(image);}
    if(oldPath&&oldPath!==uploaded.path)await removeListingPhoto(oldPath);
    $("profilePreviewMessage").textContent="Фото сохранено.";
    $("profileError").textContent="Фотография профиля обновлена.";
    $("avatarPreviewPanel").classList.add("hidden");
   }catch(err){
    if(uploadedPath)await removeListingPhoto(uploadedPath);
    $("profileError").textContent=err.message||"Не удалось сохранить фотографию.";
   }finally{
    if(pendingAvatarUrl)URL.revokeObjectURL(pendingAvatarUrl);
    pendingAvatarUrl="";pendingAvatarFile=null;$("avatarInput").value="";saveButton.disabled=false;
   }
  };
   if($("goModeration"))$("goModeration").onclick=()=>{$("profilePage").classList.add("hidden");$("wrap").classList.remove("subpage-hidden");currentView="moderation";currentCategory="Все";currentSubcategory="";render()};
  if($("goReports"))$("goReports").onclick=()=>renderReports();
   if($("goReviewModeration"))$("goReviewModeration").onclick=()=>renderReviewModeration();
  $("logout").onclick=async()=>{await unsubscribePushForCurrentUser();const {error}=await supabaseClient.auth.signOut({scope:"local"});if(error){alert("Не удалось выйти: "+error.message);return}syncAuthUser(null);showHomePage();render()};
  return;
 }
 $("accountContent").innerHTML=`<p class="eyebrow">АККАУНТ РЯДОМ</p><h2 id="authTitle">Создать аккаунт</h2><div class="auth-switch"><button class="auth-choice active" id="showRegister" type="button">Регистрация</button><button class="auth-choice" id="showLogin" type="button">Вход</button></div><form id="authForm"><label id="nameLabel">Имя<input id="authName" maxlength="30" required placeholder="Как тебя зовут?"></label><label>Электронная почта<input id="authEmail" type="email" required autocomplete="email" placeholder="name@example.com"></label><label>Пароль<input id="authPassword" type="password" minlength="8" required autocomplete="current-password" placeholder="8+ символов, буквы и цифра"></label><div class="turnstile-wrap"><div id="turnstileWidget"></div><p class="small-note" id="turnstileNote">Подтверди проверку, чтобы продолжить.</p></div><p class="form-error" id="authError"></p><button class="primary full" type="submit">Зарегистрироваться</button></form><button id="resendConfirmation" type="button" class="secondary full" style="display:none;margin-top:10px">Отправить письмо подтверждения ещё раз</button><button id="forgotPassword" type="button" class="small-note" style="display:none;background:none;border:0;padding:10px 0;color:#6b5b00;text-decoration:underline;cursor:pointer">Забыли пароль?</button><p class="small-note">Аккаунт защищён Supabase. Пароль не сохраняется в браузере сайта.</p>`;
 addPasswordEye($("authPassword"));
 let mode="register";
 const setMode=m=>{mode=m;$("authTitle").textContent=m==="register"?"Создать аккаунт":"Войти в аккаунт";$("nameLabel").classList.toggle("hidden",m==="login");$("authName").required=m==="register";$("authPassword").autocomplete=m==="register"?"new-password":"current-password";$("showRegister").classList.toggle("active",m==="register");$("showLogin").classList.toggle("active",m==="login");$("authForm").querySelector("button[type=submit]").textContent=m==="register"?"Зарегистрироваться":"Войти";$("forgotPassword").style.display=m==="login"?"inline-block":"none"};
 $("showRegister").onclick=()=>setMode("register");$("showLogin").onclick=()=>setMode("login");
 $("resendConfirmation").onclick=async()=>{
  const email=$("authEmail").value.trim().toLowerCase(),errorBox=$("authError"),button=$("resendConfirmation");
  errorBox.textContent="";
  if(!email||!$("authEmail").checkValidity()){$("authEmail").reportValidity();return;}
  if(!turnstileToken){errorBox.textContent="Пройди проверку Cloudflare, чтобы повторно отправить письмо.";return;}
  const captchaToken=turnstileToken;
  button.disabled=true;button.textContent="Отправляем…";
  try{
   const {error}=await supabaseClient.auth.resend({type:"signup",email,options:{emailRedirectTo:window.location.origin+window.location.pathname,captchaToken}});
   if(error)throw error;
   errorBox.textContent="Письмо подтверждения отправлено повторно. Проверь входящие и папку «Спам».";
  }catch(err){errorBox.textContent=err.message||"Не удалось отправить письмо. Попробуй позже.";}
  finally{resetTurnstile();button.disabled=false;button.textContent="Отправить письмо подтверждения ещё раз";}
 };
 $("forgotPassword").onclick=async()=>{
  const email=$("authEmail").value.trim().toLowerCase(),errorBox=$("authError"),button=$("forgotPassword");
  errorBox.textContent="";
  if(!email||!$("authEmail").checkValidity()){$("authEmail").reportValidity();return;}
  if(!turnstileToken){errorBox.textContent="Сначала пройди проверку Cloudflare.";return;}
  const captchaToken=turnstileToken;
  button.disabled=true;button.textContent="Отправляем…";
  try{
   const {error}=await supabaseClient.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin+window.location.pathname,captchaToken});
   if(error)throw error;
   errorBox.textContent="Если аккаунт с этой почтой существует, письмо для восстановления отправлено. Проверь также папку «Спам».";
  }catch(err){errorBox.textContent=err.message||"Не удалось отправить письмо. Попробуй позже.";}
  finally{resetTurnstile();button.disabled=false;button.textContent="Забыли пароль?";}
 };
 mountTurnstile();
 $("authForm").onsubmit=async e=>{
  e.preventDefault();
  const errorBox=$("authError"),submit=$("authForm").querySelector("button[type=submit]");
  errorBox.textContent="";
  if(!turnstileToken){errorBox.textContent="Сначала пройди проверку Cloudflare.";return;}
  const captchaToken=turnstileToken;
  submit.disabled=true;submit.textContent=mode==="register"?"Создаём аккаунт…":"Входим…";
  const email=$("authEmail").value.trim().toLowerCase(),password=$("authPassword").value,name=$("authName").value.trim();
  if(mode==="register"&&!name){errorBox.textContent="Укажи имя — поле не должно состоять только из пробелов.";resetTurnstile();submit.disabled=false;submit.textContent="Зарегистрироваться";return;}
  if(mode==="register"&&(password.length<8||!/[a-z]/.test(password)||!/[A-Z]/.test(password)||!/[0-9]/.test(password))){errorBox.textContent="Пароль должен содержать не менее 8 символов, строчную и заглавную латинские буквы и цифру.";resetTurnstile();submit.disabled=false;submit.textContent="Зарегистрироваться";return;}
  try{
   if(mode==="register"){
    const {data,error}=await supabaseClient.auth.signUp({email,password,options:{data:{display_name:name},emailRedirectTo:window.location.origin+window.location.pathname,captchaToken}});
    if(error)throw error;
    if(data.session&&data.user){syncAuthUser(data.user);openAccount();return;}
    errorBox.textContent="Аккаунт создан. Проверь почту и перейди по ссылке подтверждения, затем войди на сайт. Если письма нет во входящих, проверь папку «Спам». Для повторной отправки письма пройди проверку и нажми кнопку ниже.";
    $("resendConfirmation").style.display="block";
    setMode("login");
   }else{
    const {data,error}=await supabaseClient.auth.signInWithPassword({email,password,options:{captchaToken}});
    if(error)throw error;
    syncAuthUser(data.user);showHomePage();render();
   }
  }catch(err){
   const msg=String(err?.message||"Неизвестная ошибка");
   const lowerMsg=msg.toLowerCase();
   errorBox.textContent=lowerMsg.includes("password should contain at least one character")?"Пароль должен содержать хотя бы одну строчную латинскую букву (a–z), одну заглавную латинскую букву (A–Z) и одну цифру (0–9).":lowerMsg.includes("invalid login credentials")?"Неверная почта или пароль.":lowerMsg.includes("email not confirmed")?"Сначала подтверди электронную почту по ссылке из письма.":msg;
  }finally{resetTurnstile();submit.disabled=false;submit.textContent=mode==="register"?"Зарегистрироваться":"Войти";}
 };
}
function addPasswordEye(input){
 if(!input||input.dataset.eyeReady==="1")return;
 input.dataset.eyeReady="1";
 const wrap=document.createElement("span");wrap.className="password-input-wrap";
 input.parentNode.insertBefore(wrap,input);wrap.appendChild(input);
 const eye=document.createElement("button");eye.type="button";eye.className="password-eye password-is-hidden";eye.setAttribute("aria-label","Показать пароль");eye.setAttribute("aria-pressed","false");
 eye.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2.2 12s3.5-6.2 9.8-6.2S21.8 12 21.8 12 18.3 18.2 12 18.2 2.2 12 2.2 12Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path class="eye-slash" d="M3 3 21 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
 eye.onclick=()=>{const show=input.type==="password";input.type=show?"text":"password";eye.classList.toggle("password-is-hidden",!show);eye.setAttribute("aria-label",show?"Скрыть пароль":"Показать пароль");eye.setAttribute("aria-pressed",String(show));input.focus()};
 wrap.appendChild(eye);
}
// Поиск — главный элемент. Дополнительные параметры собраны в раскрываемых фильтрах.
const filtersPanel=document.querySelector(".filters-panel");
filtersPanel.id="filtersPanel";filtersPanel.classList.add("filters-collapsed");
function populateSubcategoryFilter(){
 const select=$("subcategoryFilter");
 const options=categorySubcategories(currentCategory).map(x=>x.name);
 select.innerHTML='<option value="">Все разделы</option>'+options.map(name=>`<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
 if(options.includes(currentSubcategory))select.value=currentSubcategory;else{currentSubcategory="";select.value=""}
 select.disabled=options.length===0;
}
populateSubcategoryFilter();
$("toggleFilters").onclick=()=>{const open=filtersPanel.classList.toggle("filters-collapsed")===false;$("toggleFilters").setAttribute("aria-expanded",String(open));$("toggleFilters").classList.toggle("active",open)};
$("cityFilter").addEventListener("change",()=>{const custom=$("cityFilter").value==="__custom__";$("customCityFilter").classList.toggle("hidden",!custom);if(!custom){$("customCityFilter").value="";render()}else{$("customCityFilter").focus();render()}});
$("customCityFilter").addEventListener("input",render);
$("categoryFilter").addEventListener("change",()=>{currentCategory=$("categoryFilter").value;currentSubcategory="";populateSubcategoryFilter();document.querySelectorAll(".category").forEach(b=>b.classList.toggle("active",b.dataset.category===currentCategory));const panel=$("electronicsSubcategories");panel.classList.toggle("hidden",currentCategory==="Все"||!categorySubcategories(currentCategory).length);if(currentCategory!=="Все")renderElectronicsSubcategories();render()});
$("subcategoryFilter").addEventListener("change",()=>{currentSubcategory=$("subcategoryFilter").value;renderElectronicsSubcategories();render()});
function populateListingSubcategories(selected=""){
 const category=$("categoryInput").value, options=categorySubcategories(category), field=$("subcategoryField");
 field.classList.toggle("hidden",options.length===0);
 field.innerHTML=`Раздел<select id="subcategoryInput"><option value="">Выбери раздел</option>${options.map(x=>`<option value="${escapeHtml(x.name)}">${escapeHtml(x.name)}</option>`).join("")}</select>`;
 if(options.some(x=>x.name===selected))$("subcategoryInput").value=selected;
}
$("categoryInput").addEventListener("change",()=>populateListingSubcategories());
$("citySelect").addEventListener("change",()=>{const other=$("citySelect").value==="__custom__";$("cityOtherInput").classList.toggle("hidden",!other);$("cityOtherInput").required=other;if(!other){$("cityOtherInput").value=""}else{$("cityOtherInput").focus()}});
$("openMessages").onclick=()=>{leaveCreatePageForNavigation();openMessages()};
const profileMenu=$("profileDropdown");
function closeProfileMenu(){
 profileMenu?.classList.add("hidden");
 $("openAccount")?.setAttribute("aria-expanded","false");
}
function openProfileMenuTab(tabId){
 closeProfileMenu();
 if(tabId==="profileTabInfo"||tabId==="profileTabReviews"){
  openAccount();
  requestAnimationFrame(()=>$(tabId)?.click());
 }
}
document.addEventListener("click",event=>{
 const accountButton=event.target.closest("#openAccount");
 const menuItem=event.target.closest("#profileDropdown button[id^='profileMenu']");
 if(accountButton){
  leaveCreatePageForNavigation();
  if(window.matchMedia("(max-width:700px)").matches){openAccount();return;}
  event.preventDefault();
  event.stopPropagation();
  const menu=$("profileDropdown");
  if(!menu)return;
  const shouldOpen=menu.classList.contains("hidden");
  menu.classList.toggle("hidden",!shouldOpen);
  accountButton.setAttribute("aria-expanded",String(shouldOpen));
  return;
 }
 if(menuItem){
  event.preventDefault();
  event.stopPropagation();
  switch(menuItem.id){
   case "profileMenuAbout":openProfileMenuTab("profileTabInfo");break;
   case "profileMenuReviews":openProfileMenuTab("profileTabReviews");break;
   case "profileMenuListings":
    closeProfileMenu();
    if(currentUser()){showHomePage();currentView="mine";render();}else openAccount();
    break;
   case "profileMenuSettings":closeProfileMenu();showSettingsPage();break;
   case "profileMenuLogout":
    closeProfileMenu();
    (async()=>{await unsubscribePushForCurrentUser();const {error}=await supabaseClient.auth.signOut({scope:"local"});if(error){alert("Не удалось выйти: "+error.message);return;}syncAuthUser(null);showHomePage();render();})();
    break;
  }
  return;
 }
 if(!event.target.closest("#profileDropdown"))closeProfileMenu();
},true);
document.addEventListener("keydown",event=>{if(event.key==="Escape")closeProfileMenu();});
$("closeAccount").onclick=showHomePage;$("openFormTop").onclick=()=>{leaveCreatePageForNavigation();openForm()};$("emptyAction").onclick=()=>openForm();$("closeForm").onclick=closeForm;$("closeDetail").onclick=()=>$("detailModal").classList.add("hidden");
$("homeLink").onclick=e=>{e.preventDefault();leaveCreatePageForNavigation();showHomePage()};$("searchInput").oninput=render;
["priceMin","priceMax"].forEach(id=>$(id).addEventListener("input",render));
["cityFilter","sortSelect"].forEach(id=>$(id).addEventListener("change",render));
$("resetFilters").onclick=()=>{$("searchInput").value="";$("cityFilter").value="";$("customCityFilter").value="";$("customCityFilter").classList.add("hidden");$("categoryFilter").value="Все";currentCategory="Все";currentSubcategory="";populateSubcategoryFilter();$("priceMin").value="";$("priceMax").value="";$("sortSelect").value="new";$("electronicsSubcategories").classList.add("hidden");document.querySelectorAll(".category").forEach(b=>b.classList.toggle("active",b.dataset.category==="Все"));render()};
document.querySelectorAll(".tab").forEach(tab=>tab.onclick=()=>{if(tab.dataset.view==="mine"&&!currentUser()){openAccount();return}currentView=tab.dataset.view;render()});
function renderElectronicsSubcategories(){
 const panel=$("electronicsSubcategories");
 panel.innerHTML=`<button type="button" class="subcategory-chip ${currentSubcategory===""?"active":""}" data-subcategory="">Все в категории</button>`+categorySubcategories(currentCategory).map(x=>`<button type="button" class="subcategory-chip ${currentSubcategory===x.name?"active":""}" data-subcategory="${escapeHtml(x.name)}">${escapeHtml(x.name)}</button>`).join("");
 panel.querySelectorAll(".subcategory-chip").forEach(btn=>btn.onclick=()=>{currentSubcategory=btn.dataset.subcategory;$("subcategoryFilter").value=currentSubcategory;renderElectronicsSubcategories();render()});
}
document.querySelectorAll(".category").forEach(btn=>btn.onclick=()=>{
 currentCategory=btn.dataset.category;currentSubcategory="";
 $("categoryFilter").value=currentCategory;populateSubcategoryFilter();
 document.querySelectorAll(".category").forEach(b=>{b.classList.toggle("active",b===btn);if(b.dataset.category==="Электроника")b.setAttribute("aria-expanded",String(b===btn&&currentCategory==="Электроника"))});
 const panel=$("electronicsSubcategories");panel.classList.toggle("hidden",currentCategory==="Все"||!categorySubcategories(currentCategory).length);if(currentCategory!=="Все")renderElectronicsSubcategories();render();
});
function leaveCreatePageForNavigation(){
 const page=$("formModal");
 if(!page||!page.classList.contains("create-page"))return;
 page.classList.add("hidden");
 page.classList.remove("create-page","modal");
 page.classList.add("modal");
 page.querySelector(".create-page-content")?.classList.replace("create-page-content","modal-card");
 editingId="";
}
$("navHome").onclick=()=>{leaveCreatePageForNavigation();showHomePage()};
$("navMessages").onclick=()=>{leaveCreatePageForNavigation();setMobileNavActive("messages");$("profilePage").classList.add("hidden");$("settingsPage").classList.add("hidden");$("wrap").classList.add("subpage-hidden");openMessages()};
$("navCreate").onclick=()=>{setMobileNavActive("create");openForm()};
$("navProfile").onclick=()=>{leaveCreatePageForNavigation();openAccount()};
$("navSettings").onclick=()=>{leaveCreatePageForNavigation();showSettingsPage()};

$("openNotifications").onclick=()=>{leaveCreatePageForNavigation();showNotificationsPage()};
$("settingsBack").onclick=showHomePage;
function openSettingsSection(section){
 const ids=["settingsHub","settingsPersonalGroup","settingsSecurityGroup","settingsAboutGroup","settingsNotificationsGroup"];
 ids.forEach(id=>$(id).classList.toggle("hidden",id!=="settings"+section));
 if(section==="Hub")$("settingsHub").classList.remove("hidden");
 window.scrollTo({top:0,behavior:"instant"});
}
$("settingsProfile").onclick=()=>{
 const u=currentUser();if(!u)return;
 $("settingsDisplayName").value=u.name||"";
 $("settingsPhone").value=u.phone||"";
 $("settingsPhonePublic").checked=authUser?.user_metadata?.phone_public===true;
 $("settingsAbout").value=u.about||authUser?.user_metadata?.about||"";
 
 openSettingsSection("PersonalGroup");
};
$("settingsOpenSecurity").onclick=()=>{openSettingsSection("SecurityGroup");loadEmailChangeSettings()};
$("settingsOpenAbout").onclick=()=>openSettingsSection("AboutGroup");
$("settingsOpenNotifications").onclick=()=>{loadNotificationPreferences();openSettingsSection("NotificationsGroup")};
function notificationPreferencesKey(){const u=currentUser();return "ryadom_notification_preferences_v1:"+String(u?.id||"guest")}
function getNotificationPreferences(){try{return {sound:Boolean(JSON.parse(safeLocalGet(notificationPreferencesKey())||"{}").sound)}}catch{return {sound:false}}}
function saveNotificationPreferences(prefs){safeLocalSet(notificationPreferencesKey(),JSON.stringify(prefs))}
function loadNotificationPreferences(){$("notificationSoundEnabled").checked=getNotificationPreferences().sound;refreshPushStatus().catch(e=>console.warn("Push status:",e))}
function playIncomingMessageSound(){
 try{
  const AudioContextClass=window.AudioContext||window.webkitAudioContext;if(!AudioContextClass)return;
  const ctx=new AudioContextClass(),osc=ctx.createOscillator(),gain=ctx.createGain();
  osc.type="sine";osc.frequency.setValueAtTime(740,ctx.currentTime);osc.frequency.setValueAtTime(990,ctx.currentTime+0.12);
  gain.gain.setValueAtTime(0.0001,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(0.12,ctx.currentTime+0.02);gain.gain.exponentialRampToValueAtTime(0.0001,ctx.currentTime+0.32);
  osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+0.34);osc.onended=()=>ctx.close();
 }catch(e){console.warn("Message notification sound unavailable:",e)}
}
$("notificationSoundEnabled").onchange=()=>{
 const prefs=getNotificationPreferences();prefs.sound=$("notificationSoundEnabled").checked;saveNotificationPreferences(prefs);
};
$("testNotificationSound").onclick=()=>playIncomingMessageSound();
const PUSH_VAPID_PUBLIC_KEY="BHETEgHsEwj0Gg7W3Vrjd-BML-96PS4nBcjUYWyXP9RGA6H-xpQ-ZgXu7y-g3FQdkHCnd0avv24iXi5HTuQhrFw";
function pushBase64ToBytes(value){const pad="=".repeat((4-value.length%4)%4);return Uint8Array.from(atob((value+pad).replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0))}
async function getPushRegistration(){if(!("serviceWorker"in navigator)||!("PushManager"in window))throw new Error("Браузер не поддерживает push.");return navigator.serviceWorker.register(new URL("sw.js?v=notification-navigation-final-20261216",document.baseURI).href,{scope:new URL("./",document.baseURI).pathname})}
async function pushFunctionRequest(payload){const r=await supabaseClient.functions.invoke("web-push",{body:payload});if(r.error)throw r.error;if(r.data?.error)throw new Error(r.data.error);return r.data}
async function unsubscribeLocalPushSubscription(){
 if(!("serviceWorker"in navigator))return;
 try{
  const registration=await navigator.serviceWorker.getRegistration(new URL("./",document.baseURI).pathname);
  const subscription=await registration?.pushManager.getSubscription();
  if(subscription)await subscription.unsubscribe();
 }catch(error){console.warn("Local push unsubscribe failed:",error)}
}
async function unsubscribePushForCurrentUser(){
 if(!authUser)return;
 if(!("serviceWorker"in navigator)){return}
 try{
  const registration=await navigator.serviceWorker.getRegistration(new URL("./",document.baseURI).pathname);
  const subscription=await registration?.pushManager.getSubscription();
  if(!subscription)return;
  const serverCleanup=pushFunctionRequest({action:"unsubscribe",endpoint:subscription.endpoint}).catch(error=>console.warn("Server push unsubscribe failed:",error));
  await Promise.race([serverCleanup,new Promise(resolve=>setTimeout(resolve,1200))]);
  await subscription.unsubscribe();
 }catch(error){console.warn("Push unsubscribe failed:",error);await unsubscribeLocalPushSubscription()}
}
async function refreshPushStatus(){
 const status=$("pushNotificationStatus"),button=$("enablePushNotifications");if(!status||!button)return;
 if(!("Notification"in window)||!("serviceWorker"in navigator)||!("PushManager"in window)){status.textContent="Этот браузер не поддерживает push-уведомления.";button.disabled=true;return}
 if(Notification.permission==="denied"){status.textContent="Уведомления заблокированы в настройках браузера. Разрешите их для этого сайта в настройках браузера.";button.textContent="Уведомления заблокированы";button.disabled=true;return}
 try{
  const reg=await navigator.serviceWorker.getRegistration(new URL("./",document.baseURI).pathname),sub=reg?await reg.pushManager.getSubscription():null;
  if(sub){await pushFunctionRequest({action:"subscribe",subscription:sub.toJSON()});status.textContent="Push-уведомления включены на этом устройстве.";button.textContent="Отключить push-уведомления"}
  else{status.textContent="Push-уведомления выключены на этом устройстве.";button.textContent="Включить push-уведомления"}
  button.disabled=false;
 }catch(e){status.textContent=e.message||"Не удалось проверить push-подписку.";button.disabled=false}
}
$("enablePushNotifications").onclick=async()=>{
 const status=$("pushNotificationStatus"),button=$("enablePushNotifications");button.disabled=true;let created=null;
 try{
  const reg=await getPushRegistration(),existing=await reg.pushManager.getSubscription();
  if(existing){await pushFunctionRequest({action:"unsubscribe",endpoint:existing.endpoint});await existing.unsubscribe();status.textContent="Push-уведомления отключены на этом устройстве.";button.textContent="Включить push-уведомления"}
  else{
   const permission=Notification.permission==="granted"?"granted":await Notification.requestPermission();
   if(permission!=="granted")throw new Error(permission==="denied"?"Вы запретили уведомления. Разрешите их в настройках браузера.":"Разрешение на уведомления не получено.");
   created=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:pushBase64ToBytes(PUSH_VAPID_PUBLIC_KEY)});
   await pushFunctionRequest({action:"subscribe",subscription:created.toJSON()});
   status.textContent="Push-уведомления включены на этом устройстве.";button.textContent="Отключить push-уведомления";
  }
 }catch(e){if(created)try{await created.unsubscribe()}catch(_){}status.textContent=e.message||"Не удалось настроить push-уведомления."}
 finally{button.disabled=false}
};
document.querySelectorAll(".settings-section-back").forEach(button=>button.onclick=()=>openSettingsSection("Hub"));
$("settingsDeleteAccount").onclick=()=>{
 const u=currentUser();
 if(!u||!authUser){alert("Сначала войдите в аккаунт.");return}
 $("deleteAccountDialog").classList.remove("hidden");
};
$("cancelAccountDeletion").onclick=()=>$("deleteAccountDialog").classList.add("hidden");
$("confirmAccountDeletion").onclick=async()=>{
 const button=$("confirmAccountDeletion"),deleteButton=$("settingsDeleteAccount");
 button.disabled=true;button.textContent="Оформляем…";
 try{
  await unsubscribePushForCurrentUser();
  const {data,error}=await supabaseClient.functions.invoke("delete-account",{body:{}});
  if(error){
   let failure=null;
   try{const response=error.context;if(response&&typeof response.clone==="function")failure=await response.clone().json()}catch{}
   if(failure?.finalizing){
    $("deleteAccountDialog").classList.add("hidden");
    await supabaseClient.auth.signOut({scope:"local"});
    syncAuthUser(null);
    showHomePage();
    alert(failure.error||"Окончательное удаление уже началось. Повторно запланировать его нельзя.");
    return;
   }
   throw error;
  }
  if(!data?.success)throw new Error(data?.error||"Не удалось запланировать удаление.");
  $("deleteAccountDialog").classList.add("hidden");
  const date=new Date(data.scheduled_for).toLocaleDateString("ru-RU",{day:"numeric",month:"long",year:"numeric"});
  await supabaseClient.auth.signOut({scope:"local"});
  syncAuthUser(null);
  const revokeWarning=data.sessions_revoked===false?" Не удалось завершить сеансы на других устройствах — выйдите из аккаунта на них вручную.":"";
  const pushNotice=data.push_subscriptions_cleared===false?" Не удалось отключить push-уведомления на других устройствах.":" Push-уведомления отключены на всех устройствах.";
  alert("Удаление профиля запланировано на "+date+". Все данные сохраняются ещё 30 дней. Чтобы восстановить профиль, просто войдите в аккаунт до этой даты."+revokeWarning+pushNotice);
  location.reload();
 }catch(err){
  console.error("Account deletion scheduling failed:",err);
  alert(err.message||"Не удалось запланировать удаление. Попробуйте позже.");
 }finally{
  button.disabled=false;button.textContent="Да, удалить профиль";
  deleteButton.disabled=false;
 }
};
$("settingsPersonalForm").onsubmit=async e=>{
 e.preventDefault();
 const u=currentUser(),button=$("settingsPersonalForm").querySelector('button[type="submit"]'),error=$("settingsPersonalError");
 if(!u||!authUser){error.textContent="Сначала войдите в аккаунт.";return}
 const name=$("settingsDisplayName").value.trim(),phone=$("settingsPhone").value.trim(),about=$("settingsAbout").value.trim(),phonePublic=$("settingsPhonePublic").checked;
 if(!name){error.textContent="Укажите имя.";return}
 const phoneDigits=phone.replace(/\D/g,"");
 if(phonePublic&&(!phone||phoneDigits.length<7||phoneDigits.length>15)){error.textContent="Укажи корректный номер телефона, прежде чем разрешать его показ.";return}
 button.disabled=true;button.textContent="Сохраняем…";error.textContent="";
 try{
  const {data,error:saveError}=await supabaseClient.auth.updateUser({data:{...(authUser.user_metadata||{}),display_name:name,phone,phone_public:phonePublic,about}});
  if(saveError)throw saveError;
  authUser=data.user||authUser;u.name=name;u.phone=phone;u.about=about;u.email=authUser.email||u.email;save();
  const {error:profileSyncError}=await supabaseClient.from("profiles").upsert({id:u.id,display_name:name,about},{onConflict:"id"});
  if(profileSyncError)throw profileSyncError;
  error.textContent="Личные данные сохранены.";
  renderAccount();
 }catch(err){error.textContent=err.message||"Не удалось сохранить данные."}
 finally{button.disabled=false;button.textContent="Сохранить изменения"}
};
$("settingsLogout").onclick=async()=>{await unsubscribePushForCurrentUser();const {error}=await supabaseClient.auth.signOut({scope:"local"});if(error){alert("Не удалось выйти: "+error.message);return}syncAuthUser(null);$("settingsPage").classList.add("hidden");$("wrap").classList.remove("subpage-hidden");showHomePage();render()};
addPasswordEye($("settingsCurrentPassword"));addPasswordEye($("settingsNewPassword"));addPasswordEye($("settingsRepeatPassword"));
$("settingsPasswordForm").onsubmit=async e=>{
 e.preventDefault();
 const errorBox=$("settingsPasswordError"),button=$("settingsPasswordForm").querySelector('button[type="submit"]');
 const currentPassword=$("settingsCurrentPassword").value,password=$("settingsNewPassword").value,repeat=$("settingsRepeatPassword").value;
 errorBox.textContent="";
 if(!currentUser()){errorBox.textContent="Сначала войдите в аккаунт.";return}
 if(!currentPassword){errorBox.textContent="Введи текущий пароль.";return}
 const policyError=passwordPolicyError(password);if(policyError){errorBox.textContent=policyError;return}
 if(password!==repeat){errorBox.textContent="Пароли не совпадают.";return}
 button.disabled=true;button.textContent="Сохраняем…";
 try{
  const {error}=await supabaseClient.auth.updateUser({password,currentPassword});
  if(error)throw error;
  $("settingsPasswordForm").reset();errorBox.textContent="Пароль успешно изменён.";
 }catch(err){const msg=String(err?.message||"");errorBox.textContent=msg.toLowerCase().includes("password should contain at least one character")?"Пароль должен содержать хотя бы одну строчную латинскую букву (a–z), одну заглавную латинскую букву (A–Z) и одну цифру (0–9).":msg||"Не удалось изменить пароль. Попробуйте позже."}
 finally{button.disabled=false;button.textContent="Изменить пароль"}
};
$("listingForm").onsubmit=async e=>{
 e.preventDefault();$("formError").textContent="";
 const user=currentUser();if(!user){$("formError").textContent="Сначала войди в аккаунт.";return}
 const selectedFiles=[...formSelectedFiles];
 const title=$("titleInput").value.trim();
 const city=$("citySelect").value==="__custom__"?$("cityOtherInput").value.trim():$("citySelect").value;
 const priceValue=$("priceInput").value.trim(),price=Number(priceValue);
 if(!title){$("formError").textContent="Укажи название объявления.";return}
 if(!city){$("formError").textContent="Выбери город или впиши название населённого пункта.";return}
 if(!priceValue||!Number.isFinite(price)||price<0){$("formError").textContent="Укажи корректную цену — ноль тоже можно.";return}
 const payload={owner_id:user.id,title,price,category:$("categoryInput").value,subcategory:$("subcategoryInput")?.value||"",city,description:$("descriptionInput").value.trim()};
 const submit=$("listingForm").querySelector('button[type="submit"]');submit.disabled=true;submit.textContent="Сохраняем…";
 let uploadedPhotos=[];
 let databaseSaved=false;
 try{
  const wasEditing=Boolean(editingId);
  const old=wasEditing?listings.find(x=>String(x.id)===String(editingId)):null;
  if(wasEditing&&(!old||old.ownerId!==user.id))throw new Error("Это объявление нельзя изменить.");
  const listingId=wasEditing?String(editingId):crypto.randomUUID();
  const existingPhotos=formExistingPhotos.map(p=>p.url);
  if(existingPhotos.length+selectedFiles.length>10)throw new Error(`В объявлении может быть не больше 10 фотографий. Уже есть: ${existingPhotos.length}.`);
  for(let i=0;i<selectedFiles.length;i++){
   submit.textContent=`Загружаем фото ${i+1} из ${selectedFiles.length}…`;
   if($("photoUploadStatus"))$("photoUploadStatus").textContent=`Загружается ${i+1} из ${selectedFiles.length}: ${selectedFiles[i].name||"фотография"}`;
   uploadedPhotos.push(await uploadListingPhoto(selectedFiles[i],user.id,listingId));
   if($("photoUploadStatus"))$("photoUploadStatus").textContent=`Загружено ${i+1} из ${selectedFiles.length} фотографий`;
  }
  if(selectedFiles.length&&$("photoUploadStatus"))$("photoUploadStatus").textContent=`Все ${selectedFiles.length} новых фотографий загружены. Сохраняем объявление…`;
  const photoEntries=[...formExistingPhotos.map(p=>({key:p.key,url:p.url})),...uploadedPhotos.map((p,index)=>({key:"new:"+index,url:p.url}))];
  photoEntries.sort((a,b)=>(a.key===formMainPhotoKey?-1:0)-(b.key===formMainPhotoKey?-1:0));
  const photoUrls=photoEntries.map(p=>p.url);
  const photoUrl=photoUrls[0]||null;
  const photoSetChanged=!wasEditing||JSON.stringify(getListingPhotos(old||{}))!==JSON.stringify(photoUrls);
  const dbPayload={...payload,photo_url:photoUrl,photo_urls:photoUrls};
  submit.textContent="Сохраняем объявление…";
  let result;
  if(wasEditing){
   result=await supabaseClient.from("listings").update(dbPayload).eq("id",editingId).eq("owner_id",user.id).select("id").single();
  }else{
   result=await supabaseClient.from("listings").insert({id:listingId,...dbPayload}).select("id").single();
  }
  if(result.error)throw result.error;
  databaseSaved=true;
  const keptPhotoSet=new Set(photoUrls);
  const removedPhotoUrls=getListingPhotos(old||{}).filter(url=>!keptPhotoSet.has(url));
  await Promise.all(removedPhotoUrls.map(url=>removeListingPhoto(listingPhotoStoragePath(url))));
  let photoModerationStarted=false;
  if(photoSetChanged&&photoUrl){
   submit.textContent="Проверяем фотографию…";
   try{
    await requestPhotoModeration(photoUrl,listingId);
    photoModerationStarted=true;
   }catch(photoError){
    console.warn("Photo AI moderation failed; listing remains for manual review:",photoError.message||photoError);
   }
  }
  await loadListingsFromSupabase();
  closeForm();$("listingForm").reset();currentView="mine";render();
  
 }catch(err){
  if(uploadedPhotos.length&&!databaseSaved)await Promise.all(uploadedPhotos.map(photo=>removeListingPhoto(photo.path).catch(()=>{})));
  console.error("Listing save failed",err);
  $("formError").textContent="Не удалось сохранить объявление: "+(err.message||"неизвестная ошибка");
 }finally{submit.disabled=false;submit.textContent=editingId?"Сохранить изменения":"Опубликовать объявление";}
};
// Восстанавливаем контекст списка до первого отображения страницы объявления.
const listingHash=new URLSearchParams(location.hash.slice(1));
const listingId=listingHash.get("listing");
if(listingId){
 detailReturnState={
  view:listingHash.get("view")||"all",category:listingHash.get("category")||"Все",subcategory:listingHash.get("subcategory")||"",
  q:listingHash.get("q")||"",city:listingHash.get("city")||"",customCity:listingHash.get("customCity")||"",
  min:listingHash.get("min")||"",max:listingHash.get("max")||"",sort:listingHash.get("sort")||"new",scroll:listingHash.get("scroll")||"0"
 };
 currentView=["all","favorites","mine"].includes(detailReturnState.view)?detailReturnState.view:"all";
 currentCategory=detailReturnState.category;
 currentSubcategory=detailReturnState.subcategory;
 $("searchInput").value=detailReturnState.q;
 $("cityFilter").value=detailReturnState.city;
 $("customCityFilter").value=detailReturnState.customCity;
 $("customCityFilter").classList.toggle("hidden",detailReturnState.city!=="__custom__");
 $("priceMin").value=detailReturnState.min;
 $("priceMax").value=detailReturnState.max;
 $("sortSelect").value=detailReturnState.sort;
 $("categoryFilter").value=currentCategory;
 populateSubcategoryFilter();
 $("subcategoryFilter").value=currentSubcategory;
 document.querySelectorAll(".category").forEach(b=>b.classList.toggle("active",b.dataset.category===currentCategory));
 document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("active",t.dataset.view===currentView));
 const panel=$("electronicsSubcategories");panel.classList.toggle("hidden",currentCategory==="Все"||!categorySubcategories(currentCategory).length);
 if(currentCategory!=="Все")renderElectronicsSubcategories();
}
async function initializeSupabaseAuth(){
 // Сохраняем открытый раздел: мобильный браузер может перезагрузить вкладку при повороте.
 const savedPage=new URLSearchParams(location.search).get("openMessages")==="1"?"messages":(safeSessionGet("ryadom_last_page")||"home");
 const isMobileDevice=window.matchMedia("(hover: none) and (pointer: coarse)").matches;
 let listingRestoredEarly=false;
 document.documentElement.classList.remove("restore-account-page");
 $("wrap")?.classList.remove("subpage-hidden");
 ["profilePage","settingsPage","messagesPage","notificationsPage"].forEach(id=>$(id)?.classList.add("hidden"));
 document.body.classList.remove("messages-open");
 try{
  const {data,error}=await supabaseClient.auth.getSession();
  if(error)throw error;
  syncAuthUser(data.session?.user||null);
  render();
  document.documentElement.classList.remove("auth-profile-pending");
  // Mobile only: open a directly linked listing before waiting for chats/moderator data.
  if(listingId && isMobileDevice){
   try{
    const {data:earlyRow,error:earlyError}=await supabaseClient.from("listings").select("id,owner_id,category,subcategory,title,description,price,city,status,created_at,bumped_at,photo_url,photo_urls").eq("id",listingId).maybeSingle();
    if(earlyError)throw earlyError;
    if(earlyRow){
     const earlyListing=listingFromRow(earlyRow);
     const existingIndex=listings.findIndex(x=>String(x.id)===listingId);
     if(existingIndex>=0)listings[existingIndex]=earlyListing;else listings.push(earlyListing);
     showDetails(earlyListing);
     listingRestoredEarly=true;
    }else{
     showHomePage();
     listingRestoredEarly=true;
    }
   }catch(earlyRestoreError){
    console.error("Mobile listing fast restore failed:",earlyRestoreError);
   }
   if(listingRestoredEarly)document.documentElement.classList.remove("restore-listing-pending");
  }
  safeSessionSet("ryadom_view_orientation",window.matchMedia("(orientation: landscape)").matches?"landscape":"portrait");
  document.documentElement.classList.remove('restore-account-page');
  // На ПК открываем сохранённый раздел сразу после проверки сессии, не ожидая фоновой загрузки данных.
  if(!isMobileDevice&&!listingId){
   switch(savedPage){
    case "profile":openAccount();break;
    case "settings":showSettingsPage();break;
    case "messages":void openMessages();break;
    case "notifications":showNotificationsPage();break;
    default:showHomePage();break;
   }
   document.documentElement.classList.remove("restore-desktop-subpage-pending");
  }
  if(authUser){try{await ensureChatProfile();await loadChatData();subscribeChatRealtime();await loadNotifications();subscribeNotificationRealtime()}catch(chatError){console.warn("Chat/notification initialization:",chatError)}}
  await refreshModeratorAccess();
  supabaseClient.auth.onAuthStateChange((event,sessionData)=>{
   syncAuthUser(sessionData?.user||null);
   queueMicrotask(()=>{void (async()=>{
   if(authUser&&(event==="SIGNED_IN"||event==="INITIAL_SESSION")){
    try{
     const {data:restoreData,error:restoreError}=await supabaseClient.functions.invoke("restore-account",{body:{}});
     let restoreFailure=null;
     if(restoreError){
      try{const response=restoreError.context;if(response&&typeof response.clone==="function")restoreFailure=await response.clone().json()}catch{}
      if(!restoreFailure?.finalizing)throw restoreError;
     }
     if(restoreFailure?.finalizing){alert(restoreFailure.error||"Окончательное удаление уже началось. Восстановление больше недоступно.");await unsubscribePushForCurrentUser();await supabaseClient.auth.signOut({scope:"local"});syncAuthUser(null);showHomePage();}
     else if(restoreData?.expired){alert(restoreData.error||"Срок восстановления истёк. Профиль будет удалён по расписанию.");await unsubscribePushForCurrentUser();await supabaseClient.auth.signOut({scope:"local"});syncAuthUser(null);showHomePage();}
     else if(restoreData?.restored)alert("Вы снова вошли в аккаунт. Запланированное удаление отменено, профиль восстановлен. Push-уведомления на этом устройстве отключены. При необходимости включите их снова в настройках.");
    }catch(restoreError){console.warn("Account restoration check failed:",restoreError);alert("Не удалось проверить восстановление аккаунта. Обновите страницу и попробуйте войти снова.")}
   }
   if(authUser){try{await ensureChatProfile();await loadChatData();subscribeChatRealtime();await loadNotifications();subscribeNotificationRealtime()}catch(chatError){console.warn("Chat/notification auth sync:",chatError)}}else{if(chatRealtimeChannel){supabaseClient.removeChannel(chatRealtimeChannel);chatRealtimeChannel=null}if(notificationRealtimeChannel){supabaseClient.removeChannel(notificationRealtimeChannel);notificationRealtimeChannel=null}chatConversations=[];messages=[];notifications=[];updateMessageCount();updateNotificationCount()}
   await refreshModeratorAccess();
   if(event==="PASSWORD_RECOVERY")showPasswordRecoveryForm();
   try{await loadListingsFromSupabase()}catch(err){console.error("Listings load failed",err)}
   render();updateMessageCount();
   })();});
  });
 }catch(err){
  document.documentElement.classList.remove("restore-account-page");
  $("wrap")?.classList.remove("subpage-hidden");
  syncAuthUser(null);
  render();
  document.documentElement.classList.remove("auth-profile-pending");
  console.error("Supabase Auth initialization failed:",err);
  alert("Не удалось подключиться к авторизации. Проверь подключение к интернету и настройки Supabase.");
 }
 try{await loadListingsFromSupabase()}catch(err){console.error("Listings load failed",err);alert("Не удалось загрузить объявления из базы: "+(err.message||"проверь RLS-политики таблицы listings."))}
 render();updateMessageCount();
 // Восстанавливаем последний раздел после перезагрузки мобильной вкладки.
 if(listingId && !listingRestoredEarly){
  let linkedListing=listings.find(x=>String(x.id)===listingId);
  if(!linkedListing){
   const {data:linkedRow,error:linkedError}=await supabaseClient.from("listings").select("id,owner_id,category,subcategory,title,description,price,city,status,created_at,bumped_at,photo_url,photo_urls").eq("id",listingId).maybeSingle();
   if(linkedError)console.error("Listing restore failed:",linkedError);
   if(linkedRow){
    linkedListing=listingFromRow(linkedRow);
    listings.push(linkedListing);
   }
  }
  if(linkedListing)showDetails(linkedListing);
  else showHomePage();
 }else if(isMobileDevice){
  switch(savedPage){
   case "profile":openAccount();break;
   case "settings":showSettingsPage();break;
   case "messages":await openMessages();break;
   case "notifications":showNotificationsPage();break;
   default:showHomePage();break;
  }
 }
 document.documentElement.classList.remove("restore-subpage-pending","restore-desktop-subpage-pending","restore-desktop-listing-pending","restore-listing-pending");
}
// Кнопка на баннере только переводит к поиску, без анимаций и визуальных эффектов.
const heroSearchLink=document.getElementById("heroSearchLink");
heroSearchLink?.addEventListener("click",event=>{
 event.preventDefault();
 const searchLine=document.querySelector(".search-line");
 const searchInput=document.getElementById("searchInput");
 if(!searchLine||!searchInput)return;
 searchLine.scrollIntoView({behavior:"auto",block:"center"});
 searchInput.focus({preventScroll:true});
});

initializeSupabaseAuth();
