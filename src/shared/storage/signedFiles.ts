import { useEffect, useState } from 'react';
import { supabase } from '../../sms/supabaseClient';

/**
 * Phase 3d (docs/security/phase3d_private_files.sql): payment receipts and
 * report cards live in PRIVATE buckets. A stored link like
 *   https://.../storage/v1/object/public/payment_receipts/<school>/<student>/x.jpg
 * no longer opens on its own; the app asks for a short-lived signed link
 * instead. Signed links also work while the buckets are still public, so this
 * code is safe to ship before the SQL is run.
 */
export const PRIVATE_BUCKETS = ['payment_receipts', 'report_cards'];

const SIX_HOURS = 6 * 60 * 60;

type StorageRef = { bucket: string; path: string };

/** Works out bucket + path from a stored public/signed link or a bare path. */
export const parseStorageRef = (value?: string | null, bucketHint?: string): StorageRef | null => {
  const candidate = String(value || '').trim();
  if (!candidate || /^(data|blob):/i.test(candidate)) return null;

  if (/^https?:\/\//i.test(candidate)) {
    const match = candidate.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/?#]+)\/([^?#]+)/);
    if (!match) return null;
    try {
      return { bucket: decodeURIComponent(match[1]), path: decodeURIComponent(match[2]) };
    } catch {
      return null;
    }
  }

  return bucketHint ? { bucket: bucketHint, path: candidate.replace(/^\/+/, '') } : null;
};

/**
 * Returns a link that opens the file. Private-bucket files get a signed link
 * (valid six hours); everything else is returned unchanged. On any problem the
 * original value is returned, so nothing gets worse than before.
 */
export const signFileUrl = async (
  value?: string | null,
  bucketHint?: string,
  expiresIn: number = SIX_HOURS
): Promise<string | null> => {
  const original = value ? String(value) : null;
  const ref = parseStorageRef(value, bucketHint);
  if (!ref || !PRIVATE_BUCKETS.includes(ref.bucket) || !supabase) {
    if (!original || /^(https?|data|blob):/i.test(original) || !bucketHint || !supabase) return original;
    return supabase.storage.from(bucketHint).getPublicUrl(original.replace(/^\/+/, '')).data.publicUrl;
  }
  try {
    const { data, error } = await supabase.storage.from(ref.bucket).createSignedUrl(ref.path, expiresIn);
    if (!error && data?.signedUrl) return data.signedUrl;
  } catch {
    /* fall through */
  }
  return original && /^(https?|data|blob):/i.test(original)
    ? original
    : supabase.storage.from(ref.bucket).getPublicUrl(ref.path).data.publicUrl;
};

/** React version of signFileUrl: null while the link is being made. */
export const useSignedFileUrl = (value?: string | null, bucketHint?: string): string | null => {
  const [url, setUrl] = useState<string | null>(() => {
    const ref = parseStorageRef(value, bucketHint);
    return ref && PRIVATE_BUCKETS.includes(ref.bucket) ? null : value || null;
  });

  useEffect(() => {
    let cancelled = false;
    const ref = parseStorageRef(value, bucketHint);
    if (!ref || !PRIVATE_BUCKETS.includes(ref.bucket)) {
      setUrl(value || null);
      return;
    }
    setUrl(null);
    void signFileUrl(value, bucketHint).then((signed) => {
      if (!cancelled) setUrl(signed);
    });
    return () => {
      cancelled = true;
    };
  }, [value, bucketHint]);

  return url;
};
