/**
 * The music video, drawn by the native engine.
 *
 * Rendering is a bare SurfaceView the engine's own player writes frames into.
 * React never touches the frames: it says which video, where the song is, and
 * whether it is paused — the engine keeps the picture on the beat.
 */
import React from 'react';
import {
  StyleSheet,
  UIManager,
  requireNativeComponent,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';

interface VideoSurfaceProps extends ViewProps {
  videoId?: string;
  /** The audio player's position in seconds; the picture is nudged onto it. */
  position?: number;
  /** The same number, under the name the native prop uses. */
  syncPosition?: number;
  paused?: boolean;
  style?: StyleProp<ViewStyle>;
}

const Native =
  UIManager.getViewManagerConfig?.('EsmVideoView') != null
    ? requireNativeComponent<VideoSurfaceProps>('EsmVideoView')
    : null;

export function VideoSurface({
  videoId,
  position = 0,
  paused = false,
  style,
}: VideoSurfaceProps): React.JSX.Element | null {
  if (!Native) return null;
  return (
    <Native
      videoId={videoId}
      syncPosition={Number(position) || 0}
      paused={paused}
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, style]}
    />
  );
}

export const hasVideoSurface = Native != null;
