import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://godhook987-del.github.io",
  "https://ryadom-site.godhook987.workers.dev",
  "https://ryadom.deploya.ru"
]);

class PayloadTooLargeError extends Error {}

async function readJsonBody(req: Request, maxBytes = 8192): Promise<Record<string, unknown>> {
  const reader = req.body?.getReader();
  if (!reader) throw new SyntaxError("Missing request body");
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new PayloadTooLargeError("Request body too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SyntaxError("Expected a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function corsHeaders(origin: string) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Vary": "Origin"
  };
}
function json(data: unknown, status = 200, origin = "null") {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json", "Cache-Control": "no-store, max-age=0" }
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  const responseOrigin = allowedOrigins.has(origin) ? origin : "null";
  if (req.method === "OPTIONS") {
    if (!allowedOrigins.has(origin)) return new Response("Forbidden", { status: 403 });
    return new Response("ok", { headers: corsHeaders(origin) });
  }
  if (req.method !== "POST") return json({ error: "Используйте POST" }, 405, responseOrigin);
  if (!allowedOrigins.has(origin)) return json({ error: "Источник запроса не разрешён" }, 403, responseOrigin);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) return json({ error: "Требуется вход в аккаунт" }, 401, responseOrigin);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const aiSecret = Deno.env.get("RYADOM_AI_SECRET");
    if (!supabaseUrl || !anonKey || !serviceKey || !aiSecret) {
      console.error("Required server environment variable is missing");
      return json({ error: "Серверная настройка не завершена" }, 503, responseOrigin);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authHeader } }
    });
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    const user = userData?.user;
    if (userError || !user) return json({ error: "Сессия недействительна" }, 401, responseOrigin);

    const body = await readJsonBody(req);
    const imageUrl = typeof body.imageUrl === "string" ? body.imageUrl : "";
    const listingId = typeof body.listingId === "string" ? body.listingId : "";
    if (!imageUrl || !listingId) return json({ error: "Не хватает данных фотографии" }, 400, responseOrigin);
    if (imageUrl.length > 2048 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(listingId)) {
      return json({ error: "Некорректные данные фотографии" }, 400, responseOrigin);
    }

    let image: URL;
    try { image = new URL(imageUrl); }
    catch { return json({ error: "Некорректная ссылка фотографии" }, 400, responseOrigin); }
    if (image.protocol !== "https:" || image.hostname !== "hdxnuoogaoyzijgnbzql.supabase.co" || image.port || image.username || image.password) {
      return json({ error: "Адрес фотографии не разрешён" }, 403, responseOrigin);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: listing, error: listingError } = await admin
      .from("listings").select("id, owner_id, photo_url, status")
      .eq("id", listingId).maybeSingle();
    if (listingError || !listing || listing.photo_url !== imageUrl) {
      return json({ error: "Объявление или фотография не найдены" }, 404, responseOrigin);
    }

    const expectedPrefix = `/storage/v1/object/public/listing-photos/${listing.owner_id}/${listingId}/`;
    if (!image.pathname.startsWith(expectedPrefix)) {
      return json({ error: "Фотография не принадлежит этому объявлению" }, 403, responseOrigin);
    }

    if (user.id !== listing.owner_id) {
      const { data: moderator, error: moderatorError } = await userClient.rpc("is_current_user_moderator");
      if (moderatorError || moderator !== true) {
        return json({ error: "Повторная проверка доступна только владельцу объявления или модератору" }, 403, responseOrigin);
      }
      if (listing.status !== "pending_review") {
        return json({ error: "Модератор может повторно проверять только объявления на проверке" }, 403, responseOrigin);
      }
    }

    // Fixed server-side quota: 5 checks/hour for owners, 30/hour for moderators.
    // Fail closed if the quota service is unavailable; never call the paid AI worker
    // when the server-side check cannot be completed.
    const { data: limitAllowed, error: limitError } = await userClient.rpc("consume_photo_moderation_limit");
    if (limitError) {
      console.error("Photo moderation rate limit check failed:", limitError.message);
      return json({ error: "Не удалось проверить лимит. Попробуйте позже." }, 503, responseOrigin);
    }
    if (limitAllowed !== true) {
      return json({ error: "Достигнут лимит проверок фотографий. Попробуйте позже." }, 429, responseOrigin);
    }

    const workerResponse = await fetch("https://ryadom-ai.godhook987.workers.dev/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${aiSecret}` },
      body: JSON.stringify({ imageUrl })
    });
    const raw = await workerResponse.text();
    let workerData: unknown;
    try { workerData = JSON.parse(raw); } catch { workerData = { raw: raw.slice(0, 3000) }; }
    if (!workerResponse.ok) {
      console.error("AI worker failure:", workerResponse.status, JSON.stringify(workerData).slice(0, 3000));
      return json({ error: "AI-сервер не смог проверить фотографию. Повторите позже." }, 502, responseOrigin);
    }
    if (!workerData || typeof workerData !== "object" || Array.isArray(workerData)) {
      console.error("AI worker returned a non-object response");
      return json({ error: "AI-сервер вернул некорректный результат" }, 502, responseOrigin);
    }

    const analysis = (workerData as Record<string, unknown>).result;
    if ((workerData as Record<string, unknown>).success !== true ||
        !analysis || typeof analysis !== "object" || Array.isArray(analysis) ||
        Object.keys(analysis as Record<string, unknown>).length === 0) {
      console.error("AI worker returned an empty or unsuccessful analysis:", JSON.stringify(workerData).slice(0, 1500));
      return json({
        error: "AI-сервер не вернул содержательный результат анализа",
        details: "Проверка не сохранена. Повторите позже или передайте фотографию на ручную модерацию."
      }, 502, responseOrigin);
    }

    const { error: saveError } = await admin.from("listing_photo_ai_results").upsert({
      listing_id: listingId,
      result: workerData,
      checked_at: new Date().toISOString()
    }, { onConflict: "listing_id" });
    if (saveError) {
      console.error("Saving AI result failed:", saveError.message);
      return json({ error: "Проверка выполнена, но результат не удалось сохранить" }, 500, responseOrigin);
    }

    return json({ success: true, analysis: workerData }, 200, responseOrigin);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return json({ error: "Слишком большой запрос." }, 413, responseOrigin);
    if (error instanceof SyntaxError) return json({ error: "Некорректный JSON." }, 400, responseOrigin);
    console.error("Photo moderation failed:", error instanceof Error ? error.message : String(error));
    return json({ error: "Ошибка проверки фотографии" }, 500, responseOrigin);
  }
});