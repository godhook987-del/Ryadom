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
    const listingId = typeof body?.listingId === "string" ? body.listingId : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(listingId)) {
      return reply({ error: "Некорректное объявление." }, 400, origin);
    }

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
      .select("owner_id,status")
      .eq("id", listingId)
      .maybeSingle();
    if (listingError) throw listingError;
    if (!listing || listing.status !== "published" || listing.owner_id === requester.id) {
      return reply({ available: false }, 200, origin);
    }

    const { data: allowed, error: limitError } = await admin.rpc("consume_phone_reveal_limit", {
      p_user_id: requester.id
    });
    if (limitError) throw limitError;
    if (allowed !== true) return reply({ error: "Слишком много запросов. Попробуйте позже." }, 429, origin);

    const { data: ownerData, error: ownerError } = await admin.auth.admin.getUserById(listing.owner_id);
    if (ownerError) throw ownerError;
    const metadata = ownerData?.user?.user_metadata || {};
    if (metadata.phone_public !== true) return reply({ available: false }, 200, origin);

    const rawPhone = typeof metadata.phone === "string" ? metadata.phone.trim() : "";
    const phone = rawPhone.replace(/[^+\d]/g, "");
    if (!/^\+?\d{7,15}$/.test(phone)) return reply({ available: false }, 200, origin);

    return reply({ available: true, phone }, 200, origin);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) return reply({ error: "Слишком большой запрос." }, 413, origin);
    if (error instanceof SyntaxError) return reply({ error: "Некорректный JSON." }, 400, origin);
    console.error("Seller phone reveal failed:", error);
    return reply({ error: "Не удалось получить номер телефона." }, 500, origin);
  }
});