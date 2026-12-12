// AttendSure Web & Desktop - Offline-Safe Cached Image Component
// File: D:\AttendSure\web\src\components\common\CachedImage.tsx

/**
 * Renders school logos, teacher avatars, and student photos seamlessly in both
 * Web PWA browsers and Electron Desktop — online and offline. Reads cached Blobs
 * from IndexedDB immediately when available, caches new images quietly when
 * online, and displays a clean fallback instead of a broken-image icon.
 */

import React, { useEffect, useRef, useState } from 'react';
import { isSafeImageUrl } from '../../theme/tokens';
import {
  cacheMediaUrlToIndexedDb,
  getCachedMediaBlobUrl,
  getCachedMediaUrlSync,
  type OfflineMediaScope,
} from '../../utils/offlineStore';

export interface CachedImageProps {
  src?: string | null;
  alt: string;
  scope?: OfflineMediaScope;
  style?: React.CSSProperties;
  className?: string;
  fallback?: React.ReactNode;
  onError?: () => void;
}

export const CachedImage: React.FC<CachedImageProps> = ({
  src,
  alt,
  scope = 'private',
  style,
  className,
  fallback = null,
  onError,
}) => {
  const safeSrc = src && isSafeImageUrl(src) ? src : null;
  const mountedRef = useRef(true);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (!safeSrc) return null;
    const syncHit = getCachedMediaUrlSync(safeSrc);
    if (syncHit) return syncHit;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return null;
    }
    return safeSrc;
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

    if (!safeSrc) {
      setResolvedSrc(null);
      return;
    }

    const syncHit = getCachedMediaUrlSync(safeSrc);
    if (syncHit) {
      setResolvedSrc(syncHit);
    } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setResolvedSrc(null);
    } else {
      setResolvedSrc(safeSrc);
    }

    void (async () => {
      const idbHit = await getCachedMediaBlobUrl(safeSrc);
      if (!active) return;
      if (idbHit) {
        setResolvedSrc(idbHit);
        setFailed(false);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setFailed(true);
        return;
      }
      const downloaded = await cacheMediaUrlToIndexedDb(safeSrc, scope);
      if (!active) return;
      if (downloaded) {
        setResolvedSrc(downloaded);
        setFailed(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [safeSrc, scope]);

  if (!resolvedSrc || failed) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      className={className}
      style={style}
      onError={() => {
        if (safeSrc && resolvedSrc === safeSrc) {
          void getCachedMediaBlobUrl(safeSrc).then((blobUrl) => {
            if (!mountedRef.current) return;
            if (blobUrl && blobUrl !== resolvedSrc) {
              setResolvedSrc(blobUrl);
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
