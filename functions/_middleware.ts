export async function onRequest(context: any) {
  const { request, env } = context;

  // Try to serve the requested path as a static asset
  const response = await env.ASSETS.fetch(request);

  // If the asset exists (200), return it directly
  if (response.status === 200) {
    return response;
  }

  // SPA fallback: serve index.html for all client-side routes
  const indexUrl = new URL(request.url);
  indexUrl.pathname = '/index.html';
  return await env.ASSETS.fetch(new Request(indexUrl.toString(), request));
}
