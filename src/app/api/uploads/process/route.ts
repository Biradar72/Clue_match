import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { validateFileSignature } from "@/lib/security/upload";
import { parseSafeCsv } from "@/lib/security/csv";
import {
  normalizeBusinessName,
  normalizeDomain,
} from "@/lib/matching/normalize";

const processSchema = z.object({
  orgId: z.string().uuid(),
  uploadId: z.string().uuid(),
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
    const parsed = processSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload" },
        { status: 400 }
      );
    }

    const { orgId, uploadId } = parsed.data;

    // Fetch upload metadata (RLS enforces org membership)
    const { data: upload, error: uploadError } = await supabase
      .from("uploads")
      .select("id, storage_path, mime_type, status")
      .eq("id", uploadId)
      .eq("org_id", orgId)
      .single();

    if (uploadError || !upload) {
      return NextResponse.json(
        { error: "Upload not found or forbidden" },
        { status: 404 }
      );
    }

    if (upload.status === "completed") {
      return NextResponse.json({ alreadyProcessed: true, uploadId });
    }

    await supabase
      .from("uploads")
      .update({ status: "processing" })
      .eq("id", uploadId)
      .eq("org_id", orgId);

    const { data: fileBlob, error: downloadError } = await supabase.storage
      .from("uploads")
      .download(upload.storage_path);

    if (downloadError || !fileBlob) {
      await supabase
        .from("uploads")
        .update({ status: "failed" })
        .eq("id", uploadId)
        .eq("org_id", orgId);
      return NextResponse.json(
        { error: "Unable to download uploaded file" },
        { status: 500 }
      );
    }

    const bytes = new Uint8Array(await fileBlob.arrayBuffer());
    if (!validateFileSignature(bytes, upload.mime_type)) {
      await supabase
        .from("uploads")
        .update({ status: "failed" })
        .eq("id", uploadId)
        .eq("org_id", orgId);
      return NextResponse.json(
        { error: "File signature does not match declared type" },
        { status: 400 }
      );
    }

    if (upload.mime_type !== "text/csv") {
      return NextResponse.json(
        { error: "XLSX processing is not enabled yet; please upload CSV" },
        { status: 422 }
      );
    }

    const text = new TextDecoder("utf-8").decode(bytes);
    const { rows } = parseSafeCsv(text);

    let matchedCount = 0;
    let createdCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rawName = row?.name ?? row?.company ?? row?.business_name ?? "";
      if (!rawName) continue;

      const normName = normalizeBusinessName(rawName);
      if (!normName) continue;

      const rawDomain = row?.domain ?? row?.website ?? null;
      const normDomain = normalizeDomain(rawDomain);

      // Look up existing canonical business by normalized_domain or normalized_name
      let existingQuery = supabase
        .from("businesses")
        .select("id")
        .eq("org_id", orgId);

      existingQuery = normDomain
        ? existingQuery.or(
            `normalized_domain.eq.${normDomain},normalized_name.eq.${normName}`
          )
        : existingQuery.eq("normalized_name", normName);

      const { data: existingBiz } = await existingQuery.maybeSingle();

      let businessId: string;
      let matchStatus: "matched" | "new";
      let confidence: number;

      if (existingBiz) {
        businessId = existingBiz.id;
        matchStatus = "matched";
        confidence = normDomain ? 0.95 : 0.85;
        matchedCount++;
      } else {
        const { data: newBiz, error: insertBizError } = await supabase
          .from("businesses")
          .insert({
            org_id: orgId,
            name: rawName.slice(0, 255),
            normalized_name: normName,
            domain: rawDomain ? rawDomain.slice(0, 255) : null,
            normalized_domain: normDomain,
            source_attribution: "upload",
          })
          .select("id")
          .single();

        if (insertBizError || !newBiz) continue;
        businessId = newBiz.id;
        matchStatus = "new";
        confidence = 1.0;
        createdCount++;
      }

      await supabase.from("upload_matches").insert({
        org_id: orgId,
        upload_id: uploadId,
        business_id: businessId,
        row_index: i,
        match_confidence: confidence,
        match_status: matchStatus,
      });
    }

    await supabase
      .from("uploads")
      .update({ status: "completed", row_count: rows.length })
      .eq("id", uploadId)
      .eq("org_id", orgId);

    return NextResponse.json({
      uploadId,
      status: "completed",
      rowCount: rows.length,
      matchedCount,
      createdCount,
    });
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
