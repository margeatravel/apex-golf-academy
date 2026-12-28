import { createClient } from "https://esm.sh/@supabase/supabase-js@2.86.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/**
 * Merge duplicate students.
 * Body: { primaryId: string, duplicateId: string }
 *
 * Every record moves to a single profile and the other one is archived. The
 * profile the student can sign in with always survives, even if it was sent as
 * duplicateId. The response says which one was kept (keptId, swapped).
 */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing authorization" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    // Verify admin
    const anonClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!);
    const { data: { user }, error: authErr } = await anonClient.auth.getUser(
      authHeader.replace("Bearer ", "")
    );
    if (authErr || !user) return json({ error: "Unauthorized" }, 401);

    const { data: roleCheck } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("role", "admin")
      .maybeSingle();
    if (!roleCheck) return json({ error: "Admin only" }, 403);

    const { primaryId: requestedPrimaryId, duplicateId: requestedDuplicateId } = await req.json();
    if (!requestedPrimaryId || !requestedDuplicateId || requestedPrimaryId === requestedDuplicateId) {
      return json({ error: "Invalid primaryId / duplicateId" }, 400);
    }

    // All database records move in one transaction (merge_student_records): if
    // anything fails, nothing changes. It runs with the admin's own session and
    // also decides which profile survives: the one with the student's real login.
    const asAdmin = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });
    const { data: merged, error: mergeErr } = await asAdmin.rpc("merge_student_records", {
      p_primary: requestedPrimaryId,
      p_duplicate: requestedDuplicateId,
    });
    // 200 so the screen can show the reason; nothing was changed.
    if (mergeErr || !merged) return json({ error: mergeErr?.message || "Merge failed" });

    const primaryId: string = merged.keptId;
    const duplicateId: string = merged.absorbedId;
    const moved: Record<string, number> = merged.moved || {};
    const summary = {
      lessonsReassigned: moved.lessons || 0,
      packagesReassigned: moved.class_packages || 0,
      paymentsReassigned: moved.payments || 0,
      videosReassigned: moved.videos || 0,
      mediaReassigned: moved.student_media || 0,
      drillsReassigned: moved.student_drills || 0,
      pointsMerged: !!moved.student_points,
      recurringSlotsReassigned: moved.recurring_lesson_slots || 0,
      moved,
    };

    // 4b. Move the duplicate's STORAGE objects into the primary's folder.
    //
    // Root cause this fixes: video/media rows are keyed by student_id (already
    // moved above), but the files themselves live at "<ownerId>/<file>" and the
    // storage SELECT policies are keyed by that first folder segment
    // (auth.uid()::text = foldername(name)[1]). After a merge the rows belong to
    // the primary but the files still sit in the duplicate's folder, so the
    // primary can see the row and never load the file. We physically move the
    // objects and rewrite the stored URLs. Idempotent: a second run finds no
    // files left in the duplicate folder and the URL rewrite is a no-op.
    const storageSummary = { filesMoved: 0, urlsRewritten: 0, errors: [] as string[] };

    const moveFolder = async (bucket: string) => {
      const listAll = async (prefix: string): Promise<string[]> => {
        const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 1000 });
        if (error || !data) return [];
        const out: string[] = [];
        for (const entry of data) {
          const path = `${prefix}/${entry.name}`;
          if ((entry as any).id === null && !(entry as any).metadata) {
            out.push(...(await listAll(path))); // nested folder
          } else {
            out.push(path);
          }
        }
        return out;
      };

      const files = await listAll(duplicateId);
      for (const from of files) {
        const to = `${primaryId}${from.slice(duplicateId.length)}`;
        const { error } = await supabase.storage.from(bucket).move(from, to);
        if (error) {
          const msg = String(error.message || "");
          // "already exists" / "not found" → nothing to do, keep going.
          if (!/exist|not found/i.test(msg)) storageSummary.errors.push(`${bucket}:${from}: ${msg}`);
        } else {
          storageSummary.filesMoved++;
        }
      }
    };

    for (const bucket of ["lesson-videos", "golf-media"]) {
      try {
        await moveFolder(bucket);
      } catch (e: any) {
        storageSummary.errors.push(`${bucket}: ${e?.message || "move failed"}`);
      }
    }

    // Rewrite any stored URL that still points at the duplicate's folder.
    const rewriteUrls = async (table: string, ownerCol: string) => {
      const { data: rows } = await supabase
        .from(table)
        .select("id, file_url, thumbnail_url")
        .eq(ownerCol, primaryId);
      for (const r of rows || []) {
        const patch: Record<string, string> = {};
        for (const col of ["file_url", "thumbnail_url"] as const) {
          const val = (r as any)[col];
          if (typeof val === "string" && val.includes(`/${duplicateId}/`)) {
            patch[col] = val.split(`/${duplicateId}/`).join(`/${primaryId}/`);
          }
        }
        if (Object.keys(patch).length) {
          await supabase.from(table).update(patch).eq("id", (r as any).id);
          storageSummary.urlsRewritten++;
        }
      }
    };

    await rewriteUrls("videos", "student_id");
    await rewriteUrls("student_media", "student_id");
    (summary as any).storage = storageSummary;

    // Park the absorbed profile's login. The surviving profile keeps its own
    // email and password, so the student signs in exactly as before.
    const authSummary = { duplicateEmailParked: false, error: null as string | null };
    const { error: parkErr } = await supabase.auth.admin.updateUserById(duplicateId, {
      email: `merged+${duplicateId}@archived.local`,
      email_confirm: true,
    });
    if (parkErr) authSummary.error = parkErr.message;
    else authSummary.duplicateEmailParked = true;
    (summary as any).auth = authSummary;

    return json({ success: true, keptId: primaryId, absorbedId: duplicateId, swapped: !!merged.swapped, summary });
  } catch (err: any) {
    return json({ error: err.message }, 500);
  }
});
