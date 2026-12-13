// The hosted app's way to Koios, whose replies a web page may not read itself.
// Same job as the proxy in vite.config.ts. It forwards only what the app uses,
// to preprod only, so it is of no use as an open proxy.

const ALLOWED = /^api\/v1\/(tip|address_info|tx_info|tx_cbor|block_info|script_info|epoch_params|ogmios|submittx)$/;

export async function onRequest({ request, params, env }) {
  const path = [params.path ?? []].flat().join("/");
  if (!ALLOWED.test(path)) return new Response("Not found", { status: 404 });
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const headers = new Headers({ accept: "application/json" });
  const type = request.headers.get("content-type");
  if (type) headers.set("content-type", type);
  if (env.KOIOS_TOKEN) headers.set("authorization", `Bearer ${env.KOIOS_TOKEN}`);

  const reply = await fetch(`https://preprod.koios.rest/${path}${new URL(request.url).search}`, {
    method: request.method,
    headers,
    body: request.method === "POST" ? await request.arrayBuffer() : undefined,
  });
  return new Response(reply.body, {
    status: reply.status,
    headers: {
      "content-type": reply.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    },
  });
}
