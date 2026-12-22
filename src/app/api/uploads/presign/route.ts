import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ALLOWED_MIME_TYPES, MAX_UPLOAD_BYTES } from "@/lib/security/upload";

const presignSchema = z.object({
  orgId: z.string().uuid(),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().refine((v) => ALLOWED_MIME_TYPES.has(v), {
    message: "Unsupported file type",
  }),
  fileSize: z.number().int().positive().max(MAX_UPLOAD_BYTES),
  fileHash: z.string().regex(/^[a-f0-9]{64}$/i, "Invalid SHA-256 hash"),
});

export async function POST(req: NextRequest) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body: unknown = await req.json();
    const parsed = presignSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload" },
        { status: 400 }
      );
    }

    const { orgId, fileName, mimeType, fileSize, fileHash } = parsed.data;
    const normalizedHash = fileHash.toLowerCase();

    // Check for duplicate file in this organization
    const { data: existing } = await supabase
      .from("uploads")
      .select("id, status")
      .eq("org_id", orgId)
      .eq("file_hash", normalizedHash)
      .maybeSingle();

    if (existing) {
      return NextResponse.json({
        deduplicated: true,
        uploadId: existing.id,
        status: existing.status,
      });
    }

    const storagePath = `${orgId}/${randomUUID()}`;

    const { data: uploadRecord, error: insertError } = await supabase
      .from("uploads")
      .insert({
        org_id: orgId,
        uploaded_by: user.id,
        original_filename: fileName.replace(/[/\\]/g, "_"),
        storage_path: storagePath,
        file_hash: normalizedHash,
        mime_type: mimeType,
        file_size_bytes: fileSize,
        status: "pending",
      })
      .select("id")
      .single();

    if (insertError || !uploadRecord) {
      return NextResponse.json(
        { error: "Unable to create upload record" },
        { status: 403 }
      );
    }

    const { data: signed, error: signError } = await supabase.storage
      .from("uploads")
      .createSignedUploadUrl(storagePath);

    if (signError || !signed) {
      return NextResponse.json(
        { error: "Unable to generate upload URL" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      deduplicated: false,
      uploadId: uploadRecord.id,
      signedUrl: signed.signedUrl,
      token: signed.token,
    });
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
