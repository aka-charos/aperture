/**
 * Video quality mapping shared by the Emby and Jellyfin mappers.
 *
 * Both servers return MediaStreams inside each MediaSources entry when the
 * item request includes Fields=MediaSources, with the same Type/Codec/Width/Height shape.
 */

import type { RawMediaSource } from './mediaFiles.js'

/** The part of a source this reads; the shape is `mediaFiles.ts`'s, shared with the file popover. */
export type VideoQualitySource = Pick<RawMediaSource, 'Container' | 'MediaStreams'>

export function mapVideoQuality(primarySource: VideoQualitySource | undefined) {
  const videoStream = primarySource?.MediaStreams?.find((s) => s.Type === 'Video')
  const audioStream = primarySource?.MediaStreams?.find((s) => s.Type === 'Audio')

  return {
    videoResolution:
      videoStream?.Width && videoStream?.Height
        ? `${videoStream.Width}x${videoStream.Height}`
        : undefined,
    videoCodec: videoStream?.Codec,
    audioCodec: audioStream?.Codec,
    container: primarySource?.Container,
  }
}
