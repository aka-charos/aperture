/**
 * Media Proxy Routes
 * Proxies images from Emby/Jellyfin to avoid mixed content issues
 * when accessing Aperture through a reverse proxy
 */

import type { FastifyPluginAsync } from 'fastify'
import { getMediaServerConfig } from '@aperture/core'
import { mediaProxySchemas } from './schemas.js'
import { requireAuth } from '../../plugins/auth.js'
import { fallbackQuery, retryWithoutEncoding, withDefaultImageOptions } from './imageSize.js'
import { imageContentType } from './imageType.js'
import { imageCacheControl } from './cacheControl.js'

/**
 * How long one image may take, reading the body included. A longer wait only holds
 * a browser connection for longer: a failure here costs one poster, which the next
 * page view asks for again, since only a success is cached. Set well above the
 * median measured for these images on the live instance, about half a second, so
 * it catches a stall rather than a slow resize.
 */
const IMAGE_DEADLINE_MS = 15_000

const mediaProxyRoutes: FastifyPluginAsync<{ timeoutMs?: number }> = async (
  fastify,
  { timeoutMs = IMAGE_DEADLINE_MS }
) => {
  // Register schemas
  // Logged once per process: a server without the encoding fails every sized image the same way.
  let warnedNoEncoding = false

  for (const [name, schema] of Object.entries(mediaProxySchemas)) {
    fastify.addSchema({ $id: name, ...schema })
  }

  /**
   * GET /api/media/images/*
   * Proxies image requests to the media server
   * 
   * Examples:
   * - /api/media/images/Items/{itemId}/Images/Primary
   * - /api/media/images/Items/{itemId}/Images/Backdrop
   * - /api/media/images/Persons/{name}/Images/Primary
   * - /api/media/images/Users/{userId}/Images/Primary
   */
  // Gated: this proxies ANY media-server image path using the admin API key,
  // so open it is an unauthenticated read of the media server through us --
  // including `/Users/{id}/Images/Primary`. Posters are loaded by same-origin
  // `<img>` tags, which carry the session cookie, so nothing in the app has
  // to change.
  fastify.get('/api/media/images/*', { preHandler: requireAuth }, async (request, reply) => {
    // Extract the path after /api/media/images/
    const imagePath = (request.params as { '*': string })['*']

    if (!imagePath) {
      return reply.status(400).send({ error: 'Image path required' })
    }

    // Get media server config
    let config
    try {
      config = await getMediaServerConfig()
    } catch {
      return reply.status(503).send({ error: 'Media server not configured' })
    }

    if (!config.baseUrl || !config.apiKey) {
      return reply.status(503).send({ error: 'Media server not configured' })
    }

    // Build the full URL to the media server
    // Preserve any query parameters from the original request, adding a width,
    // quality and format the caller did not name, or the server sends the
    // original file at near-lossless quality (imageSize.ts).
    const rawQuery = request.url.includes('?')
      ? request.url.substring(request.url.indexOf('?'))
      : ''
    const queryString = withDefaultImageOptions(imagePath, rawQuery)
    const imageUrl = `${config.baseUrl}/${imagePath}${queryString}`
    const plainQuery = fallbackQuery(imagePath, rawQuery)

    // Ends the upstream request on the deadline, or as soon as the browser leaves.
    const disconnected = new AbortController()
    const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(timeoutMs)])
    const cancel = () => {
      if (!reply.raw.writableEnded) disconnected.abort()
    }
    reply.raw.once('close', cancel)

    try {
      const headers = {
        'X-Emby-Authorization': `MediaBrowser Client="Aperture", Device="Aperture Server", DeviceId="aperture-server", Version="1.0.0", Token="${config.apiKey}"`,
      }
      let response = await fetch(imageUrl, { signal, headers })

      // A server that cannot encode the format asked for still has the image:
      // ask once more without the encoding (imageSize.ts), under the same deadline.
      if (plainQuery != null && retryWithoutEncoding(response.status)) {
        await response.body?.cancel()
        if (!warnedNoEncoding) {
          warnedNoEncoding = true
          fastify.log.warn(
            { status: response.status, imagePath },
            'Media server refused an image with quality/format set; asked again without them (logged once per process)'
          )
        }
        response = await fetch(`${config.baseUrl}/${imagePath}${plainQuery}`, { signal, headers })
      }

      if (!response.ok) {
        await response.body?.cancel()
        if (response.status === 404) {
          return reply.status(404).send({ error: 'Image not found' })
        }
        throw new Error(`Media server returned ${response.status}`)
      }

      const buffer = Buffer.from(await response.arrayBuffer())
      const contentType = imageContentType(response.headers.get('content-type'), buffer)

      // Decided from the address the browser asked for, not the one sent on
      // (cacheControl.ts says why).
      reply.header('Cache-Control', imageCacheControl(rawQuery))
      reply.header('Content-Type', contentType)

      return reply.send(buffer)
    } catch (err) {
      if (disconnected.signal.aborted) return reply.status(499).send({ error: 'Client closed the request' })
      if (signal.aborted) return reply.status(504).send({ error: 'Media server image timed out' })
      fastify.log.error({ err, imagePath }, 'Failed to fetch image from media server')
      return reply.status(502).send({ error: 'Failed to fetch image from media server' })
    } finally {
      reply.raw.removeListener('close', cancel)
    }
  })
}

export default mediaProxyRoutes
