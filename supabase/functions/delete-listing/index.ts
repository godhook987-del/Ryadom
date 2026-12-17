import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set([
  "https://godhook987-del.github.io",
  "https://ryadom-site.godhook987.workers.dev",
  "https://ryadom.deploya.ru"
]);

class PayloadTooLargeError extends Error {}

async function readJsonBody(req: Request, maxBytes = 4096): Promise<Record<string, unknown>> {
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

function cors(origin: string) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Vary": "Origin"
  };
}

function reply(data: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...cors(origin),
      "Content-Type": "application/json",
      "Cache-Control": "no-store, max-age=0"
    }
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function removePrefix(admin: any, bucketName: string, prefix: string) {
  const bucket = admin.storage.from(bucketName);
  const paths: string[] = [];

  async function collect(folder: string): Promise<void> {
    let offset = 0;
    while (true) {
      const { data, error } = await bucket.list(folder, {
        limit: 100,
        offset,
        sortBy: { column: "name", order: "asc" }
      });
      if (error) throw new Error("Не удалось получить файлы из " + bucketName + ": " + error.message);
      const entries = data || [];
      for (const entry of entries) {
        const path = folder + "/" + entry.name;
        if (entry.id) paths.push(path);
        else await collect(path);
      }
      if (entries.length < 100) break;
      offset += entries.length;
    }
  }

  await collect(prefix);
  for (let index = 0; index < paths.length; index += 100) {
    const { error } = await bucket.remove(paths.slice(index, index + 100));
    if (error) throw new Error("Не удалось удалить файлы из " + bucketName + ": " + error.message);
  }
  return paths.length;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") {
    return allowedOrigins.has(origin)
      ? new Response("ok", { headers: cors(origin) })
      : new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return reply({ error: "Используйте POST." }, 405, origin);
  if (!allowedOrigins.has(origin)) return reply({ error: "Источник запроса не разрешён." }, 403, origin);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) return reply({ error: "Войдите в аккаунт." }, 401, origin);

    const body = await readJsonBody(req);
    const listingId = body?.listingId;
    if (!isUuid(listingId)) return reply({ error: "Некорректное объявление." }, 400, origin);

    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const userClient = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authHeader } }
    });
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    const requester = userData?.user;
    if (userError || !requester) return reply({ error: "Сессия истекла. Войдите снова." }, 401, origin);

    const admin = createClient(url, service, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const { data: listing, error: listingError } = await admin
      .from("listings")
      .select("id,owner_id")
      .eq("id", listingId)
      .maybeSingle();
    if (listingError) throw listingError;
    if (!listing) return reply({ error: "Объявление уже удалено." }, 404, origin);

    const isOwner = listing.owner_id === requester.id;
    const { data: moderator, error: moderatorError } = await admin
      .from("moderators")
      .select("user_id")
      .eq("user_id", requester.id)
      .maybeSingle();
    if (moderatorError) throw moderatorError;
    if (!isOwner && !moderator) return reply({ error: "Нет прав на удаление этого объявления." }, 403, origin);

    const { data: conversations, error: conversationsError } = await admin
      .from("conversations")
      .select("id,buyer_id,seller_id")
      .eq("listing_id", listingId);
    if (conversationsError) throw conversationsError;

    const chatPrefixes = new Set<string>();
    for (const conversation of conversations || []) {
      for (const participantId of new Set([conversation.buyer_id, conversation.seller_id])) {
        chatPrefixes.add(participantId + "/chat/" + conversation.id);
      }
    }

    // Delete the database record first. Cascades remove conversations/messages;
    // storage cleanup must never destroy media while a listing still exists.
    const { data: deleted, error: deleteError } = await admin
      .from("listings")
      .delete()
      .eq("id", listingId)
      .select("id")
      .maybeSingle();
    if (deleteError) throw deleteError;
    if (!deleted) return reply({ error: "Объявление уже удалено." }, 404, origin);

    let removedChatFiles = 0;
    let removedLegacyChatPhotos = 0;
    let removedListingPhotos = 0;
    const cleanupErrors: string[] = [];
    for (const prefix of chatPrefixes) {
      try {
        removedChatFiles += await removePrefix(admin, "chat-media", prefix);
      } catch (error) {
        cleanupErrors.push(String(error instanceof Error ? error.message : error));
      }
      try {
        removedLegacyChatPhotos += await removePrefix(admin, "listing-photos", prefix);
      } catch (error) {
        cleanupErrors.push(String(error instanceof Error ? error.message : error));
      }
    }
    try {
      removedListingPhotos = await removePrefix(admin, "listing-photos", listing.owner_id + "/" + listingId);
    } catch (error) {
      cleanupErrors.push(String(error instanceof Error ? error.message : error));
    }
    if (cleanupErrors.length) {
      console.error("Listing deleted, but some media cleanup failed:", cleanupErrors);
    }

    return reply({
      success: true,
      deletedConversationCount: (conversations || []).length,
      removedChatFiles,
      removedLegacyChatPhotos,
      removedListingPhotos,
      cleanupPending: cleanupErrors.length > 0
    }, 200, origin);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return reply({ error: "Слишком большой запрос." }, 413, origin);
    if (error instanceof SyntaxError) return reply({ error: "Некорректный JSON." }, 400, origin);
    console.error("Delete listing failed:", error);
    return reply({ error: "Не удалось удалить объявление и связанные файлы. Попробуйте ещё раз." }, 500, origin);
  }
});