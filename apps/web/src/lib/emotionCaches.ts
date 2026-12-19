import createCache from '@emotion/cache'
import rtlPlugin from 'stylis-plugin-rtl'
import { prefixer } from 'stylis'

/** Styles for a left-to-right tree, and for one mirrored by the RTL plugin. */
export const cacheLtr = createCache({ key: 'mui', prepend: true })
export const cacheRtl = createCache({
  key: 'muirtl',
  prepend: true,
  stylisPlugins: [prefixer, rtlPlugin],
})
