export async function onRequest(context: any) {
  const { request, env } = context
  const url = new URL(request.url)

  // Static assets: serve directly
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/sw.js' ||
    /\.(css|js|png|jpg|jpeg|gif|svg|ico|woff|woff2|ttf|eot|webmanifest|json)$/i.test(url.pathname)
  ) {
    return await env.ASSETS.fetch(request)
  }

  // SPA fallback: all other routes serve index.html
  const indexUrl = new URL(request.url)
  indexUrl.pathname = '/index.html'
  return await env.ASSETS.fetch(new Request(indexUrl.toString(), request))
}
