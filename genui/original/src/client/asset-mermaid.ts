/** The diagram engine of a saved page: Pele, as Pi's pages draw Mermaid. Only an HTML export reads this file. */
import { render } from 'pele'

const page = globalThis as unknown as { __GenuiAssets__?: Record<string, unknown> }
const assets = page.__GenuiAssets__ ?? (page.__GenuiAssets__ = {})
assets.mermaid = { render }
