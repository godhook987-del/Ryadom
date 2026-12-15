Deno.serve(async () => new Response(JSON.stringify({ error: "Migration endpoint disabled" }), {
  status: 410,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
}));
