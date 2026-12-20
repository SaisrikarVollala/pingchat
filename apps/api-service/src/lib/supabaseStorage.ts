import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "crypto";

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const DEFAULT_DOWNLOAD_TTL_SECONDS = 604800; // 7 days

let cachedClient: SupabaseClient | null = null;

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET;

  if (!url || !serviceRoleKey || !bucket) {
    throw new Error(
      "Missing Supabase Storage configuration. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET."
    );
  }

  const rawTtl = Number(process.env.SUPABASE_SIGNED_URL_EXPIRES_SECONDS);
  const downloadExpiresIn =
    Number.isFinite(rawTtl) && rawTtl > 0
      ? Math.floor(rawTtl)
      : DEFAULT_DOWNLOAD_TTL_SECONDS;

  return { url, serviceRoleKey, bucket, downloadExpiresIn };
}

function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const { url, serviceRoleKey } = getSupabaseConfig();
  cachedClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedClient;
}

export async function createSignedUpload(input: {
  chatId: string;
  contentType: string;
}) {
  const { bucket } = getSupabaseConfig();
  const supabase = getSupabaseClient();

  const ext = EXT_BY_MIME[input.contentType] || "bin";
  const objectKey = `chats/${input.chatId}/${randomUUID()}.${ext}`;

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUploadUrl(objectKey);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || "Failed to create signed upload URL");
  }

  return {
    objectKey,
    uploadUrl: data.signedUrl,
    token: data.token,
  };
}

export async function createSignedDownload(objectKey: string) {
  const { bucket, downloadExpiresIn } = getSupabaseConfig();
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(objectKey, downloadExpiresIn);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || "Failed to create signed download URL");
  }

  return {
    downloadUrl: data.signedUrl,
    expiresIn: downloadExpiresIn,
  };
}
