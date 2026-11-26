export async function onRequest(context: any) {
  const url = new URL(context.request.url)

  // Serve static assets directly
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/sw.js' ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.ico') ||
    url.pathname.endsWith('.webmanifest')
  ) {
    return await context.next()
  }

  // SPA fallback: serve index.html for all client-side routes
  const indexUrl = new URL(context.request.url)
  indexUrl.pathname = '/index.html'
  return await context.env.ASSETS.fetch(new Request(indexUrl.toString(), context.request))
}
