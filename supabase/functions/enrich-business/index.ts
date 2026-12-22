import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.10";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = (await req.json()) as {
      orgId?: string;
      businessId?: string;
      provider?: string;
    };

    if (
      !body.orgId ||
      !UUID_REGEX.test(body.orgId) ||
      !body.businessId ||
      !UUID_REGEX.test(body.businessId)
    ) {
      return new Response(JSON.stringify({ error: "Invalid request payload" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const provider = (body.provider ?? "default").slice(0, 50);
    const idempotencyKey = `${body.orgId}:${body.businessId}:${provider}`;

    // Verify business exists and user has RLS access
    const { data: business, error: bizError } = await supabase
      .from("businesses")
      .select("id, name, domain")
      .eq("id", body.businessId)
      .eq("org_id", body.orgId)
      .single();

    if (bizError || !business) {
      return new Response(JSON.stringify({ error: "Forbidden or not found" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Check idempotency to prevent duplicate provider calls
    const { data: existingJob } = await supabase
      .from("enrichment_jobs")
      .select("id, status")
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();

    if (existingJob) {
      return new Response(
        JSON.stringify({
          deduplicated: true,
          jobId: existingJob.id,
          status: existingJob.status,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    const { data: job, error: jobError } = await supabase
      .from("enrichment_jobs")
      .insert({
        org_id: body.orgId,
        business_id: body.businessId,
        provider,
        idempotency_key: idempotencyKey,
        status: "pending",
        created_by: user.id,
      })
      .select("id")
      .single();

    if (jobError || !job) {
      return new Response(
        JSON.stringify({ error: "Unable to create enrichment job" }),
        { status: 409, headers: { "Content-Type": "application/json" } }
      );
    }

    // Backend-only provider key (never exposed to frontend)
    const providerKey = Deno.env.get("ENRICHMENT_PROVIDER_API_KEY");
    if (!providerKey) {
      return new Response(
        JSON.stringify({ error: "Enrichment provider not configured" }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        deduplicated: false,
        jobId: job.id,
        status: "pending",
      }),
      { status: 202, headers: { "Content-Type": "application/json" } }
    );
  } catch {
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
