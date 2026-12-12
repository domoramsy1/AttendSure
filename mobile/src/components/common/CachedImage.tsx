// AttendSure Mobile - Offline-Safe Cached Image Component
// File: D:\AttendSure\mobile\src\components\common\CachedImage.tsx

/**
 * Renders school logos, teacher avatars, and student photos seamlessly both
 * online and offline. Checks the durable local expo-file-system media cache
 * immediately, quietly caches remote images to disk while online, and falls
 * back cleanly to custom initials/icon content if no photo exists.
 */

import React, { useEffect, useRef, useState } from 'react';
import { type ImageStyle, type StyleProp } from 'react-native';
import { Image, type ImageContentFit } from 'expo-image';
import {
  cacheRemoteMediaToDisk,
  getCachedLocalMediaUri,
  getCachedLocalMediaUriSync,
  type OfflineMediaScope,
} from '../../utils/offlineMediaCache';
import { isSafeUrl } from '../../constants/theme';

export interface CachedImageProps {
  uri?: string | null;
  scope?: OfflineMediaScope;
  style?: StyleProp<ImageStyle>;
  contentFit?: ImageContentFit;
  fallback?: React.ReactNode;
  onError?: () => void;
  accessibilityLabel?: string;
}

export const CachedImage: React.FC<CachedImageProps> = ({
  uri,
  scope = 'private',
  style,
  contentFit = 'cover',
  fallback = null,
  onError,
  accessibilityLabel,
}) => {
  const safeRemoteUri = uri && isSafeUrl(uri) ? uri : null;
  const mountedRef = useRef(true);
  const [resolvedUri, setResolvedUri] = useState<string | null>(() => {
    if (!safeRemoteUri) return null;
    return getCachedLocalMediaUriSync(safeRemoteUri) || safeRemoteUri;
  });
  const [failed, setFailed] = useState<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setFailed(false);

    if (!safeRemoteUri) {
      setResolvedUri(null);
      return;
    }

    const syncLocal = getCachedLocalMediaUriSync(safeRemoteUri);
    setResolvedUri(syncLocal || safeRemoteUri);

    void (async () => {
      const localExisting = await getCachedLocalMediaUri(safeRemoteUri);
      if (!active) return;
      if (localExisting) {
        setResolvedUri(localExisting);
        setFailed(false);
        return;
      }
      const downloaded = await cacheRemoteMediaToDisk(safeRemoteUri, scope);
      if (!active) return;
      if (downloaded) {
        setResolvedUri(downloaded);
        setFailed(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [safeRemoteUri, scope]);

  if (!resolvedUri || failed) {
    return <>{fallback}</>;
  }

  return (
    <Image
      source={{ uri: resolvedUri }}
      style={style}
      contentFit={contentFit}
      cachePolicy="memory-disk"
      accessibilityLabel={accessibilityLabel}
      onError={() => {
        // If a remote URL failed while offline, double-check local disk before falling back
        if (safeRemoteUri && resolvedUri === safeRemoteUri) {
          void getCachedLocalMediaUri(safeRemoteUri).then((diskUri) => {
            if (!mountedRef.current) return;
            if (diskUri && diskUri !== resolvedUri) {
              setResolvedUri(diskUri);
              setFailed(false);
            } else {
              setFailed(true);
              onError?.();
            }
          });
        } else {
          setFailed(true);
          onError?.();
        }
      }}
    />
  );
};

export default CachedImage;
