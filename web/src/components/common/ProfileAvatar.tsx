// AttendSure Web - Profile Avatar Component
// File: D:\AttendSure\web\src\components\common\ProfileAvatar.tsx

/**
 * AttendSure - Reusable Offline-Safe User, Teacher & Student Avatar
 * Uses IndexedDB-backed CachedImage so teacher and student photos render
 * cleanly online and offline without broken image icons.
 * File: web/src/components/common/ProfileAvatar.tsx
 */

import React from 'react';
import { User } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { isSafeImageUrl } from '../../theme/tokens';
import { resolveMediaUrl } from '../../api/client';
import { CachedImage } from './CachedImage';

interface ProfileAvatarProps {
  photoUrl?: string | null;
  name?: string;
  size?: number;
  iconSize?: number;
}

export const ProfileAvatar: React.FC<ProfileAvatarProps> = ({
  photoUrl,
  name = 'Member',
  size = 38,
  iconSize = 19,
}) => {
  const { tokens } = useTheme();
  const resolvedPhotoUrl = isSafeImageUrl(photoUrl) ? resolveMediaUrl(photoUrl) : null;

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        backgroundColor: tokens.bgSurfaceSubtle,
        border: `1px solid ${tokens.borderSubtle}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        flexShrink: 0,
      }}
      title={name}
    >
      <CachedImage
        src={resolvedPhotoUrl}
        alt={name}
        scope="private"
        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        fallback={<User size={iconSize} color={tokens.textMuted} />}
      />
    </div>
  );
};

export default ProfileAvatar;
