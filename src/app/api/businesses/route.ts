import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const querySchema = z.object({
  orgId: z.string().uuid(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().max(100).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const url = new URL(req.url);
    const parsed = querySchema.safeParse({
      orgId: url.searchParams.get("orgId"),
      page: url.searchParams.get("page") ?? 1,
      limit: url.searchParams.get("limit") ?? 25,
      search: url.searchParams.get("search") ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid query parameters" },
        { status: 400 }
      );
    }

    const { orgId, page, limit, search } = parsed.data;
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = supabase
      .from("businesses")
      .select("id, name, domain, industry, country_code, source_attribution, updated_at", {
        count: "exact",
      })
      .eq("org_id", orgId)
      .order("updated_at", { ascending: false })
      .range(from, to);

    if (search && search.trim().length > 0) {
      query = query.ilike("normalized_name", `%${search.trim().toLowerCase()}%`);
    }

    const { data, count, error } = await query;
    if (error) {
      return NextResponse.json(
        { error: "Unable to fetch businesses" },
        { status: 403 }
      );
    }

    return NextResponse.json({
      data: data ?? [],
      pagination: {
        page,
        limit,
        total: count ?? 0,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
