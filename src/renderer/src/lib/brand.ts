// Brand icons (Minecraft, the loaders, the server types, the add-on catalogs) ship
// inside the app, so they show on networks that block game sites and with no internet.
const files = import.meta.glob('../assets/brand/*.{png,jpg}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>

const byName: Record<string, string> = {}
for (const [path, url] of Object.entries(files)) byName[path.replace(/^.*\/|\.\w+$/g, '')] = url

// Folia and Hangar are PaperMC projects and use its mark.
const ALIAS: Record<string, string> = { folia: 'paper', hangar: 'paper' }

/** The icon bundled with the app for a brand, if there is one. */
export function bundledBrand(name: string): string | undefined {
  return byName[ALIAS[name] ?? name]
}
