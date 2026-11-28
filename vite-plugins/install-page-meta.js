// Build-only Vite plugin: emits dist/install/index.html — the same app shell as
// dist/index.html, but with link-preview meta tags for https://cityroute.ge/install.
// Link crawlers (Telegram, Facebook, …) do not run JavaScript and Vercel serves an
// existing static file before its SPA rewrite, so /install shows its own preview card.
// The app itself (React route /install) is unchanged.

const INSTALL_URL = 'https://cityroute.ge/install'
const INSTALL_TITLE = 'CityRoute — აპის ინსტალაცია'
const INSTALL_DESCRIPTION = 'დააინსტალირე CityRoute და გამოიყენე მარტივად. 📲 აპის ინსტალაცია ერთი ღილაკით.'
const INSTALL_IMAGE = 'https://cityroute.ge/og-install.png'

export function installPageHtml(indexHtml) {
  const start = indexHtml.indexOf('<!-- og:start')
  const end = indexHtml.indexOf('<!-- og:end -->')
  if (start < 0 || end < 0) throw new Error('index.html is missing the og:start / og:end markers')
  const tags = [
    '<!-- og:start (generated for /install) -->',
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="CityRoute" />',
    '<meta property="og:locale" content="ka_GE" />',
    `<meta property="og:title" content="${INSTALL_TITLE}" />`,
    `<meta property="og:description" content="${INSTALL_DESCRIPTION}" />`,
    `<meta property="og:url" content="${INSTALL_URL}" />`,
    `<meta property="og:image" content="${INSTALL_IMAGE}" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="CityRoute — აპის ინსტალაცია" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${INSTALL_TITLE}" />`,
    `<meta name="twitter:description" content="${INSTALL_DESCRIPTION}" />`,
    `<meta name="twitter:image" content="${INSTALL_IMAGE}" />`,
  ].join('\n    ')
  return (indexHtml.slice(0, start) + tags + '\n    ' + indexHtml.slice(end))
    .replace(/<title>[^<]*<\/title>/, `<title>${INSTALL_TITLE}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${INSTALL_DESCRIPTION}$2`)
}

export function installPageMeta() {
  return {
    name: 'cityroute-install-page-meta',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const index = bundle['index.html']
      if (!index || index.type !== 'asset') return
      this.emitFile({ type: 'asset', fileName: 'install/index.html', source: installPageHtml(String(index.source)) })
    },
  }
}
